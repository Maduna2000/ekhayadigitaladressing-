import type { SyncOp } from "@ekhaya/shared";
import { HttpError, NetworkError, type Api } from "./api";
import { Emitter, readJson, type KV } from "./kv";

export interface QueuedOp {
  key: string;
  op: SyncOp;
  queuedAt: string;
  attempts: number;
  status: "pending" | "failed";
  error?: { status: number; code?: string; message: string };
}

export interface Applied {
  item: QueuedOp;
  status: number;
  body: any;
}

export interface FlushResult {
  sent: number;
  failed: number;
  /** True when the server could not be reached (or answered 5xx); the ops stay queued. */
  offline: boolean;
  /** The server rejected the session (401). Ops stay queued until the user signs in again. */
  unauthorized?: boolean;
  applied: Applied[];
}

const BATCH = 50;
/** Op-level statuses that are worth retrying later instead of marking the op failed. */
const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);

/**
 * Persistent queue of writes made while offline. Every op carries a client-generated id,
 * so a retry after a lost response is harmless: the server answers 200 instead of 201.
 */
export class Outbox extends Emitter {
  private items: QueuedOp[] = [];
  private chain: Promise<unknown> = Promise.resolve();
  private flushing: Promise<FlushResult> | null = null;

  constructor(
    private kv: KV,
    private newId: () => string,
    private storeKey = "outbox.v1",
    private now: () => string = () => new Date().toISOString(),
  ) {
    super();
  }

  async load() {
    this.items = await readJson<QueuedOp[]>(this.kv, this.storeKey, []);
    this.emit();
  }

  list(): QueuedOp[] {
    return this.items;
  }
  pending(): QueuedOp[] {
    return this.items.filter((i) => i.status === "pending");
  }
  failed(): QueuedOp[] {
    return this.items.filter((i) => i.status === "failed");
  }

  /** Run changes one at a time so concurrent callers never overwrite each other. */
  private mutate<T>(fn: () => T | Promise<T>): Promise<T> {
    const run = this.chain.then(async () => {
      const out = await fn();
      await this.kv.setItem(this.storeKey, JSON.stringify(this.items));
      this.emit();
      return out;
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  enqueue(op: SyncOp): Promise<QueuedOp> {
    return this.mutate(() => {
      const item: QueuedOp = { key: this.newId(), op, queuedAt: this.now(), attempts: 0, status: "pending" };
      this.items = [...this.items, item];
      return item;
    });
  }

  dismiss(key: string) {
    return this.mutate(() => void (this.items = this.items.filter((i) => i.key !== key)));
  }

  retry(key: string) {
    return this.mutate(
      () =>
        void (this.items = this.items.map((i) => (i.key === key ? { ...i, status: "pending", error: undefined } : i))),
    );
  }

  /** Send pending ops in order. Concurrent calls share one in-flight flush. */
  flush(api: Api): Promise<FlushResult> {
    if (this.flushing) return this.flushing;
    this.flushing = this.doFlush(api).finally(() => (this.flushing = null));
    return this.flushing;
  }

  private async doFlush(api: Api): Promise<FlushResult> {
    await this.chain;
    const out: FlushResult = { sent: 0, failed: 0, offline: false, applied: [] };
    while (this.pending().length) {
      const batch = this.pending().slice(0, BATCH);
      let results;
      try {
        results = await api.sync(batch.map((b) => b.op));
      } catch (e) {
        if (e instanceof HttpError && e.status === 401) {
          out.offline = true;
          out.unauthorized = true;
          return out;
        }
        const transient = e instanceof NetworkError || (e instanceof HttpError && RETRYABLE.has(e.status));
        if (transient) {
          await this.mutate(() => void (this.items = this.items.map((i) => (batch.some((b) => b.key === i.key) ? { ...i, attempts: i.attempts + 1 } : i))));
          out.offline = true;
          return out;
        }
        // The whole batch was rejected (for example a bad request): mark it failed so it stops blocking.
        const err = e as HttpError;
        await this.mutate(
          () =>
            void (this.items = this.items.map((i) =>
              batch.some((b) => b.key === i.key)
                ? { ...i, status: "failed" as const, error: { status: err.status ?? 0, code: err.code, message: err.message } }
                : i,
            )),
        );
        out.failed += batch.length;
        continue;
      }

      const done = new Set<string>();
      const bad = new Map<string, QueuedOp["error"]>();
      const retry = new Set<string>();
      for (const r of results) {
        const item = batch[r.index];
        if (!item) continue;
        if (r.status >= 200 && r.status < 300) {
          done.add(item.key);
          out.sent++;
          out.applied.push({ item, status: r.status, body: r.body });
        } else if (RETRYABLE.has(r.status)) {
          retry.add(item.key);
        } else {
          const e = (r.body as any)?.error;
          bad.set(item.key, { status: r.status, code: e?.code, message: e?.message ?? `HTTP ${r.status}` });
          out.failed++;
        }
      }
      await this.mutate(
        () =>
          void (this.items = this.items
            .filter((i) => !done.has(i.key))
            .map((i) => {
              if (bad.has(i.key)) return { ...i, status: "failed" as const, error: bad.get(i.key) };
              if (batch.some((b) => b.key === i.key)) return { ...i, attempts: i.attempts + 1 };
              return i;
            })),
      );
      if (retry.size) {
        out.offline = true;
        return out;
      }
    }
    return out;
  }
}
