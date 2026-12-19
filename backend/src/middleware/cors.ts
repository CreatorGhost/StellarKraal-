import cors from "cors";
import { RequestHandler, Request, Response, NextFunction } from "express";
import logger from "../utils/logger";
import config from "../config";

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

// FRONTEND_URL is a required field in the config schema, so it is always present.
const frontendUrl = config.FRONTEND_URL;

if (!allowedOrigins && !frontendUrl) {
  logger.warn(
    "CORS misconfiguration: neither ALLOWED_ORIGINS nor FRONTEND_URL is set. " +
      "Requests from the frontend will be blocked.",
  );
}

function isAuthRoute(path: string): boolean {
  return path.startsWith("/api") && path !== "/api/health";
}

/**
 * Determine whether the given request origin is allowed.
 * ALLOWED_ORIGINS takes precedence over FRONTEND_URL.
 * A wildcard "*" is only honoured outside production.
 */
function isOriginAllowed(origin: string | undefined): boolean {
  if (allowedOrigins) {
    if (allowedOrigins.includes("*")) {
      return !isProduction;
    }
    if (!origin) return true;
    return allowedOrigins.includes(origin);
  }

  if (!origin) return true;
  return !!frontendUrl && origin === frontendUrl;
}

/**
 * Express middleware that applies CORS policy.
 * Reads allowed origins from ALLOWED_ORIGINS (comma-separated) or falls back to FRONTEND_URL.
 * Wildcard "*" is rejected in production. Requests from unlisted origins are rejected with 403.
 */
export const corsMiddleware: RequestHandler = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const authRoute = isAuthRoute(req.path);
  const origin = req.headers.origin;

  if (!isOriginAllowed(origin)) {
    res.status(403).json({ error: "Origin not allowed" });
    return;
  }

  cors({
    origin: origin ?? false,
    credentials: authRoute,
    maxAge: 600,
  })(req, res, next);
};
