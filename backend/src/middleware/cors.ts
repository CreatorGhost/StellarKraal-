import cors from "cors";
import { RequestHandler, Request, Response, NextFunction } from "express";
import logger from "../utils/logger";

const isProduction = process.env.NODE_ENV === "production";

/**
 * Parse ALLOWED_ORIGINS env var into a set of allowed origins.
 * Throws at startup if a wildcard is present in production or a pattern is invalid.
 */
export function parseAllowedOrigins(raw: string | undefined): string[] | null {
  if (!raw) return null;
  const origins = raw
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  const prod = process.env.NODE_ENV === "production";

  for (const o of origins) {
    if (o === "*") {
      if (prod) {
        throw new Error(
          'ALLOWED_ORIGINS: wildcard "*" is not permitted in production (NODE_ENV=production)',
        );
      }
      continue;
    }
    if (!/^https?:\/\/.+/.test(o)) {
      throw new Error(`ALLOWED_ORIGINS: invalid origin pattern "${o}" — must be an HTTP(S) URL or "*"`);
    }
  }

  return origins;
}

// Parse and validate at module load time (startup validation).
const allowedOrigins = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);

if (!allowedOrigins && isProduction && !process.env.FRONTEND_URL) {
  logger.warn(
    "CORS misconfiguration: neither ALLOWED_ORIGINS nor FRONTEND_URL is set in production. " +
      "Requests from the frontend will be blocked.",
  );
}

function isAuthRoute(path: string): boolean {
  return path.startsWith("/api") && path !== "/api/health";
}

/**
 * Decide whether a request Origin is permitted.
 *
 * - ALLOWED_ORIGINS (if set) takes precedence over FRONTEND_URL.
 * - In production there is no permissive fallback: an origin must be listed.
 * - Outside production, with nothing configured, every origin is allowed so
 *   local development keeps working.
 */
export function isOriginAllowed(origin: string): boolean {
  if (allowedOrigins) {
    return allowedOrigins.includes("*") || allowedOrigins.includes(origin);
  }
  const frontendUrl = process.env.FRONTEND_URL;
  if (frontendUrl) return origin === frontendUrl;
  return !isProduction;
}

function resolveOrigin(
  req: Request,
): cors.CorsOptions["origin"] {
  const authRoute = isAuthRoute(req.path);
  const origin = req.headers.origin;

  // Wildcard is only reachable outside production (rejected at startup otherwise).
  const wildcard =
    allowedOrigins?.includes("*") ||
    (!allowedOrigins && !process.env.FRONTEND_URL && !isProduction);

  if (wildcard) return authRoute ? true : "*";
  // Echo back the (already validated) request origin; never fall back to "*".
  return origin && isOriginAllowed(origin) ? origin : false;
}

/**
 * Express middleware that applies CORS policy.
 * Reads allowed origins from ALLOWED_ORIGINS (comma-separated) or falls back to FRONTEND_URL.
 * Wildcard "*" is rejected in production. Requests carrying an Origin header
 * that is not allowed receive 403 Forbidden.
 */
export const corsMiddleware: RequestHandler = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const origin = req.headers.origin;
  // Explicitly reject requests from origins that are not on the allowlist
  // instead of silently omitting CORS headers (#476).
  if (origin && !isOriginAllowed(origin)) {
    logger.warn("CORS: rejected request from disallowed origin", { origin, path: req.path });
    res.status(403).json({ error: "Origin not allowed" });
    return;
  }

  const authRoute = isAuthRoute(req.path);
  cors({
    origin: resolveOrigin(req),
    credentials: authRoute,
    maxAge: 600,
  })(req, res, next);
};
