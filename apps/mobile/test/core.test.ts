import { describe, expect, it, vi } from "vitest";
import type { ProfileClass, SyncOp } from "@ekhaya/shared";
import { HttpError, NetworkError, createApi } from "../src/core/api";
import { memoryKV } from "../src/core/kv";
import { Outbox } from "../src/core/outbox";
import { MineStore } from "../src/core/mine";
import { Session, type TokenStore } from "../src/core/session";
import { restoreMine } from "../src/core/restore";
import { describeError } from "../src/core/errors";
import { buildCreateInput, fixQuality, missingRequired, previewFormatted } from "../src/core/form";
import { DwellSession } from "../src/core/dwell";
import { FixCollector } from "../src/core/fixes";
import { formatDuration, stateInfo } from "../src/core/present";

const street: ProfileClass = {
  code: "street", name: "Street address", description: null, confirmed: false,
  components: [
    { code: "locality", name: "Town", kind: "locality", position: 1, required: true },
    { code: "street_name", name: "Street", kind: "thoroughfare", position: 2, required: true },
    { code: "plot_number", name: "Plot", kind: "number", position: 3, required: true },
    { code: "unit", name: "Unit", kind: "unit", position: 7, required: false },
  ],
};
const pin = { lat: -26.51, lng: 31.3 };

let n = 0;
const newId = () => `id-${String(++n).padStart(6, "0")}`;
const createEvt = (id: string): SyncOp => ({ op: "add_event", address_id: "addr-0001", body: { signal: "attestation", client_event_id: id } });

function fakeApi(handler: (ops: SyncOp[]) => Promise<{ index: number; status: number; body: unknown }[]>) {
  return { sync: vi.fn(handler) } as any;
}

describe("api client", () => {
  const mk = (res: Response | Error) =>
    createApi({ baseUrl: "https://x.test/", getToken: () => "ekh_token", fetchImpl: (async () => { if (res instanceof Error) throw res; return res; }) as any });

  it("sends the session token and parses JSON", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ results: [] }), { status: 200 }));
    const api = createApi({ baseUrl: "https://x.test/", getToken: () => "ekh_secret", fetchImpl: f as any });
    await api.nearby(-26.5, 31.3, 100);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://x.test/v1/addresses/nearby?lat=-26.5&lng=31.3&r=100");
    expect((init.headers as any).authorization).toBe("Bearer ekh_secret");
  });
  it("turns API errors into HttpError and connection problems into NetworkError", async () => {
    const err = await mk(new Response(JSON.stringify({ error: { code: "duplicate", message: "dup", details: { existing_id: "a" } } }), { status: 409 })).getAddress("x").catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 409, code: "duplicate", details: { existing_id: "a" } });
    expect(await mk(new Error("offline")).getProfile().catch((e) => e)).toBeInstanceOf(NetworkError);
  });
});

