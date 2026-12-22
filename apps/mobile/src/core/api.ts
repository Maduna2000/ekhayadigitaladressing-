import type { AddressView, MeResponse, NearbyItem, ProfileResponse, SessionResponse, SyncOp, SyncResultItem } from "@ekhaya/shared";

export class NetworkError extends Error {}

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
    /** From the Retry-After header on 429 responses. */
    public retryAfterSec?: number,
  ) {
    super(message);
  }
}

export interface ApiOptions {
  baseUrl: string;
  /** Current session token, or null when signed out. Read on every request. */
  getToken: () => string | null;
  /** Called when the server says the session is no longer valid (401). */
  onUnauthorized?: () => void;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createApi(opts: ApiOptions) {
  const f = opts.fetchImpl ?? fetch;
  const base = opts.baseUrl.replace(/\/+$/, "");

  async function request<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
    const token = auth ? opts.getToken() : null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 15_000);
    let res: Response;
    try {
      res = await f(base + path, {
        method,
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctrl.signal,
      });
    } catch (e) {
      throw new NetworkError(e instanceof Error ? e.message : "Network request failed");
    } finally {
      clearTimeout(timer);
    }
    let data: any = null;
    try {
      data = await res.json();
    } catch {
      /* non-JSON body */
    }
    if (!res.ok) {
      if (res.status === 401 && token) opts.onUnauthorized?.();
      const retry = Number(res.headers.get("retry-after"));
      throw new HttpError(
        res.status,
        data?.error?.code ?? "http_error",
        data?.error?.message ?? `HTTP ${res.status}`,
        data?.error?.details,
        Number.isFinite(retry) && retry > 0 ? retry : undefined,
      );
    }
    return data as T;
  }

  return {
    /** Create an anonymous account. Sends no credentials. */
    anonymous: () => request<SessionResponse>("POST", "/v1/auth/anonymous", undefined, false),
    requestCode: (phone: string) => request<{ expires_in_s: number }>("POST", "/v1/auth/otp/request", { phone }),
    /** Sends the current token (if any) so an anonymous account's addresses move to the phone's account. */
    verifyCode: (phone: string, code: string) => request<SessionResponse>("POST", "/v1/auth/otp/verify", { phone, code }),
    mine: () => request<{ results: AddressView[] }>("GET", "/v1/addresses/mine").then((x) => x.results),
    me: () => request<MeResponse>("GET", "/v1/auth/me"),
    logout: () => request<{ ok: boolean }>("POST", "/v1/auth/logout"),
    getProfile: () => request<ProfileResponse>("GET", "/v1/profile"),
    getAddress: (id: string) => request<AddressView>("GET", `/v1/addresses/${encodeURIComponent(id)}`),
    nearby: (lat: number, lng: number, r = 300) =>
      request<{ results: NearbyItem[] }>("GET", `/v1/addresses/nearby?lat=${lat}&lng=${lng}&r=${r}`).then((x) => x.results),
    sync: (ops: SyncOp[]) => request<{ results: SyncResultItem[] }>("POST", "/v1/sync", { ops }).then((x) => x.results),
  };
}

export type Api = ReturnType<typeof createApi>;
