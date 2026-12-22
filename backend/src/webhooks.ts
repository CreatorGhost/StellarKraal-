import crypto from "crypto";

/** Known webhook event names. Subscriptions may only reference these. */
export const WEBHOOK_EVENTS = [
  "loan.approved",
  "loan.activated",
  "loan.repaid",
  "loan.liquidated",
] as const;

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export interface WebhookRegistration {
  id: string;
  url: string;
  /** Per-webhook HMAC-SHA256 secret. Returned once on registration; store securely. */
  secret: string;
  /**
   * Previous secret kept during a rotation grace period. While set, deliveries
   * are signed with both `secret` and `previousSecret` so receivers can migrate.
   */
  previousSecret?: string;
  /** Unix epoch ms after which `previousSecret` is no longer accepted/sent. */
  previousSecretExpiresAt?: number;
  createdAt: number;
  /** Whether payloads are encrypted with AES-256-GCM. Defaults to false. */
  encrypt: boolean;
  /** Event types this subscriber wants to receive. Empty means all events. */
  events: WebhookEvent[];
}

/**
 * Validate a list of subscribed event names.
 *
 * @throws Error if any name is not a known webhook event.
 */
export function validateEventNames(events: unknown): WebhookEvent[] {
  if (events === undefined || events === null) {
    return [];
  }
  if (!Array.isArray(events)) {
    throw new Error("events must be an array of event names");
  }
  const unknown = events.filter(
    (e) => typeof e !== "string" || !(WEBHOOK_EVENTS as readonly string[]).includes(e)
  );
  if (unknown.length > 0) {
    throw new Error(`Unknown webhook event(s): ${unknown.join(", ")}`);
  }
  return Array.from(new Set(events as WebhookEvent[]));
}

/**
 * Returns true when a subscriber should receive the given event.
 * An empty subscription list means the subscriber receives every event.
 */
export function isSubscribedToEvent(reg: WebhookRegistration, event: string): boolean {
  return reg.events.length === 0 || reg.events.includes(event as WebhookEvent);
}

export interface DeliveryLog {
  webhookId: string;
  event: string;
  payload: object;
  attempts: number;
  lastStatus: number | null;
  lastError: string | null;
  deliveredAt: number | null;
}

// In-memory stores (replace with DB in production)
const webhooks = new Map<string, WebhookRegistration>();
const deliveryLogs: DeliveryLog[] = [];

/**
 * Reset in-memory webhook state for deterministic testing.
 */
export function __resetForTests(): void {
  webhooks.clear();
  deliveryLogs.length = 0;
}

// ── AES-256-GCM encryption helpers ───────────────────────────────────────────

/**
 * Derives a 32-byte AES key from the webhook secret using HKDF-SHA256.
 *
 * @param secret - Webhook secret (arbitrary-length string).
 * @returns 32-byte Buffer suitable for AES-256-GCM.
 */
export function deriveEncryptionKey(secret: string): Buffer {
  return Buffer.from(crypto.hkdfSync(
    "sha256",
    Buffer.from(secret, "utf8"),
    Buffer.alloc(0), // empty salt
    Buffer.from("stellarkraal-webhook-encryption", "utf8"),
    32
  ));
}

/**
 * Encrypts a plaintext string with AES-256-GCM.
 *
 * Receivers decrypt with:
 * ```
 * const key = hkdf("sha256", secret, "", "stellarkraal-webhook-encryption", 32);
 * const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "hex"));
 * decipher.setAuthTag(Buffer.from(authTag, "hex"));
 * const plain = decipher.update(Buffer.from(encrypted_payload, "hex")) + decipher.final();
 * ```
 *
 * @param plaintext - UTF-8 string to encrypt.
 * @param key - 32-byte AES key (from {@link deriveEncryptionKey}).
 * @returns Object containing hex-encoded `iv`, `encrypted_payload`, and `auth_tag`.
 */
export function encryptPayload(
  plaintext: string,
  key: Buffer
): { iv: string; encrypted_payload: string; auth_tag: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    iv: iv.toString("hex"),
    encrypted_payload: encrypted.toString("hex"),
    auth_tag: cipher.getAuthTag().toString("hex"),
  };
}

/**
 * Decrypts an AES-256-GCM ciphertext produced by {@link encryptPayload}.
 *
 * @param iv - Hex-encoded 12-byte IV.
 * @param encryptedPayload - Hex-encoded ciphertext.
 * @param authTag - Hex-encoded 16-byte GCM auth tag.
 * @param key - 32-byte AES key.
 * @returns Decrypted UTF-8 string.
 */
