import { createHash } from "node:crypto";

const SAFE_ID_PATTERN = /^[a-zA-Z0-9._:-]{1,64}$/;

/**
 * Hashes an API key with SHA-256 so raw secrets are never logged,
 * stored in plain text, or leaked in debug endpoints.
 */
export function hashApiKey(rawKey) {
  return createHash("sha256").update(rawKey).digest("hex").slice(0, 16);
}

/**
 * Normalizes IPv4-mapped IPv6 addresses (e.g., "::ffff:127.0.0.1" -> "127.0.0.1").
 */
export function normalizeIp(rawIp) {
  if (typeof rawIp !== "string" || rawIp.trim().length === 0) {
    return "unknown";
  }
  const trimmed = rawIp.trim();
  if (trimmed.startsWith("::ffff:")) {
    return trimmed.slice(7);
  }
  return trimmed;
}

/**
 * Extracts and validates client identity in strict priority order:
 * 1. Validated user token (Authorization: Bearer user:<id>)
 * 2. API key header (x-api-key) -> hashed
 * 3. Normalized client IP (respecting trustedProxies for X-Forwarded-For)
 */
export function extractClientIdentity(request, { trustedProxies = [] } = {}) {
  const trustedSet = new Set(trustedProxies.map(normalizeIp));
  // 1. Explicit lightweight auth token (for lab user identity)
  const authHeader = request.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer user:")) {
    const userId = authHeader.slice("Bearer user:".length).trim();
    if (!SAFE_ID_PATTERN.test(userId)) {
      const err = new Error("Invalid user identity format");
      err.statusCode = 400;
      throw err;
    }
    return {
      key: `user:${userId}`,
      type: "user",
      label: `user:${userId}`,
    };
  }

  // 2. API key identity (never store or return raw key)
  const apiKey = request.headers["x-api-key"];
  if (typeof apiKey === "string" && apiKey.trim().length > 0) {
    const trimmedKey = apiKey.trim();
    if (trimmedKey.length < 8 || trimmedKey.length > 128) {
      const err = new Error("Invalid API key format");
      err.statusCode = 400;
      throw err;
    }
    const digest = hashApiKey(trimmedKey);
    return {
      key: `apikey:${digest}`,
      type: "api_key",
      label: `apikey:${digest}`,
    };
  }

  // 3. IP fallback: only trust X-Forwarded-For when direct peer is a trusted proxy
  const socketIp = normalizeIp(request.ip);
  let effectiveIp = socketIp;

  const forwardedFor = request.headers["x-forwarded-for"];
  if (
    typeof forwardedFor === "string" &&
    forwardedFor.trim().length > 0 &&
    trustedSet.has(socketIp)
  ) {
    const firstHop = forwardedFor.split(",")[0];
    effectiveIp = normalizeIp(firstHop);
  }

  return {
    key: `ip:${effectiveIp}`,
    type: "ip",
    label: `ip:${effectiveIp}`,
  };
}
