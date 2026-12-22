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
}

export const PROFILE_CODE = "SZNS-ISO19160";

export const nowIso = () => new Date().toISOString();
