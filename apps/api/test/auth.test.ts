import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { createTestDb } from "./pg";
import { SESSION_LIFETIME_MS } from "../src/auth";
import { RateLimiter } from "../src/ratelimit";
import { POLICY } from "../src/policy";

const T0 = Date.parse("2026-12-22T10:00:00Z");
const MIN = 60_000;
const DAY = 86_400_000;
const PHONE = "7612 3456";

let t = T0;
let sent: { to: string; message: string }[] = [];
let failSend = false;
let app: ReturnType<typeof createApp>;
let env: any;
let ipN = 0;

const nextIp = () => `10.2.${Math.floor(++ipN / 250)}.${ipN % 250}`;

async function req(method: string, path: string, body?: unknown, opts: { token?: string | null; ip?: string; headers?: Record<string, string> } = {}) {
  const res = await app.request(
    path,
    {
      method,
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": opts.ip ?? nextIp(),
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...opts.headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    env,
  );
  return { status: res.status, headers: res.headers, body: (await res.json()) as any };
}

const signup = async (ip?: string) => (await req("POST", "/v1/auth/anonymous", undefined, { ip })).body.token as string;
const lastCode = () => /(\d{6})/.exec(sent[sent.length - 1]!.message)![1]!;

async function signInWithPhone(token: string | null, phone = PHONE) {
  expect((await req("POST", "/v1/auth/otp/request", { phone })).status).toBe(200);
  return req("POST", "/v1/auth/otp/verify", { phone, code: lastCode() }, { token });
}

const street = (plot: string, extra: object = {}) => ({
  class: "street",
  components: { locality: "Matsapha", street_name: "Example Street", plot_number: plot },
  lat: -26.51, lng: 31.3, accuracy_m: 6,
  ...extra,
});

beforeEach(async () => {
  t = T0;
  sent = [];
  failSend = false;
  ipN = 0;
  env = { DB: await createTestDb(), AUTH_SECRET: "test-secret-test-secret-1234" };
  app = createApp({
    now: () => t,
    otpSender: { send: async (to, message) => { if (failSend) throw new Error("gateway down"); sent.push({ to, message }); } },
  });
});

describe("sessions", () => {
  it("gives every install an anonymous account that works at once", async () => {
    const r = await req("POST", "/v1/auth/anonymous");
    expect(r.status).toBe(201);
    expect(r.body.user).toEqual({ anonymous: true, phone_last4: null });
    const me = await req("GET", "/v1/auth/me", undefined, { token: r.body.token });
    expect(me.body).toEqual({ anonymous: true, phone_last4: null });
  });

  it("rejects missing, malformed and unknown tokens", async () => {
    expect((await req("GET", "/v1/auth/me")).status).toBe(401);
    expect((await req("GET", "/v1/auth/me", undefined, { token: "nope" })).status).toBe(401);
    expect((await req("GET", "/v1/auth/me", undefined, { token: "ekh_" + "a".repeat(43) })).status).toBe(401);
    expect((await req("GET", "/v1/auth/me", undefined, { headers: { authorization: "Basic abc" } })).body.error.code).toBe("unauthenticated");
  });

  it("stores only a hash of the token", async () => {
    const token = await signup();
    const rows = (await env.DB.prepare(`SELECT token_hash FROM session`).all()).results as { token_hash: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token_hash).not.toContain(token);
    expect(rows[0]!.token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("logout revokes the session", async () => {
    const token = await signup();
    expect((await req("POST", "/v1/auth/logout", undefined, { token })).status).toBe(200);
    expect((await req("GET", "/v1/auth/me", undefined, { token })).status).toBe(401);
  });

  it("expires after the lifetime and renews while in use", async () => {
    const unused = await signup();
    const used = await signup();
    t = T0 + SESSION_LIFETIME_MS * 0.6;
    expect((await req("GET", "/v1/auth/me", undefined, { token: used })).status).toBe(200); // renews
    t = T0 + SESSION_LIFETIME_MS + DAY;
    expect((await req("GET", "/v1/auth/me", undefined, { token: unused })).status).toBe(401);
    expect((await req("GET", "/v1/auth/me", undefined, { token: used })).status).toBe(200);
  });
});

describe("phone sign-in", () => {
  it("attaches the phone to the anonymous account and keeps its addresses", async () => {
    const anon = await signup();
    const made = await req("POST", "/v1/addresses", street("12"), { token: anon });
    expect(made.status).toBe(201);

    const r = await signInWithPhone(anon);
    expect(r.status).toBe(200);
    expect(r.body.user).toEqual({ anonymous: false, phone_last4: "3456" });
    expect(r.body.merged).toBe(false);
    expect(sent[0]!.to).toBe("+26876123456");

    expect((await req("GET", "/v1/auth/me", undefined, { token: anon })).status).toBe(401); // old token retired
    const mine = await req("GET", `/v1/addresses/${made.body.id}`, undefined, { token: r.body.token });
    expect(mine.body.is_mine).toBe(true);
  });

  it("never stores the phone number or the code in the clear", async () => {
    await signInWithPhone(await signup());
    const code = lastCode();
    for (const table of ["app_user", "otp_challenge", "session"]) {
      const dump = JSON.stringify((await env.DB.prepare(`SELECT * FROM ${table}`).all()).results);
      expect(dump).not.toContain("76123456");
      expect(dump).not.toContain(code);
    }
  });

  it("signing in on a second device joins both devices' addresses", async () => {
    const phone1 = await signInWithPhone(await signup());
    const a = await req("POST", "/v1/addresses", street("1"), { token: phone1.body.token });

    const device2 = await signup();
    const b = await req("POST", "/v1/addresses", street("2"), { token: device2 });
    const r = await signInWithPhone(device2);
    expect(r.body.merged).toBe(true);

    for (const id of [a.body.id, b.body.id]) {
      expect((await req("GET", `/v1/addresses/${id}`, undefined, { token: r.body.token })).body.is_mine).toBe(true);
    }
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM app_user`).first()).n).toBe(1);
    const list = await req("GET", "/v1/addresses/mine", undefined, { token: r.body.token });
    expect(list.body.results.map((x: any) => x.id).sort()).toEqual([a.body.id, b.body.id].sort());
    expect(list.body.results.every((x: any) => x.is_mine)).toBe(true);
    expect((await req("GET", "/v1/addresses/mine", undefined, { token: await signup() })).body.results).toEqual([]);
    expect((await req("GET", "/v1/auth/me", undefined, { token: device2 })).status).toBe(401);
  });

  it("merging cannot turn someone else's vouching into self-vouching", async () => {
    const owner = await signInWithPhone(await signup());
    const made = await req("POST", "/v1/addresses", street("7"), { token: owner.body.token });
    const id = made.body.id;
    const here = { lat: -26.51, lng: 31.3, accuracy_m: 5 };
    await req("POST", `/v1/addresses/${id}/events`, { signal: "gps_proximity", fix: here }, { token: owner.body.token });
    const samples = [700, 400, 100].map((s) => ({ ...here, at: new Date(t - s * 1000).toISOString() }));
    await req("POST", `/v1/addresses/${id}/events`, { signal: "gps_dwell", samples }, { token: owner.body.token });

    const other = await signup();
    const att = await req("POST", `/v1/addresses/${id}/events`, { signal: "attestation" }, { token: other });
    expect(att.body.address.verification).toBe("verified");

    // The "other" device turns out to be the owner's own second phone.
    const merged = await signInWithPhone(other);
    expect(merged.body.merged).toBe(true);
    const after = await req("GET", `/v1/addresses/${id}`, undefined, { token: merged.body.token });
    expect(after.body.verification).toBe("probable");
    expect(after.body.confidence).toBeCloseTo(0.7, 9);
  });

  it("works without an anonymous account, creating one", async () => {
    const r = await signInWithPhone(null);
    expect(r.status).toBe(200);
    expect((await req("GET", "/v1/auth/me", undefined, { token: r.body.token })).body.phone_last4).toBe("3456");
  });

  it("rejects a wrong code, and burns the code after five wrong guesses", async () => {
    await req("POST", "/v1/auth/otp/request", { phone: PHONE });
    const good = lastCode();
    const bad = good === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      const r = await req("POST", "/v1/auth/otp/verify", { phone: PHONE, code: bad });
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe("invalid_code");
    }
    expect((await req("POST", "/v1/auth/otp/verify", { phone: PHONE, code: good })).status).toBe(400);
  });

  it("codes expire, are single use, and a newer code replaces an older one", async () => {
    await req("POST", "/v1/auth/otp/request", { phone: PHONE });
    const first = lastCode();
    t += 11 * MIN;
    expect((await req("POST", "/v1/auth/otp/verify", { phone: PHONE, code: first })).status).toBe(400);

    await req("POST", "/v1/auth/otp/request", { phone: PHONE });
    const older = lastCode();
    await req("POST", "/v1/auth/otp/request", { phone: PHONE });
    const newer = lastCode();
    if (older !== newer) expect((await req("POST", "/v1/auth/otp/verify", { phone: PHONE, code: older })).status).toBe(400);
    expect((await req("POST", "/v1/auth/otp/verify", { phone: PHONE, code: newer })).status).toBe(200);
    expect((await req("POST", "/v1/auth/otp/verify", { phone: PHONE, code: newer })).status).toBe(400); // already used
  });

  it("does not reveal whether a number has an account", async () => {
    await signInWithPhone(await signup());
    const known = await req("POST", "/v1/auth/otp/request", { phone: PHONE });
    const unknown = await req("POST", "/v1/auth/otp/request", { phone: "7999 0000" });
    expect(known.status).toBe(unknown.status);
    expect(known.body).toEqual(unknown.body);
  });

  it("validates input", async () => {
    expect((await req("POST", "/v1/auth/otp/request", { phone: "12" })).status).toBe(422);
    expect((await req("POST", "/v1/auth/otp/request", { phone: "abcdefgh" })).body.error.code).toBe("invalid_phone");
    expect((await req("POST", "/v1/auth/otp/verify", { phone: PHONE, code: "12" })).status).toBe(422);
  });
});

describe("failing closed", () => {
  it("refuses to run sign-in without a proper secret", async () => {
    env.AUTH_SECRET = "short";
    const r = await req("POST", "/v1/auth/otp/request", { phone: PHONE });
    expect(r.status).toBe(500);
    expect(r.body.error.code).toBe("misconfigured");
  });

  it("does not use the console sender in production", async () => {
    const prod = createApp({ now: () => t });
    env.ENVIRONMENT = "production";
    const res = await prod.request("/v1/auth/otp/request", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": nextIp() }, body: JSON.stringify({ phone: PHONE }) }, env);
    expect(res.status).toBe(503);
    expect(((await res.json()) as any).error.code).toBe("otp_unavailable");
  });

  it("reports a sending failure and leaves no usable code behind", async () => {
    failSend = true;
    const r = await req("POST", "/v1/auth/otp/request", { phone: PHONE });
    expect(r.status).toBe(503);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM otp_challenge`).first()).n).toBe(0);
  });

  it("rejects oversized bodies", async () => {
    const r = await req("POST", "/v1/addresses", street("1"), { token: await signup(), headers: { "content-length": String(300 * 1024) } });
    expect(r.status).toBe(413);
  });
});

describe("rate limits", () => {
  it("limits sign-in code requests per phone and tells the caller when to retry", async () => {
    for (let i = 0; i < 3; i++) expect((await req("POST", "/v1/auth/otp/request", { phone: PHONE })).status).toBe(200);
    const blocked = await req("POST", "/v1/auth/otp/request", { phone: PHONE });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("rate_limited");
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(Number(blocked.headers.get("retry-after"))).toBeLessThanOrEqual(600);
    expect((await req("POST", "/v1/auth/otp/request", { phone: "7999 0000" })).status).toBe(200); // other numbers unaffected
    t += 10 * MIN;
    expect((await req("POST", "/v1/auth/otp/request", { phone: PHONE })).status).toBe(200);
  });

  it("limits code guessing per phone across codes", async () => {
    await req("POST", "/v1/auth/otp/request", { phone: PHONE });
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await req("POST", "/v1/auth/otp/verify", { phone: PHONE, code: "000000" })).status);
    expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
  });

  it("limits anonymous sign-ups per IP", async () => {
    for (let i = 0; i < 10; i++) expect((await req("POST", "/v1/auth/anonymous", undefined, { ip: "9.9.9.9" })).status).toBe(201);
    expect((await req("POST", "/v1/auth/anonymous", undefined, { ip: "9.9.9.9" })).status).toBe(429);
    expect((await req("POST", "/v1/auth/anonymous", undefined, { ip: "9.9.9.10" })).status).toBe(201);
  });

  it("limits requests per IP", async () => {
    let last = 0;
    for (let i = 0; i < 601; i++) last = (await req("GET", "/v1/health", undefined, { ip: "8.8.8.8" })).status;
    expect(last).toBe(429);
  });

  it("limits new addresses per day, but not retries, and not rejected requests", async () => {
    const token = await signup();
    // Rejected requests (missing fields) do not use up quota.
    for (let i = 0; i < 25; i++) expect((await req("POST", "/v1/addresses", { ...street("x"), components: { locality: "Matsapha" } }, { token })).status).toBe(422);

    const first = await req("POST", "/v1/addresses", street("1", { id: "retry-test-0001" }), { token });
    expect(first.status).toBe(201);
    for (let i = 2; i <= 20; i++) expect((await req("POST", "/v1/addresses", street(String(i)), { token })).status).toBe(201);
    const over = await req("POST", "/v1/addresses", street("21"), { token });
    expect(over.status).toBe(429);
    expect(Number(over.headers.get("retry-after"))).toBeGreaterThan(0);

    // Re-sending an address that already exists is free.
    expect((await req("POST", "/v1/addresses", street("1", { id: "retry-test-0001" }), { token })).status).toBe(200);
    // The window rolls over.
    t += DAY;
    expect((await req("POST", "/v1/addresses", street("21"), { token })).status).toBe(201);
  });

  it("reports a limited op inside a sync batch as 429 so the app can retry later", async () => {
    const token = await signup();
    const ops = Array.from({ length: 22 }, (_, i) => ({ op: "create_address", body: street(String(100 + i)) }));
    const r = await req("POST", "/v1/sync", { ops }, { token });
    expect(r.status).toBe(200);
    const statuses = r.body.results.map((x: any) => x.status);
    expect(statuses.filter((s: number) => s === 201)).toHaveLength(20);
    expect(statuses.slice(20)).toEqual([429, 429]);
    expect(r.body.results[20].body.error.retry_after_s).toBeGreaterThan(0);
  });

  it("limits how fast one user can search nearby", async () => {
    const token = await signup();
    let last = 0;
    for (let i = 0; i < 121; i++) {
      t += 1000; // stay under the per-minute limit
      last = (await req("GET", "/v1/addresses/nearby?lat=-26.5&lng=31.3&r=100", undefined, { token })).status;
    }
    expect(last).toBe(429);
  });

  it("sweeps old windows", async () => {
    const limiter = new RateLimiter(env.DB, () => t);
    await limiter.hit(POLICY.createAddress, "u1");
    t += 3 * DAY;
    await limiter.hit(POLICY.createAddress, "u2");
    await limiter.sweep();
    const rows = (await env.DB.prepare(`SELECT key FROM rate_limit`).all()).results as { key: string }[];
    expect(rows.map((r) => r.key)).toEqual(["create_address:u2"]);
  });
});
