// ─────────────────────────────────────────────────────────────
// Simple in-memory token-bucket rate limiter (per IP key).
// Good enough for a single-instance deployment; swap for Redis
// when running multiple instances.
// ─────────────────────────────────────────────────────────────
interface Bucket {
  tokens: number;
  last: number;
}

const buckets = new Map<string, Bucket>();

export function rateLimit(key: string, perMin?: number): { ok: boolean; retryAfterSec: number } {
  const limit = perMin ?? Number(process.env.DEVFORGE_RATE_LIMIT_PER_MIN || 30);
  const now = Date.now();
  const windowMs = 60_000;
  let bucket = buckets.get(key);
  if (!bucket || now - bucket.last > windowMs) {
    bucket = { tokens: limit, last: now };
    buckets.set(key, bucket);
  }
  // Refill proportionally.
  const elapsed = now - bucket.last;
  bucket.tokens = Math.min(limit, bucket.tokens + (elapsed / windowMs) * limit);
  bucket.last = now;

  if (bucket.tokens < 1) {
    return { ok: false, retryAfterSec: Math.ceil(((1 - bucket.tokens) / limit) * 60) };
  }
  bucket.tokens -= 1;
  return { ok: true, retryAfterSec: 0 };
}

export function clientKey(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  return (fwd ? fwd.split(",")[0].trim() : "local") || "local";
}
