import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { D1Like, D1Statement } from "../src/db";

/** In-memory SQLite with the real migrations, exposed through the D1 interface the API uses. */
export function createTestD1(): D1Like {
  const sqlite = new DatabaseSync(":memory:");
  const dir = join(__dirname, "../../../db/migrations");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(dir, f), "utf8"));
  }
  const clean = (v: unknown[]) => v.map((x) => (x === undefined ? null : x)) as (string | number | null)[];

  class Stmt implements D1Statement {
    private params: unknown[] = [];
    constructor(private sql: string) {}
    bind(...values: unknown[]) {
      const s = new Stmt(this.sql);
      s.params = values;
      return s;
    }
    async first<T>() {
      return ((sqlite.prepare(this.sql).get(...clean(this.params)) as T | undefined) ?? null) as T | null;
    }
    async all<T>() {
      return { results: sqlite.prepare(this.sql).all(...clean(this.params)) as T[] };
    }
    async run() {
      sqlite.prepare(this.sql).run(...clean(this.params));
      return {};
    }
  }

  return {
    prepare: (q) => new Stmt(q),
    async batch(stmts) {
      sqlite.exec("BEGIN");
      try {
        for (const s of stmts) await s.run();
        sqlite.exec("COMMIT");
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
      return [];
    },
  };
}
