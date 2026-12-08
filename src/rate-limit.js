// Shared, D1-backed fixed-window rate limiting.
//
// D1 is the authority so independent Worker isolates observe the same counter.
// Counters are intentionally short windows: a burst is delayed until the next
// window instead of permanently blocking a legitimate player. If D1 is
// unavailable the check fails open and logs the degradation; gameplay
// availability is more important than a best-effort anti-spam guard.
import { first, run } from './db.js';

export const RATE_LIMIT_POLICIES = Object.freeze({
  // General commands. High enough for normal rapid play and list lookups.
  command: { limit: 30, windowSeconds: 10 },
  // Turn actions and defense resolution.
  combat: { limit: 20, windowSeconds: 10 },
  // Inline keyboard callbacks (menus, target choice, defense).
  callback: { limit: 40, windowSeconds: 10 },
  // Expensive lifecycle operations.
  newgame: { limit: 3, windowSeconds: 60 },
  admin: { limit: 20, windowSeconds: 10 },
  // Private character-selection entry/search/confirmation.
  selection_start: { limit: 5, windowSeconds: 60 },
  selection_search: { limit: 20, windowSeconds: 30 },
  selection_choice: { limit: 40, windowSeconds: 30 },
  // Bug reports and other expensive diagnostics.
  report: { limit: 5, windowSeconds: 60 },
  // Unknown or malformed commands are ignored, but still counted.
  malformed: { limit: 10, windowSeconds: 30 },
});

const DAY_SECONDS = 24 * 60 * 60;

export function rateLimitPolicy(category) {
  return RATE_LIMIT_POLICIES[category] || null;
}

export function rateLimitBucket(category, subject) {
  return `${category}:${String(subject ?? '')}`;
}

// Atomically increments the counter for the current fixed window and reports
// whether the caller is within its policy. `now` is injectable for tests.
export async function consumeRateLimit(env, category, subject, { now } = {}) {
  const policy = rateLimitPolicy(category);
  if (!policy) return { allowed: true, remaining: Infinity, retryAfter: 0 };

  const nowSeconds = Number.isFinite(now) ? Math.floor(now) : Math.floor(Date.now() / 1000);
  const windowStart = nowSeconds - (nowSeconds % policy.windowSeconds);
  const bucket = rateLimitBucket(category, subject);

  try {
    const row = await first(
      env.DB,
      `INSERT INTO rate_limits (bucket_key, window_start, count)
       VALUES (?, ?, 1)
       ON CONFLICT(bucket_key) DO UPDATE SET
         count = CASE WHEN rate_limits.window_start=? THEN rate_limits.count + 1 ELSE 1 END,
         window_start = ?
       RETURNING count, window_start`,
      bucket, windowStart, windowStart, windowStart
    );

    const count = Number(row?.count || 0);
    const effectiveStart = Number(row?.window_start || windowStart);
    const retryAfter = Math.max(1, effectiveStart + policy.windowSeconds - nowSeconds);

    // Opportunistic bounded cleanup; never blocks the operation noticeably.
    if (count === 1 && Math.random() < 0.02) {
      try {
        await run(env.DB, 'DELETE FROM rate_limits WHERE window_start < ?', nowSeconds - DAY_SECONDS);
      } catch {
        // Cleanup is best effort.
      }
    }

    return {
      allowed: count <= policy.limit,
      remaining: Math.max(0, policy.limit - count),
      retryAfter,
      limit: policy.limit,
      windowSeconds: policy.windowSeconds,
      degraded: false,
    };
  } catch (error) {
    // Missing migration, D1 outage or a transient write error must not stop play.
    console.error(JSON.stringify({
      event: 'rate_limit_unavailable',
      category,
      message: String(error?.message || error),
    }));
    return { allowed: true, remaining: policy.limit, retryAfter: 0, degraded: true };
  }
}