describe("outbox", () => {
  it("persists across restarts and keeps order", async () => {
    const kv = memoryKV();
    const a = new Outbox(kv, newId);
    await a.enqueue(createEvt("e-00000001"));
    await a.enqueue(createEvt("e-00000002"));
    const b = new Outbox(kv, newId);
    await b.load();
    expect(b.pending().map((i) => (i.op as any).body.client_event_id)).toEqual(["e-00000001", "e-00000002"]);
  });

  it("clears ops the server accepted, including idempotent repeats (200)", async () => {
    const box = new Outbox(memoryKV(), newId);
    await box.enqueue(createEvt("e-00000001"));
    await box.enqueue(createEvt("e-00000002"));
    const api = fakeApi(async (ops) => ops.map((_, index) => ({ index, status: index === 0 ? 201 : 200, body: { ok: true } })));
    const r = await box.flush(api);
    expect(r).toMatchObject({ sent: 2, failed: 0, offline: false });
    expect(box.list()).toHaveLength(0);
    expect(r.applied).toHaveLength(2);
  });

  it("keeps everything queued when offline, then succeeds later", async () => {
    const box = new Outbox(memoryKV(), newId);
    await box.enqueue(createEvt("e-00000001"));
    const down = fakeApi(async () => { throw new NetworkError("no signal"); });
    const r1 = await box.flush(down);
    expect(r1.offline).toBe(true);
    expect(box.pending()).toHaveLength(1);
    expect(box.pending()[0]!.attempts).toBe(1);
    const up = fakeApi(async (ops) => ops.map((_, index) => ({ index, status: 201, body: {} })));
    expect((await box.flush(up)).sent).toBe(1);
    expect(box.list()).toHaveLength(0);
  });

  it("moves permanently rejected ops to failed with the reason, and lets the user retry or dismiss", async () => {
    const box = new Outbox(memoryKV(), newId);
    await box.enqueue(createEvt("e-00000001"));
    await box.enqueue(createEvt("e-00000002"));
    const api = fakeApi(async (ops) => [
      { index: 0, status: 409, body: { error: { code: "duplicate", message: "An address with these components already exists" } } },
      { index: 1, status: 201, body: {} },
    ]);
    const r = await box.flush(api);
    expect(r).toMatchObject({ sent: 1, failed: 1 });
    expect(box.failed()[0]!.error).toMatchObject({ status: 409, code: "duplicate" });
    expect(box.pending()).toHaveLength(0);
    const key = box.failed()[0]!.key;
    await box.retry(key);
    expect(box.pending()).toHaveLength(1);
    await box.dismiss(key);
    expect(box.list()).toHaveLength(0);
  });

  it("treats rate limiting and 5xx on one op as retry-later", async () => {
    const box = new Outbox(memoryKV(), newId);
    await box.enqueue(createEvt("e-00000001"));
    const api = fakeApi(async () => [{ index: 0, status: 429, body: {} }]);
    const r = await box.flush(api);
    expect(r.offline).toBe(true);
    expect(box.pending()).toHaveLength(1);
  });

  it("marks a whole batch failed when the server rejects the request itself", async () => {
    const box = new Outbox(memoryKV(), newId);
    await box.enqueue(createEvt("e-00000001"));
    const api = fakeApi(async () => { throw new HttpError(422, "validation_failed", "Invalid request"); });
    const r = await box.flush(api);
    expect(r.failed).toBe(1);
    expect(box.failed()).toHaveLength(1);
  });

  it("shares one flush between concurrent callers and does not lose writes made during it", async () => {
    const box = new Outbox(memoryKV(), newId);
    await box.enqueue(createEvt("e-00000001"));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const api = fakeApi(async (ops) => { await gate; return ops.map((_, index) => ({ index, status: 201, body: {} })); });
    const p1 = box.flush(api);
    const p2 = box.flush(api);
    expect(p1).toBe(p2);
    await box.enqueue(createEvt("e-00000002")); // added while the first is in flight
    release();
    await p1;
    expect(api.sync).toHaveBeenCalledTimes(2); // second op went in the next loop pass
    expect(box.list()).toHaveLength(0);
  });
});

describe("mine store", () => {
  it("keeps my addresses and the latest server copy", async () => {
    const kv = memoryKV();
    const s = new MineStore(kv);
    await s.add({ id: "a1", class: "street", formatted: "12 Example", position: { ...pin, accuracy_m: 6 }, createdAt: "t" });
    await s.add({ id: "a1", class: "street", formatted: "dup", position: { ...pin, accuracy_m: 6 }, createdAt: "t" });
    expect(s.list()).toHaveLength(1);
    await s.setView({ id: "a1", formatted: "12 Example Street, Matsapha M202", confidence: 0.4 } as any);
    const again = new MineStore(kv);
    await again.load();
    expect(again.get("a1")!.formatted).toBe("12 Example Street, Matsapha M202");
    await again.setView({ id: "someone-else", formatted: "x" } as any);
    expect(again.list()).toHaveLength(1);
  });
});

describe("form", () => {
  it("finds missing required components and previews the address", () => {
    expect(missingRequired(street, { locality: "Matsapha", street_name: "  " })).toEqual(["street_name", "plot_number"]);
    expect(previewFormatted(street, { locality: "Matsapha", street_name: "Example Street", plot_number: "12", unit: "4" }))
      .toBe("4, 12, Example Street, Matsapha");
  });
  it("builds a create request with cleaned values and unique landmarks", () => {
    const input = buildCreateInput({
      id: "addr-0001", cls: street,
      values: { locality: " Matsapha ", street_name: "Example   Street", plot_number: "12", unit: "" },
      fix: { ...pin, accuracy_m: 7.26 },
      landmarks: ["Red gate", "red gate", " ", "Big tree"],
    });
    expect(input.components).toEqual({ locality: "Matsapha", street_name: "Example Street", plot_number: "12" });
    expect(input.aliases.map((a) => a.alias)).toEqual(["Red gate", "Big tree"]);
    expect(input.accuracy_m).toBe(7.3);
  });
  it("refuses incomplete or inaccurate input", () => {
    const base = { id: "addr-0001", cls: street, values: { locality: "M", street_name: "S", plot_number: "1" }, landmarks: [] };
    expect(() => buildCreateInput({ ...base, values: { locality: "M" }, fix: { ...pin, accuracy_m: 5 } })).toThrow(/Missing/);
    expect(() => buildCreateInput({ ...base, fix: { ...pin, accuracy_m: 80 } })).toThrow(/accurate/);
    expect(fixQuality(10)).toBe("good");
    expect(fixQuality(25)).toBe("fair");
    expect(fixQuality(45)).toBe("poor");
  });
});

