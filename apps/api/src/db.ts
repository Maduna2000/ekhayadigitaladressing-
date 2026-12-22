/** The slice of Cloudflare D1 the API uses. The real D1Database satisfies it structurally. */
export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
export interface D1Like {
  prepare(query: string): D1Statement;
  batch(statements: D1Statement[]): Promise<unknown[]>;
}

export interface Env {
  DB: D1Like;
  /** Secret used to key phone and code hashes. Set with `wrangler secret put AUTH_SECRET` (32+ random characters). */
  AUTH_SECRET?: string;
  /** "production" disables the console code sender, so a missing SMS gateway fails closed. */
  ENVIRONMENT?: string;
  /** HTTPS endpoint that sends an SMS. Receives POST {to, message} with `Authorization: Bearer <token>`. */
  OTP_WEBHOOK_URL?: string;
  OTP_WEBHOOK_TOKEN?: string;
}

export const PROFILE_CODE = "SZNS-ISO19160";

export const nowIso = () => new Date().toISOString();
