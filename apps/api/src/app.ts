import { Hono } from "hono";
import type { ZodTypeAny, output } from "zod";
import { aliasInput, createAddressInput, eventInput, inEswatini, syncInput } from "@ekhaya/shared";
import { ApiError } from "./errors";
import type { Env } from "./db";
import * as svc from "./service";

type AppEnv = { Bindings: Env; Variables: { actor: string } };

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

async function json(c: { req: { json(): Promise<unknown> } }): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new ApiError(400, "invalid_json", "Body must be valid JSON");
  }
}

export function createApp() {
  const app = new Hono<AppEnv>();

  // Until real auth lands (M4), a device id identifies the actor on every write.
  app.use("/v1/*", async (c, next) => {
    if (c.req.method !== "GET") {
      const id = c.req.header("x-device-id") ?? "";
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
        throw new ApiError(401, "device_id_required", "Send an X-Device-Id header (8-64 characters: letters, digits, - or _)");
      }
      c.set("actor", id);
    }
    await next();
  });

  app.get("/v1/health", (c) => c.json({ ok: true }));

  app.get("/v1/profile", async (c) => {
    const body = await svc.getProfile(c.env.DB);
    c.header("Cache-Control", "public, max-age=300");
    return c.json(body);
  });

  app.post("/v1/addresses", async (c) => {
    const input = parse(createAddressInput, await json(c));
    const { created, address } = await svc.createAddress(c.env.DB, c.get("actor"), input);
    return c.json(address, created ? 201 : 200);
  });

  // Registered before /:id so "nearby" is not read as an id.
  app.get("/v1/addresses/nearby", async (c) => {
    const lat = Number(c.req.query("lat"));
    const lng = Number(c.req.query("lng"));
    const r = Number(c.req.query("r") ?? 200);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !inEswatini(lat, lng)) {
      throw new ApiError(422, "validation_failed", "lat and lng must be coordinates inside Eswatini");
    }
    if (!Number.isFinite(r) || r <= 0 || r > 2000) throw new ApiError(422, "validation_failed", "r must be between 1 and 2000 metres");
    return c.json({ results: await svc.nearby(c.env.DB, lat, lng, r) });
  });

  app.get("/v1/addresses/:id", async (c) => {
    const viewer = c.req.header("x-device-id") ?? undefined;
    return c.json(await svc.getAddress(c.env.DB, c.req.param("id"), viewer));
  });

  app.post("/v1/addresses/:id/events", async (c) => {
    const input = parse(eventInput, await json(c));
    const res = await svc.addEvent(c.env.DB, c.get("actor"), c.req.param("id"), input);
    return c.json(res, res.event && !res.duplicate ? 201 : 200);
  });

  app.post("/v1/addresses/:id/aliases", async (c) => {
    const input = parse(aliasInput, await json(c));
    return c.json(await svc.addAlias(c.env.DB, c.get("actor"), c.req.param("id"), input));
  });

  // Batch upload from the offline queue. Ops run in order; each reports its own status.
  app.post("/v1/sync", async (c) => {
    const { ops } = parse(syncInput, await json(c));
    const actor = c.get("actor");
    const results: { index: number; status: number; body: unknown }[] = [];
    for (const [index, op] of ops.entries()) {
      try {
        if (op.op === "create_address") {
          const { created, address } = await svc.createAddress(c.env.DB, actor, op.body);
          results.push({ index, status: created ? 201 : 200, body: address });
        } else if (op.op === "add_event") {
          const res = await svc.addEvent(c.env.DB, actor, op.address_id, op.body);
          results.push({ index, status: res.event && !res.duplicate ? 201 : 200, body: res });
        } else {
          results.push({ index, status: 200, body: await svc.addAlias(c.env.DB, actor, op.address_id, op.body) });
        }
      } catch (e) {
        if (e instanceof ApiError) {
          results.push({ index, status: e.status, body: { error: { code: e.code, message: e.message, details: e.details } } });
        } else {
          throw e;
        }
      }
    }
    return c.json({ results });
  });

  app.notFound((c) => c.json({ error: { code: "not_found", message: "No such route" } }, 404));

  app.onError((err, c) => {
    if (err instanceof ApiError) {
      return c.json({ error: { code: err.code, message: err.message, details: err.details } }, err.status as 400);
    }
    console.error(err);
    return c.json({ error: { code: "internal", message: "Something went wrong" } }, 500);
  });

  return app;
}