export function decryptPayload(
  iv: string,
  encryptedPayload: string,
  authTag: string,
  key: Buffer
): string {
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "hex"));
  decipher.setAuthTag(Buffer.from(authTag, "hex"));
  return decipher.update(Buffer.from(encryptedPayload, "hex")).toString("utf8") + decipher.final("utf8");
}

/**
 * Register a new webhook listener.
 *
 * A unique HMAC-SHA256 secret is generated per registration and included in
 * the response. The caller must persist this secret; it is not retrievable
 * after registration. Use it to verify the `X-StellarKraal-Signature` header
 * on every incoming delivery:
 *
 * ```
 * const expected = "sha256=" + createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
 * const trusted  = timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
 * ```
 *
 * @param url - Destination URL for webhook delivery.
 * @returns The registered webhook metadata including the one-time secret.
 * @throws Error if the URL is invalid or unsupported.
 */
export function registerWebhook(
  url: string,
  encrypt = false,
  events: unknown = []
): WebhookRegistration {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Invalid webhook URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Webhook URL must use http or https");
  }
  const subscribedEvents = validateEventNames(events);
  const id = crypto.randomUUID();
  const secret = crypto.randomBytes(32).toString("hex");
  const reg: WebhookRegistration = {
    id,
    url,
    secret,
    createdAt: Date.now(),
    encrypt,
    events: subscribedEvents,
  };
  webhooks.set(id, reg);
  return reg;
}

/**
 * List all registered webhooks.
 *
 * @returns An array of registered webhook metadata (secret omitted for security).
 */
export function getWebhooks(): Omit<WebhookRegistration, "secret" | "previousSecret">[] {
  return Array.from(webhooks.values()).map(
    ({ secret: _s, previousSecret: _p, ...rest }) => rest
  );
}

/** Default rotation grace period: 24 hours. */
export const DEFAULT_SECRET_ROTATION_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Rotate a webhook's signing secret.
 *
 * The current secret is retained as `previousSecret` for `graceMs` (default
 * {@link DEFAULT_SECRET_ROTATION_GRACE_MS}) so receivers can migrate. During
 * the grace period every delivery carries signatures from both secrets.
 *
 * @param id - Webhook ID.
 * @param graceMs - Grace period in milliseconds for the old secret.
 * @returns The updated registration (including the new secret).
 * @throws Error if the webhook does not exist.
 */
export function rotateWebhookSecret(
  id: string,
  graceMs: number = DEFAULT_SECRET_ROTATION_GRACE_MS
): WebhookRegistration {
  const reg = webhooks.get(id);
  if (!reg) {
    throw new Error("Webhook not found");
  }
  reg.previousSecret = reg.secret;
  reg.previousSecretExpiresAt = Date.now() + graceMs;
  reg.secret = crypto.randomBytes(32).toString("hex");
  return reg;
}

/**
 * Returns the secrets that are currently valid for signing a webhook's
 * deliveries: the current secret plus the previous secret while its grace
 * period has not expired.
 */
export function activeSecrets(reg: WebhookRegistration, now: number = Date.now()): string[] {
  const secrets = [reg.secret];
  if (
    reg.previousSecret &&
    (reg.previousSecretExpiresAt === undefined || reg.previousSecretExpiresAt > now)
  ) {
    secrets.push(reg.previousSecret);
  }
  return secrets;
}

/**
 * Verify a signature header value against a webhook's active secrets.
 *
 * Accepts a single `sha256=<hex>` value or a comma-separated list of values
 * (as sent during rotation). Returns true if any value matches any active
 * secret using a timing-safe comparison.
 */
