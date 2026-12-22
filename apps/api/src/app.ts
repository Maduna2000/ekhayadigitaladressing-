import { Hono, type Context } from "hono";
import type { ZodTypeAny, output } from "zod";
import { aliasInput, createAddressInput, eventInput, inEswatini, otpVerifyInput, phoneInput, syncInput } from "@ekhaya/shared";
import { ApiError } from "./errors";
import type { Env } from "./db";
import * as svc from "./service";
import * as auth from "./auth";
import { GUARD_POLICY, POLICY, type Guard } from "./policy";
import { RateLimiter } from "./ratelimit";
import { senderFromEnv, type OtpSender } from "./otp";

type Vars = { actor: string; tokenHash: string; limiter: RateLimiter; ip: string };
type AppEnv = { Bindings: Env; Variables: Vars };
type Ctx = Context<AppEnv>;

export interface AppOptions {
  /** Clock, for tests. */
  now?: () => number;
  /** Replace the sign-in code sender, for tests. */
  otpSender?: OtpSender;
}

const MAX_BODY_BYTES = 256 * 1024;

/**
 * The caller's address, for per-IP limits. Each trusted proxy appends the address it received the request from,
 * so the real client is `hops` entries from the right; anything further left is client-supplied and can be forged.
 */
export function clientIp(forwardedFor: string | undefined, hops = 1): string {
  const parts = (forwardedFor ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  return parts[parts.length - Math.max(1, hops)] ?? "unknown";
}

function parse<S extends ZodTypeAny>(schema: S, data: unknown): output<S> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new ApiError(
      422,
      "validation_failed",
      "Invalid request",
      r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    );
  }
  return r.data;
}

async function json(c: Ctx): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new ApiError(400, "invalid_json", "Body must be valid JSON");
  }
}

