import type { Db, Stmt } from "./db";

/** What the API needs from a Postgres driver. Implemented for Encore's Database and for PGlite (tests). */
export interface PgClient {
  /** Run a statement with numbered ($1, $2, ...) parameters and return its rows (empty for writes without RETURNING). */
  rows(sql: string, params: unknown[]): Promise<Record<string, unknown>[]>;
  /** Run `fn` in a transaction: commit if it resolves, roll back if it throws. */
  transaction<T>(fn: (tx: PgClient) => Promise<T>): Promise<T>;
}

/** Turn `?` placeholders into $1, $2, ... Question marks inside quoted strings are left alone. */
export function toPgPlaceholders(sql: string): string {
  let out = "";
  let n = 0;
  let quote: string | null = null;
  for (const ch of sql) {
    if (quote) {
      if (ch === quote) quote = null;
      out += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      out += ch;
    } else if (ch === "?") {
      out += `$${++n}`;
    } else {
      out += ch;
    }
  }
  return out;
}

class PgStmt implements Stmt {
  constructor(readonly client: PgClient, readonly sql: string, readonly params: unknown[] = []) {}
  bind(...values: unknown[]): Stmt {
    // undefined is not a SQL value; the schemas use null for "none".
    return new PgStmt(this.client, this.sql, values.map((v) => (v === undefined ? null : v)));
  }
  async first<T>(): Promise<T | null> {
    return ((await this.client.rows(this.sql, this.params))[0] as T | undefined) ?? null;
  }
  async all<T>(): Promise<{ results: T[] }> {
    return { results: (await this.client.rows(this.sql, this.params)) as T[] };
  }
  async run(): Promise<unknown> {
    await this.client.rows(this.sql, this.params);
    return {};
  }
}

export function createPgDb(client: PgClient): Db {
  return {
    prepare: (query) => new PgStmt(client, toPgPlaceholders(query)),
    async batch(statements) {
      return client.transaction(async (tx) => {
        for (const s of statements as PgStmt[]) await tx.rows(s.sql, s.params);
        return [];
      });
    },
  };
}
