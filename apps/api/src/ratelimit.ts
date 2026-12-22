import type { Db } from "./db";
import { ApiError } from "./errors";
import type { Policy } from "./policy";

/** Fixed-window counters in Postgres. One upsert per check; old windows are swept occasionally. */
export class RateLimiter {
  constructor(private db: Db, private now: () => number = Date.now) {}

  /** Count `cost` against `policy` for `subject`; throws 429 when the window's limit is exceeded. */
  async hit(policy: Policy, subject: string, cost = 1): Promise<void> {
    const nowSec = Math.floor(this.now() / 1000);
    const windowStart = Math.floor(nowSec / policy.windowSec) * policy.windowSec;
    const row = await this.db
      .prepare(
        `INSERT INTO rate_limit (key, window_start, count) VALUES (?, ?, ?)
         ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limit.count + excluded.count
         RETURNING count`,
      )
      .bind(`${policy.key}:${subject}`, windowStart, cost)
      .first<{ count: number }>();
    if ((row?.count ?? cost) > policy.limit) {
      const retry = Math.max(1, windowStart + policy.windowSec - nowSec);
      throw new ApiError(429, "rate_limited", "Too many requests. Please wait and try again.", { policy: policy.key, limit: policy.limit, window_s: policy.windowSec }, retry);
    }
  }

  /** Remove windows that ended more than a day ago. */
  async sweep(): Promise<void> {
    const cutoff = Math.floor(this.now() / 1000) - 86_400 * 2;
    await this.db.prepare(`DELETE FROM rate_limit WHERE window_start < ?`).bind(cutoff).run();
  }
}
