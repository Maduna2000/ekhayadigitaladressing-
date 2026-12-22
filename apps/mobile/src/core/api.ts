import type { AddressView, NearbyItem, ProfileResponse, SyncOp, SyncResultItem } from "@ekhaya/shared";

export class NetworkError extends Error {}

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export interface ApiOptions {
  baseUrl: string;
  deviceId: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createApi(opts: ApiOptions) {
  const f = opts.fetchImpl ?? fetch;
  const base = opts.baseUrl.replace(/\/+$/, "");

  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 15_000);
    let res: Response;
    try {
      res = await f(base + path, {
        method,
        headers: { "content-type": "application/json", "x-device-id": opts.deviceId },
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
      throw new HttpError(res.status, data?.error?.code ?? "http_error", data?.error?.message ?? `HTTP ${res.status}`, data?.error?.details);
    }
    return data as T;
  }

  return {
    getProfile: () => request<ProfileResponse>("GET", "/v1/profile"),
    getAddress: (id: string) => request<AddressView>("GET", `/v1/addresses/${encodeURIComponent(id)}`),
    nearby: (lat: number, lng: number, r = 300) =>
      request<{ results: NearbyItem[] }>("GET", `/v1/addresses/nearby?lat=${lat}&lng=${lng}&r=${r}`).then((x) => x.results),
    sync: (ops: SyncOp[]) => request<{ results: SyncResultItem[] }>("POST", "/v1/sync", { ops }).then((x) => x.results),
  };
}

export type Api = ReturnType<typeof createApi>;