describe("dwell session", () => {
  const t0 = Date.parse("2026-12-22T10:00:00Z");
  const at = (s: number) => new Date(t0 + s * 1000).toISOString();
  it("reports live progress with the server's scoring", () => {
    const d = new DwellSession(pin);
    expect(d.progress().canSubmit).toBe(false);
    for (const s of [0, 150, 300]) d.add({ ...pin, accuracy_m: 8, at: at(s) });
    const p = d.progress();
    expect(p.score).toBeCloseTo(0.5, 9);
    expect(p.seconds).toBe(300);
    expect(p.nearPin).toBe(true);
    expect(p.canSubmit).toBe(true);
  });
  it("gives no credit when the person leaves", () => {
    const d = new DwellSession(pin);
    d.add({ ...pin, accuracy_m: 8, at: at(0) });
    d.add({ lat: pin.lat - 0.01, lng: pin.lng, accuracy_m: 8, at: at(100) });
    d.add({ lat: pin.lat - 0.01, lng: pin.lng, accuracy_m: 8, at: at(200) });
    d.add({ lat: pin.lat - 0.01, lng: pin.lng, accuracy_m: 8, at: at(300) });
    expect(d.progress().score).toBe(0);
    expect(d.progress().nearPin).toBe(false);
  });
  it("thins long sessions to the API limit and keeps first and last", () => {
    const d = new DwellSession(pin);
    for (let i = 0; i < 500; i++) d.add({ ...pin, accuracy_m: 8, at: at(i) });
    const s = d.toSamples();
    expect(s).toHaveLength(200);
    expect(s[0]!.at).toBe(at(0));
    expect(s[199]!.at).toBe(at(499));
  });
});

describe("fix collector and labels", () => {
  it("keeps the best non-mock fix", () => {
    const c = new FixCollector();
    c.add({ ...pin, accuracy_m: 30 });
    c.add({ ...pin, accuracy_m: 9 });
    c.add({ ...pin, accuracy_m: 3, mocked: true });
    c.add({ ...pin, accuracy_m: 20 });
    expect(c.best()!.accuracy_m).toBe(9);
    expect(c.reached(10)).toBe(true);
    expect(c.reached(5)).toBe(false);
  });
  it("has a label for every state and a safe fallback", () => {
    for (const s of ["provisional", "probable", "verified", "disputed", "stale"]) expect(stateInfo(s).label).toBeTruthy();
    expect(stateInfo("weird").label).toBe("Provisional");
    expect(formatDuration(605)).toBe("10:05");
  });
});

const tokenStore = (initial: string | null = null): TokenStore & { value: string | null } => {
  const t = { value: initial, get: async () => t.value, set: async (v: string) => void (t.value = v), clear: async () => void (t.value = null) };
  return t;
};
const sessionRes = (token: string, anonymous = true, last4: string | null = null) => ({ token, expires_at: "x", user: { anonymous, phone_last4: last4 } });

describe("auth in the api client", () => {
  it("sends no token when signed out, and none when creating an anonymous account", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({}), { status: 201 }));
    let token: string | null = "ekh_old";
    const api = createApi({ baseUrl: "https://x.test", getToken: () => token, fetchImpl: f as any });
    await api.anonymous();
    expect(((f.mock.calls[0] as any)[1].headers as any).authorization).toBeUndefined();
    token = null;
    await api.getProfile();
    expect(((f.mock.calls[1] as any)[1].headers as any).authorization).toBeUndefined();
  });

  it("calls onUnauthorized on 401 only when a token was sent, and reads Retry-After", async () => {
    const onUnauthorized = vi.fn();
    const f = vi.fn(async () => new Response(JSON.stringify({ error: { code: "unauthenticated", message: "Sign in" } }), { status: 401 }));
    const withToken = createApi({ baseUrl: "https://x.test", getToken: () => "ekh_t", onUnauthorized, fetchImpl: f as any });
    await withToken.nearby(-26.5, 31.3).catch(() => undefined);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    const noToken = createApi({ baseUrl: "https://x.test", getToken: () => null, onUnauthorized, fetchImpl: f as any });
    await noToken.nearby(-26.5, 31.3).catch(() => undefined);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    const limited = createApi({
      baseUrl: "https://x.test", getToken: () => "ekh_t",
      fetchImpl: (async () => new Response(JSON.stringify({ error: { code: "rate_limited", message: "slow" } }), { status: 429, headers: { "retry-after": "540" } })) as any,
    });
    const e = await limited.requestCode("76123456").catch((x) => x);
    expect(e).toMatchObject({ status: 429, retryAfterSec: 540 });
    expect(describeError(e)).toMatch(/9 minutes/);
    expect(describeError(new NetworkError("x"))).toMatch(/No connection/);
  });
});

