import { PGlite } from "@electric-sql/pglite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../src/db";
import { createPgDb, type PgClient } from "../src/pg";

export const MIGRATIONS_DIR = join(__dirname, "../src/migrations");

/** The migration files in the order Encore applies them. */
export function migrationFiles(): { name: string; sql: string }[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".up.sql"))
    .sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
    .map((name) => ({ name, sql: readFileSync(join(MIGRATIONS_DIR, name), "utf8") }));
}

function client(pg: Pick<PGlite, "query"> & { transaction?: PGlite["transaction"] }): PgClient {
  return {
    async rows(sql, params) {
      return (await pg.query(sql, params as unknown[])).rows as Record<string, unknown>[];
    },
    async transaction(fn) {
      // PGlite hands the callback a transaction object with the same query() method.
      return pg.transaction!(async (tx) => fn(client({ query: tx.query.bind(tx) })));
    },
  };
}

/** Tables the API writes to. Reference data (profile, classes, postcodes, signal weights) is left alone. */
const MUTABLE_TABLES = ["address", "address_component", "address_alias", "address_event", "app_user", "session", "otp_challenge", "rate_limit"];

let shared: Promise<PGlite> | null = null;

/** Boot Postgres and apply the real migrations once per test file. */
export function bootTestPg(): Promise<PGlite> {
  shared ??= (async () => {
    const pg = new PGlite();
    for (const m of migrationFiles()) await pg.exec(m.sql);
    return pg;
  })();
  return shared;
}

/** An empty in-memory Postgres (migrated, seeded with reference data only) behind the Db interface the API uses. */
export async function createTestDb(): Promise<Db & { pg: PGlite }> {
  const pg = await bootTestPg();
  await pg.exec(`TRUNCATE ${MUTABLE_TABLES.join(", ")} RESTART IDENTITY CASCADE`);
  return Object.assign(createPgDb(client(pg)), { pg });
}
