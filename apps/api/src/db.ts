/** The slice of a SQL database the API uses: prepared statements with `?` placeholders, and atomic batches. */
export interface Stmt {
  bind(...values: unknown[]): Stmt;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
export interface Db {
  prepare(query: string): Stmt;
  /** Run the statements in order inside one transaction: all take effect, or none do. */
  batch(statements: Stmt[]): Promise<unknown[]>;
}

export interface Env {
  DB: Db;
  /** Secret used to key phone and code hashes (32+ random characters). */
  AUTH_SECRET?: string;
  /** "production" disables the console code sender, so a missing SMS gateway fails closed. */
  ENVIRONMENT?: string;
  /** HTTPS endpoint that sends an SMS. Receives POST {to, message} with an optional bearer token. */
  OTP_WEBHOOK_URL?: string;
  OTP_WEBHOOK_TOKEN?: string;
  /**
   * How many proxies sit in front of the API and append to X-Forwarded-For (default 1: the Encore gateway).
   * The client address is read this many entries from the right, because everything to the left is client-supplied.
   */
  TRUSTED_PROXY_HOPS?: number;
}

export const PROFILE_CODE = "SZNS-ISO19160";

export const nowIso = () => new Date().toISOString();

/** True when a database error is a unique-constraint violation (PGlite, node-postgres and the Encore SDK all report it). */
export function isUniqueViolation(e: unknown): boolean {
  const x = e as { code?: unknown; sqlState?: unknown; message?: unknown } | null;
  return x?.code === "23505" || x?.sqlState === "23505" || x?.code === "unique_violation" || /duplicate key value/i.test(String(x?.message ?? ""));
}