export function createApp(opts: AppOptions = {}) {
  const now = opts.now ?? Date.now;
  const app = new Hono<AppEnv>();

  const guardFor = (c: Ctx): Guard => async (kind) => c.get("limiter").hit(GUARD_POLICY[kind], c.get("actor"));
  const otpDeps = (c: Ctx): auth.OtpDeps => ({
    db: c.env.DB,
    secret: auth.requireSecret(c.env.AUTH_SECRET),
    limiter: c.get("limiter"),
    now,
    sender: opts.otpSender ?? senderFromEnv(c.env),
  });

  // Every API request: size cap, then a per-IP limit.
  app.use("/v1/*", async (c, next) => {
    if (Number(c.req.header("content-length") ?? 0) > MAX_BODY_BYTES) throw new ApiError(413, "payload_too_large", "Request is too large");
    const ip = clientIp(c.req.header("x-forwarded-for"), c.env.TRUSTED_PROXY_HOPS);
    const limiter = new RateLimiter(c.env.DB, now);
    c.set("ip", ip);
    c.set("limiter", limiter);
    await limiter.hit(POLICY.ipGlobal, ip);
    if (Math.random() < 0.005) await limiter.sweep();
    await next();
  });

  // Everything about addresses needs a signed-in user (anonymous counts), and gets a per-user limit.
  const requireAuth = async (c: Ctx, next: () => Promise<void>) => {
    const a = await auth.authenticate(c.env.DB, c.req.header("authorization"), now());
    if (!a) throw new ApiError(401, "unauthenticated", "Sign in to continue");
    c.set("actor", a.userId);
    c.set("tokenHash", a.tokenHash);
    await c.get("limiter").hit(POLICY.userGlobal, a.userId);
    await next();
  };
  for (const path of ["/v1/addresses/*", "/v1/sync", "/v1/auth/me", "/v1/auth/logout"]) app.use(path, requireAuth);

  app.get("/v1/health", (c) => c.json({ ok: true }));

  app.get("/v1/profile", async (c) => {
    const body = await svc.getProfile(c.env.DB);
    c.header("Cache-Control", "public, max-age=300");
    return c.json(body);
  });

  // ------------------------------------------------------------------ auth ---

  app.post("/v1/auth/anonymous", async (c) => {
    await c.get("limiter").hit(POLICY.anonSignup, c.get("ip"));
    return c.json(await auth.createAnonymous(c.env.DB, now()), 201);
  });

  app.post("/v1/auth/otp/request", async (c) => {
    const { phone } = parse(phoneInput, await json(c));
    return c.json(await auth.requestOtp(otpDeps(c), phone, c.get("ip")));
  });

  app.post("/v1/auth/otp/verify", async (c) => {
    const input = parse(otpVerifyInput, await json(c));
    // A device that is already signed in (even anonymously) brings its addresses along.
    const current = await auth.authenticate(c.env.DB, c.req.header("authorization"), now());
    return c.json(await auth.verifyOtp(otpDeps(c), input.phone, input.code, current, c.get("ip")));
  });

  app.get("/v1/auth/me", async (c) => c.json(await auth.me(c.env.DB, c.get("actor"))));

  app.post("/v1/auth/logout", async (c) => {
    await auth.revokeSession(c.env.DB, c.get("tokenHash"));
    return c.json({ ok: true });
  });

  // ------------------------------------------------------------- addresses ---

  app.post("/v1/addresses", async (c) => {
    const input = parse(createAddressInput, await json(c));
    const { created, address } = await svc.createAddress(c.env.DB, c.get("actor"), input, guardFor(c));
    return c.json(address, created ? 201 : 200);
  });

  // Registered before /:id so "mine" and "nearby" are not read as ids.
  app.get("/v1/addresses/mine", async (c) => c.json({ results: await svc.listMine(c.env.DB, c.get("actor")) }));

  app.get("/v1/addresses/nearby", async (c) => {
    const lat = Number(c.req.query("lat"));
    const lng = Number(c.req.query("lng"));
    const r = Number(c.req.query("r") ?? 200);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !inEswatini(lat, lng)) {
      throw new ApiError(422, "validation_failed", "lat and lng must be coordinates inside Eswatini");
    }
    if (!Number.isFinite(r) || r <= 0 || r > 2000) throw new ApiError(422, "validation_failed", "r must be between 1 and 2000 metres");
    await c.get("limiter").hit(POLICY.nearby, c.get("actor"));
    return c.json({ results: await svc.nearby(c.env.DB, lat, lng, r) });
  });

  app.get("/v1/addresses/:id", async (c) => c.json(await svc.getAddress(c.env.DB, c.req.param("id"), c.get("actor"))));

  app.post("/v1/addresses/:id/events", async (c) => {
    const input = parse(eventInput, await json(c));
    const res = await svc.addEvent(c.env.DB, c.get("actor"), c.req.param("id"), input, { now: now(), guard: guardFor(c) });
    return c.json(res, res.event && !res.duplicate ? 201 : 200);
  });

  app.post("/v1/addresses/:id/aliases", async (c) => {
    const input = parse(aliasInput, await json(c));
    return c.json(await svc.addAlias(c.env.DB, c.get("actor"), c.req.param("id"), input));
  });

  // Batch upload from the offline queue. Ops run in order; each reports its own status,
  // and an op that hits a rate limit comes back as 429 so the app can retry it later.
  app.post("/v1/sync", async (c) => {
    const { ops } = parse(syncInput, await json(c));
    const actor = c.get("actor");
    const guard = guardFor(c);
    const results: { index: number; status: number; body: unknown }[] = [];
    for (const [index, op] of ops.entries()) {
      try {
        if (op.op === "create_address") {
          const { created, address } = await svc.createAddress(c.env.DB, actor, op.body, guard);
          results.push({ index, status: created ? 201 : 200, body: address });
        } else if (op.op === "add_event") {
          const res = await svc.addEvent(c.env.DB, actor, op.address_id, op.body, { now: now(), guard });
          results.push({ index, status: res.event && !res.duplicate ? 201 : 200, body: res });
        } else {
          results.push({ index, status: 200, body: await svc.addAlias(c.env.DB, actor, op.address_id, op.body) });
        }
      } catch (e) {
        if (!(e instanceof ApiError)) throw e;
        results.push({ index, status: e.status, body: { error: { code: e.code, message: e.message, details: e.details, retry_after_s: e.retryAfterSec } } });
      }
    }
    return c.json({ results });
  });

  app.notFound((c) => c.json({ error: { code: "not_found", message: "No such route" } }, 404));

  app.onError((err, c) => {
    if (err instanceof ApiError) {
      if (err.retryAfterSec) c.header("Retry-After", String(err.retryAfterSec));
      return c.json({ error: { code: err.code, message: err.message, details: err.details } }, err.status as 400);
    }
    console.error(err);
    return c.json({ error: { code: "internal", message: "Something went wrong" } }, 500);
  });

  return app;
}