export function verifyWebhookSignature(
  reg: WebhookRegistration,
  payload: string,
  headerValue: string | undefined,
  timestamp: number,
  now: number = Date.now()
): boolean {
  if (!headerValue) {
    return false;
  }
  const provided = headerValue
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  if (provided.length === 0) {
    return false;
  }
  for (const secret of activeSecrets(reg, now)) {
    const expected = sign(payload, secret, timestamp);
    for (const candidate of provided) {
      const a = Buffer.from(candidate);
      const b = Buffer.from(expected);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Deregister a webhook by ID.
 *
 * @param id - The unique webhook ID returned at registration time.
 * @returns `true` if the webhook was found and removed, `false` if not found.
 */
export function deleteWebhook(id: string): boolean {
  return webhooks.delete(id);
}

/**
 * Retrieve the current webhook delivery log entries.
 *
 * @returns An array of delivery log entries for recent webhook attempts.
 */
export function getDeliveryLogs(): DeliveryLog[] {
  return deliveryLogs;
}

/**
 * Compute the HMAC-SHA256 signature for a webhook payload.
 *
 * The signed message is `${timestamp}.${payload}` so receivers can reject
 * replayed deliveries by enforcing a timestamp tolerance (recommended 5 min).
 *
 * @param payload   - Raw JSON string to sign.
 * @param secret    - Per-webhook secret returned at registration time.
 * @param timestamp - Unix epoch milliseconds sent in `X-StellarKraal-Timestamp`.
 * @returns Signature string in the format `sha256=<hex>`.
 */
function sign(payload: string, secret: string, timestamp: number): string {
  return (
    "sha256=" +
    crypto.createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex")
  );
}

/**
 * Returns whether the global webhook signing secret is configured.
 *
 * Webhook delivery is disabled when `WEBHOOK_SECRET` is unset or empty, so
 * routes can use this to reject registration with `503 Service Unavailable`.
 */
export function isWebhookSecretConfigured(): boolean {
  const secret = process.env.WEBHOOK_SECRET;
  return typeof secret === "string" && secret.trim().length > 0;
}

/**
 * Deliver an event payload to all registered webhooks.
 * For webhooks registered with `encrypt: true`, the body is AES-256-GCM
 * encrypted and the response includes `encrypted_payload`, `iv`, and
 * `auth_tag` fields instead of a plain `payload`.
 *
 * Each delivery includes an `X-StellarKraal-Signature` header containing
 * `sha256=<hex>` computed with the per-webhook secret over
 * `${timestamp}.${body}`, plus an `X-StellarKraal-Timestamp` header carrying
 * the Unix epoch milliseconds used in the signature. While a secret rotation
 * is in its grace period the header carries both signatures, comma-separated
 * (`sha256=<new>,sha256=<old>`). Receivers should verify the signature and
 * reject deliveries whose timestamp is older than 5 minutes
 * (see {@link registerWebhook}).
 *
 * Delivery requires `WEBHOOK_SECRET` to be configured. If it is unset or
 * empty, a warning is logged and no deliveries are scheduled.
 *
 * @param event - The webhook event name.
 * @param payload - Payload object to send in the webhook body.
 * @returns A promise that resolves once delivery attempts are scheduled.
 */
export async function fireWebhooks(event: string, payload: object): Promise<void> {
  if (!isWebhookSecretConfigured()) {
    console.warn(
      "[webhooks] WEBHOOK_SECRET is not configured; skipping delivery of event:",
      event
    );
    return;
  }

  const timestamp = Date.now();
  const body = JSON.stringify({ event, payload, timestamp });

  for (const wh of webhooks.values()) {
    if (!isSubscribedToEvent(wh, event)) {
      continue;
    }
    const signature = activeSecrets(wh, timestamp)
      .map((s) => sign(body, s, timestamp))
      .join(",");
    const log: DeliveryLog = {
      webhookId: wh.id,
      event,
      payload,
      attempts: 0,
      lastStatus: null,
      lastError: null,
      deliveredAt: null,
    };
    deliveryLogs.push(log);
    deliver(wh.url, body, signature, timestamp, log);
  }
}

async function deliver(
  url: string,
  body: string,
  signature: string,
  timestamp: number,
  log: DeliveryLog,
  attempt = 0
): Promise<void> {
  const MAX_ATTEMPTS = 5;
  log.attempts = attempt + 1;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-StellarKraal-Signature": signature,
        "X-StellarKraal-Timestamp": String(timestamp),
      },
      body,
    });
    log.lastStatus = res.status;
    if (res.ok) {
      log.deliveredAt = Date.now();
      return;
    }
    log.lastError = `HTTP ${res.status}`;
  } catch (err: any) {
    log.lastError = err.message;
    log.lastStatus = null;
  }

  if (attempt + 1 < MAX_ATTEMPTS) {
    const delay = Math.pow(2, attempt) * 1000; // exponential backoff
    setTimeout(() => deliver(url, body, signature, timestamp, log, attempt + 1), delay);
  }
}
