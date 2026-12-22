import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { createTestDb } from "./pg";

let ALICE = "";
let BOB = "";
let CARA = "";

const street = {
  class: "street",
  components: { locality: "Matsapha", street_name: "Example Street", plot_number: "12", unit: "4" },
  lat: -26.51,
  lng: 31.3,
  accuracy_m: 6,
  aliases: [{ alias: "Next to the red gate", alias_type: "landmark" }],
};

let app: ReturnType<typeof createApp>;
let env: { DB: Awaited<ReturnType<typeof createTestDb>>; AUTH_SECRET: string };
let ipCounter = 0;

/** A new anonymous account, each from its own IP so sign-up limits do not interfere. */
async function signup(): Promise<string> {
  const ip = `10.1.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;
  const res = await app.request("/v1/auth/anonymous", { method: "POST", headers: { "x-forwarded-for": ip } }, env);
  return ((await res.json()) as any).token;
}

beforeEach(async () => {
  app = createApp();
  env = { DB: await createTestDb(), AUTH_SECRET: "test-secret-test-secret-1234" };
  ALICE = await signup();
  BOB = await signup();
  CARA = await signup();
});

/** `token` defaults to Alice; pass null to send no credentials. */
async function call(method: string, path: string, body?: unknown, token: string | null = ALICE) {
  const res = await app.request(
    path,
    {
      method,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    },
    env,
  );
  return { status: res.status, body: (await res.json()) as any };
}

async function createStreet(device = ALICE, overrides: Record<string, unknown> = {}) {
  const r = await call("POST", "/v1/addresses", { ...street, ...overrides }, device);
  expect(r.status).toBe(201);
  return r.body.id as string;
}

const here = { lat: street.lat, lng: street.lng, accuracy_m: 5 };

describe("basics", () => {
  it("answers health and unknown routes", async () => {
    expect((await call("GET", "/v1/health")).body).toEqual({ ok: true });
    expect((await call("GET", "/v1/nope")).status).toBe(404);
  });

  it("serves the profile for the app to cache", async () => {
    const { body } = await call("GET", "/v1/profile");
    expect(body.profile.confirmed).toBe(false);
    const codes = body.classes.map((c: any) => c.code);
    expect(codes).toEqual(expect.arrayContaining(["street", "rural", "informal_settlement"]));
    const rural = body.classes.find((c: any) => c.code === "rural");
    expect(rural.components.map((c: any) => c.code)).toEqual(["region", "inkhundla", "umphakatsi", "sigodzi", "homestead"]);
    expect(body.postcodes.some((p: any) => p.code === "M202")).toBe(true);
  });

  it("requires sign-in for addresses, sync and nearby, and rejects bad JSON", async () => {
    expect((await call("POST", "/v1/addresses", street, null)).status).toBe(401);
    expect((await call("GET", "/v1/addresses/nearby?lat=-26.5&lng=31.3", undefined, null)).status).toBe(401);
    expect((await call("POST", "/v1/sync", { ops: [] }, null)).status).toBe(401);
    expect((await call("GET", "/v1/profile", undefined, null)).status).toBe(200);
    const bad = await call("POST", "/v1/addresses", "{nope", ALICE);
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("invalid_json");
  });
});

describe("create and read", () => {
  it("creates a street address, formats it and infers the postcode", async () => {
    const r = await call("POST", "/v1/addresses", street, ALICE);
    expect(r.status).toBe(201);
    expect(r.body.formatted).toBe("4, 12, Example Street, Matsapha M202");
    expect(r.body.postcode).toBe("M202");
    expect(r.body.verification).toBe("provisional");
    expect(r.body.confidence).toBe(0);
    expect(r.body.components.street_name).toBe("Example Street");
    expect(r.body.aliases[0].alias).toBe("Next to the red gate");
    const got = await call("GET", `/v1/addresses/${r.body.id}`);
    expect(got.body.id).toBe(r.body.id);
  });

  it("creates a rural address and matches the region to the official unit", async () => {
    const r = await call(
      "POST",
      "/v1/addresses",
      {
        class: "rural",
        components: { region: "hhohho", inkhundla: "Example", umphakatsi: "Example U", sigodzi: "Example S", homestead: "H-001" },
        lat: -26.3, lng: 31.1, accuracy_m: 10,
      },
      ALICE,
    );
    expect(r.status).toBe(201);
    expect(r.body.components.region).toBe("Hhohho");
  });

  it("rejects missing, unknown and badly placed input", async () => {
    const missing = await call("POST", "/v1/addresses", { ...street, components: { locality: "Matsapha" } }, ALICE);
    expect(missing.status).toBe(422);
    expect(missing.body.error.code).toBe("missing_components");
    expect(missing.body.error.details).toEqual(expect.arrayContaining(["street_name", "plot_number"]));

    const unknown = await call("POST", "/v1/addresses", { ...street, components: { ...street.components, homestead: "x" } }, ALICE);
    expect(unknown.body.error.code).toBe("unknown_components");

    expect((await call("POST", "/v1/addresses", { ...street, class: "castle" }, ALICE)).body.error.code).toBe("unknown_class");
    expect((await call("POST", "/v1/addresses", { ...street, postcode: "Z999" }, ALICE)).body.error.code).toBe("unknown_postcode");
    expect((await call("POST", "/v1/addresses", { ...street, lat: 10 }, ALICE)).body.error.code).toBe("validation_failed");
  });

  it("flags duplicates and returns the existing id", async () => {
    const id = await createStreet();
    const dup = await call("POST", "/v1/addresses", { ...street, components: { ...street.components, street_name: "example street" } }, BOB);
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("duplicate");
    expect(dup.body.error.details.existing_id).toBe(id);
  });

  it("is idempotent for the same device and refuses another device's id", async () => {
    const id = "11111111-aaaa-bbbb-cccc-222222222222";
    const first = await call("POST", "/v1/addresses", { ...street, id }, ALICE);
    expect(first.status).toBe(201);
    expect((await call("POST", "/v1/addresses", { ...street, id }, ALICE)).status).toBe(200);
    expect((await call("POST", "/v1/addresses", { ...street, id }, BOB)).status).toBe(409);
  });

  it("finds addresses nearby, sorted by distance", async () => {
    const id = await createStreet();
    await createStreet(BOB, { components: { ...street.components, plot_number: "99" }, lat: street.lat - 0.001 });
    const near = await call("GET", `/v1/addresses/nearby?lat=${street.lat}&lng=${street.lng}&r=300`);
    expect(near.status).toBe(200);
    expect(near.body.results[0].id).toBe(id);
    expect(near.body.results).toHaveLength(2);
    const tight = await call("GET", `/v1/addresses/nearby?lat=${street.lat}&lng=${street.lng}&r=50`);
    expect(tight.body.results).toHaveLength(1);
    expect((await call("GET", "/v1/addresses/nearby?lat=1&lng=1")).status).toBe(422);
    expect((await call("GET", `/v1/addresses/nearby?lat=${street.lat}&lng=${street.lng}&r=99999`)).status).toBe(422);
  });

  it("404s for a missing address", async () => {
    expect((await call("GET", "/v1/addresses/nope")).status).toBe(404);
  });
});

describe("evidence and confidence", () => {
  it("scores GPS proximity on the server, not from the client", async () => {
    const id = await createStreet();
    const ok = await call("POST", `/v1/addresses/${id}/events`, { signal: "gps_proximity", fix: here }, ALICE);
    expect(ok.status).toBe(201);
    expect(ok.body.event.score).toBe(1);
    expect(ok.body.address.confidence).toBeCloseTo(0.4, 9);
    expect(ok.body.address.verification).toBe("probable");

    const id2 = await createStreet(BOB, { components: { ...street.components, plot_number: "77" } });
    const far = await call("POST", `/v1/addresses/${id2}/events`, { signal: "gps_proximity", fix: { ...here, lat: here.lat - 0.01 } }, BOB);
    expect(far.body.event.score).toBe(0);
    expect(far.body.address.verification).toBe("provisional");
    const poor = await call("POST", `/v1/addresses/${id2}/events`, { signal: "gps_proximity", fix: { ...here, accuracy_m: 400 } }, BOB);
    expect(poor.body.event.score).toBe(0);
  });

  it("gives no score to mock-location fixes", async () => {
    const id = await createStreet();
    const r = await call("POST", `/v1/addresses/${id}/events`, { signal: "gps_proximity", fix: { ...here, mocked: true } }, ALICE);
    expect(r.body.event.score).toBe(0);
    expect(r.body.address.verification).toBe("provisional");
  });

  it("reports per-signal evidence and whether the viewer owns the address", async () => {
    const id = await createStreet();
    await call("POST", `/v1/addresses/${id}/events`, { signal: "gps_proximity", fix: here }, ALICE);
    await call("POST", `/v1/addresses/${id}/events`, { signal: "attestation" }, BOB);
    const mine = await call("GET", `/v1/addresses/${id}`, undefined, ALICE);
    expect(mine.body.is_mine).toBe(true);
    const sig = (n: string) => mine.body.evidence.find((e: any) => e.signal === n);
    expect(mine.body.evidence.map((e: any) => e.signal)).toEqual(["gps_proximity", "gps_dwell", "landmark_match", "attestation", "delivery"]);
    expect(sig("gps_proximity")).toMatchObject({ weight: 0.4, best_score: 1, contributors: 1 });
    expect(sig("attestation")).toMatchObject({ best_score: 1, contributors: 1 });
    expect(sig("gps_dwell")).toMatchObject({ best_score: 0, contributors: 0 });
    expect((await call("GET", `/v1/addresses/${id}`, undefined, BOB)).body.is_mine).toBe(false);
    expect((await call("GET", `/v1/addresses/${id}`, undefined, CARA)).body.is_mine).toBe(false);
  });

  it("scores dwell from samples and rejects implausible times", async () => {
    const id = await createStreet();
    const now = Date.now();
    const sample = (agoSec: number) => ({ ...here, at: new Date(now - agoSec * 1000).toISOString() });
    const ok = await call("POST", `/v1/addresses/${id}/events`, { signal: "gps_dwell", samples: [sample(700), sample(400), sample(100)] }, ALICE);
    expect(ok.status).toBe(201);
    expect(ok.body.event.score).toBe(1);

    const future = await call("POST", `/v1/addresses/${id}/events`, { signal: "gps_dwell", samples: [sample(0), sample(-600), sample(-1200)] }, ALICE);
    expect(future.body.error.code).toBe("future_timestamp");
    const old = await call("POST", `/v1/addresses/${id}/events`, { signal: "gps_dwell", samples: [sample(200000), sample(199000), sample(198000)] }, ALICE);
    expect(old.body.error.code).toBe("stale_samples");
  });

  it("does not let the creator verify their own address", async () => {
    const id = await createStreet();
    const now = Date.now();
    const sample = (agoSec: number) => ({ ...here, at: new Date(now - agoSec * 1000).toISOString() });
    await call("POST", `/v1/addresses/${id}/events`, { signal: "gps_proximity", fix: here }, ALICE);
    const r = await call("POST", `/v1/addresses/${id}/events`, { signal: "gps_dwell", samples: [sample(700), sample(400), sample(100)] }, ALICE);
    expect(r.body.address.confidence).toBeCloseTo(0.7, 9);
    expect(r.body.address.verification).toBe("probable"); // 0.7 but nobody independent yet

    const own = await call("POST", `/v1/addresses/${id}/events`, { signal: "attestation" }, ALICE);
    expect(own.status).toBe(403);

    const bob = await call("POST", `/v1/addresses/${id}/events`, { signal: "attestation" }, BOB);
    expect(bob.status).toBe(201);
    expect(bob.body.address.confidence).toBeCloseTo(0.8, 9);
    expect(bob.body.address.verification).toBe("verified");
    expect(bob.body.address.verified_at).toBeTruthy();
  });

  it("allows one attestation per person", async () => {
    const id = await createStreet();
    expect((await call("POST", `/v1/addresses/${id}/events`, { signal: "attestation" }, BOB)).status).toBe(201);
    const again = await call("POST", `/v1/addresses/${id}/events`, { signal: "attestation" }, BOB);
    expect(again.status).toBe(409);
    expect((await call("POST", `/v1/addresses/${id}/events`, { signal: "attestation" }, CARA)).status).toBe(201);
  });

  it("matches landmarks only against the creator's, from someone else", async () => {
    const id = await createStreet();
    const own = await call("POST", `/v1/addresses/${id}/events`, { signal: "landmark_match", landmark: "next to the red gate" }, ALICE);
    expect(own.status).toBe(403);
    const miss = await call("POST", `/v1/addresses/${id}/events`, { signal: "landmark_match", landmark: "the blue door" }, BOB);
    expect(miss.status).toBe(200);
    expect(miss.body.matched).toBe(false);
    expect(miss.body.event).toBeNull();
    const hit = await call("POST", `/v1/addresses/${id}/events`, { signal: "landmark_match", landmark: "NEXT TO THE RED GATE" }, BOB);
    expect(hit.status).toBe(201);
    expect(hit.body.address.confidence).toBeCloseTo(0.2, 9);
  });

  it("is idempotent on client_event_id", async () => {
    const id = await createStreet();
    const body = { signal: "gps_proximity", fix: here, client_event_id: "evt-0000-0001" };
    const a = await call("POST", `/v1/addresses/${id}/events`, body, ALICE);
    const b = await call("POST", `/v1/addresses/${id}/events`, body, ALICE);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.duplicate).toBe(true);
    expect(b.body.event.id).toBe(a.body.event.id);
    expect((await call("POST", `/v1/addresses/${id}/events`, body, BOB)).status).toBe(409);
  });

  it("only the creator adds aliases", async () => {
    const id = await createStreet();
    expect((await call("POST", `/v1/addresses/${id}/aliases`, { alias: "Gogo's shop", language: "ss" }, BOB)).status).toBe(403);
    const ok = await call("POST", `/v1/addresses/${id}/aliases`, { alias: "Gogo's shop", language: "ss" }, ALICE);
    expect(ok.status).toBe(200);
    expect(ok.body.aliases.map((a: any) => a.alias)).toContain("Gogo's shop");
  });
});

describe("sync", () => {
  it("applies a queued batch and reports each op", async () => {
    const id = "22222222-aaaa-bbbb-cccc-333333333333";
    const r = await call(
      "POST",
      "/v1/sync",
      {
        ops: [
          { op: "create_address", body: { ...street, id } },
          { op: "add_event", address_id: id, body: { signal: "gps_proximity", fix: here, client_event_id: "sync-evt-0001" } },
          { op: "add_event", address_id: "missing-id", body: { signal: "attestation" } },
          { op: "create_address", body: { ...street, id } },
        ],
      },
      ALICE,
    );
    expect(r.status).toBe(200);
    expect(r.body.results.map((x: any) => x.status)).toEqual([201, 201, 404, 200]);
    expect((await call("GET", `/v1/addresses/${id}`)).body.verification).toBe("probable");
  });

  it("validates the batch envelope", async () => {
    expect((await call("POST", "/v1/sync", { ops: [] }, ALICE)).status).toBe(422);
  });
});