describe("outbox and sign-in", () => {
  it("keeps everything queued when the session is rejected, and says so", async () => {
    const box = new Outbox(memoryKV(), newId);
    await box.enqueue(createEvt("e-00000001"));
    const api = fakeApi(async () => { throw new HttpError(401, "unauthenticated", "Sign in"); });
    const r = await box.flush(api);
    expect(r).toMatchObject({ unauthorized: true, offline: true, failed: 0 });
    expect(box.pending()).toHaveLength(1);
    expect(box.failed()).toHaveLength(0);
  });
});

describe("session", () => {
  it("creates an anonymous account on first use and stores the token", async () => {
    const tokens = tokenStore();
    const s = new Session(tokens, memoryKV());
    await s.load();
    const api = { anonymous: vi.fn(async () => sessionRes("ekh_one")) };
    expect(await s.ensure(api)).toBe(true);
    expect(tokens.value).toBe("ekh_one");
    expect(s.snapshot()).toMatchObject({ hasToken: true, anonymous: true, expired: false });
    expect(await s.ensure(api)).toBe(true);
    expect(api.anonymous).toHaveBeenCalledTimes(1);
  });

  it("stays quiet when offline and tries again later", async () => {
    const s = new Session(tokenStore(), memoryKV());
    await s.load();
    let up = false;
    const api = { anonymous: async () => { if (!up) throw new NetworkError("offline"); return sessionRes("ekh_two"); } };
    expect(await s.ensure(api)).toBe(false);
    up = true;
    expect(await s.ensure(api)).toBe(true);
  });

  it("after the server ends the session it does not quietly start a new identity", async () => {
    const kv = memoryKV();
    const tokens = tokenStore();
    const s = new Session(tokens, kv);
    await s.adopt(sessionRes("ekh_a", false, "3456"));
    await s.end();
    expect(tokens.value).toBeNull();
    const api = { anonymous: vi.fn(async () => sessionRes("ekh_b")) };
    expect(await s.ensure(api)).toBe(false);
    expect(api.anonymous).not.toHaveBeenCalled();
    // The flag survives a restart.
    const again = new Session(tokens, kv);
    await again.load();
    expect(again.snapshot()).toMatchObject({ expired: true, phoneLast4: "3456" });
    expect(await again.ensure(api)).toBe(false);
    // Only an explicit choice starts fresh.
    await again.startFresh();
    expect(await again.ensure(api)).toBe(true);
    expect(again.snapshot()).toMatchObject({ anonymous: true, phoneLast4: null, expired: false });
  });

  it("signing in replaces the token and records the phone", async () => {
    const tokens = tokenStore("ekh_anon");
    const s = new Session(tokens, memoryKV());
    await s.load();
    await s.adopt(sessionRes("ekh_phone", false, "3456"));
    expect(tokens.value).toBe("ekh_phone");
    expect(s.snapshot()).toMatchObject({ anonymous: false, phoneLast4: "3456" });
  });
});

describe("restore after sign-in", () => {
  it("adds addresses from other devices without duplicating local ones", async () => {
    const mine = new MineStore(memoryKV());
    await mine.add({ id: "local-1", class: "street", formatted: "Local", position: { ...pin, accuracy_m: 5 }, createdAt: "t" });
    const view = (id: string) => ({ id, class: "street", formatted: `Addr ${id}`, position: { ...pin, accuracy_m: 6 }, created_at: "2026-12-01T00:00:00Z", confidence: 0.4 }) as any;
    const added = await restoreMine({ mine: async () => [view("local-1"), view("remote-2")] }, mine);
    expect(added).toBe(1);
    expect(mine.list().map((i) => i.id).sort()).toEqual(["local-1", "remote-2"]);
    expect(mine.get("remote-2")!.view!.confidence).toBe(0.4);
  });
});
