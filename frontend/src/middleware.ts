import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { RETURN_URL_PARAM, isSafeReturnUrl } from "@/lib/routeGuard";

const MAINTENANCE = process.env.NEXT_PUBLIC_MAINTENANCE_MODE === "true";

/**
 * Content Security Policy — Issue #1730.
 *
 * A fresh per-request nonce is generated for scripts. Next.js reads the nonce
 * from the `Content-Security-Policy` request header and applies it to the
 * framework's own inline bootstrap scripts, so `'strict-dynamic'` can be used
 * instead of `'unsafe-inline'`.
 *
 * Rollout: the policy starts in report-only mode. Set
 * `CSP_ENFORCE=true` (see docs/security/csp.md) to switch to enforcement once
 * the report-only violations have been reviewed.
 */
const CSP_ENFORCE = process.env.CSP_ENFORCE === "true";

/** Origins the frontend is allowed to talk to (documented in docs/security/csp.md). */
const CSP_CONNECT_SRC = [
  "'self'",
  "https://soroban-testnet.stellar.org",
  "https://soroban.stellar.org",
  "https://horizon-testnet.stellar.org",
  "https://horizon.stellar.org",
  "https://stellar.expert",
  "https://*.stellar.org",
];

const CSP_IMG_SRC = ["'self'", "data:", "blob:", "https:"];

const CSP_FONT_SRC = ["'self'", "data:", "https://fonts.gstatic.com"];

const CSP_STYLE_SRC = ["'self'", "'unsafe-inline'"];

/** Build the CSP header value for a given script nonce. */
export function buildCsp(nonce: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    `style-src ${CSP_STYLE_SRC.join(" ")}`,
    `img-src ${CSP_IMG_SRC.join(" ")}`,
    `font-src ${CSP_FONT_SRC.join(" ")}`,
    `connect-src ${CSP_CONNECT_SRC.join(" ")}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}

/** Generate a cryptographically random nonce (edge + node compatible). */
function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Attach the CSP header (report-only until CSP_ENFORCE is set) to a response. */
function withCsp(response: NextResponse, nonce: string): NextResponse {
  const header = CSP_ENFORCE
    ? "Content-Security-Policy"
    : "Content-Security-Policy-Report-Only";
  response.headers.set(header, buildCsp(nonce));
  return response;
}

/** Routes that require an admin session cookie / JWT claim. */
const ADMIN_ONLY_PATHS = ["/docs/colors"];

/**
 * Routes that require any authenticated session (wallet connected + JWT).
 * Issue #1208: redirect unauthenticated users to `/` from these paths.
 * Issue #1500: preserve the original destination in a `returnUrl` query param
 * so the app can redirect the user back after they authenticate.
 */
const PROTECTED_PATHS = [
  "/dashboard",
  "/loans",
  "/collateral",
  "/transactions",
  "/profile",
  "/settings",
  "/borrow",
];

/**
 * Decode the `session` JWT cookie payload without verifying the signature.
 * The signature is verified inside the API layer; the middleware only gates
 * the UI, so reading the claim is sufficient here.
 */
function readSessionPayload(session: string | undefined): Record<string, unknown> | null {
  if (!session) return null;
  try {
    const parts = session.split(".");
    if (parts.length < 2) return null;
    return JSON.parse(atob(parts[1])) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Check whether the request carries a valid (non-expired) session JWT cookie.
 * Issue #1500: the route guard rejects both missing and expired tokens.
 */
function isAuthenticated(request: NextRequest): boolean {
  const payload = readSessionPayload(request.cookies.get("session")?.value);
  if (!payload) return false;
  const exp = payload.exp;
  if (typeof exp !== "number") return false;
  // Token expiry is a Unix timestamp in seconds (JWT standard).
  return exp * 1000 > Date.now();
}

/** Lightweight role check: reads the `role` claim from the `session` cookie. */
function isAdminRequest(request: NextRequest): boolean {
  return readSessionPayload(request.cookies.get("session")?.value)?.role === "admin";
}

/** Build the home URL with a safe `returnUrl` capturing the original request. */
function redirectHomeWithReturnUrl(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const home = new URL("/", request.url);
  const target = pathname + (search || "");
  // Only echo back internal paths; drop anything that looks like an open redirect.
  if (isSafeReturnUrl(target)) {
    home.searchParams.set(RETURN_URL_PARAM, target);
  }
  return NextResponse.redirect(home);
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const nonce = generateNonce();

  // Allow the maintenance page itself and static assets through
  if (
    MAINTENANCE &&
    pathname !== "/maintenance" &&
    !pathname.startsWith("/_next") &&
    !pathname.startsWith("/favicon")
  ) {
    return withCsp(
      NextResponse.redirect(new URL("/maintenance", request.url)),
      nonce
    );
  }

  // Issue #1208 / #1500: redirect unauthenticated users away from protected
  // routes, recording where they were headed via `returnUrl`.
  if (PROTECTED_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    if (!isAuthenticated(request)) {
      return withCsp(redirectHomeWithReturnUrl(request), nonce);
    }
  }

  // Restrict admin-only pages (#784)
  if (ADMIN_ONLY_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    if (!isAdminRequest(request)) {
      return withCsp(redirectHomeWithReturnUrl(request), nonce);
    }
  }

  // Issue #1730: expose the nonce to the render pass via the request headers
  // so Next.js can stamp it onto its own inline scripts.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", buildCsp(nonce));

  return withCsp(
    NextResponse.next({ request: { headers: requestHeaders } }),
    nonce
  );
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
