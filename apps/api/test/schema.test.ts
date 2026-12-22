import { beforeEach, describe, expect, it } from "vitest";
import { bootTestPg, createTestDb, migrationFiles } from "./pg";

type Pg = Awaited<ReturnType<typeof bootTestPg>>;
let pg: Pg;

const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await pg.query<T>(sql, params)).rows[0]!;

async function addAddress(id: string, classCode: string, components: [string, string][], lat: number, lng: number, postcode: string, formatted: string) {
  const { id: classId } = await one<{ id: number }>(`SELECT id FROM address_class WHERE code = $1`, [classCode]);
  await pg.query(`INSERT INTO address (id, class_id, formatted, postcode, lat, lng, accuracy_m) VALUES ($1,$2,$3,$4,$5,$6,8)`, [id, classId, formatted, postcode, lat, lng]);
  for (const [code, value] of components) {
    const ct = await one<{ id: number }>(`SELECT id FROM component_type WHERE code = $1`, [code]);
    await pg.query(`INSERT INTO address_component (address_id, component_type_id, value) VALUES ($1,$2,$3)`, [id, ct.id, value]);
  }
  return classId;
}

const missingRequired = async (addressId: string, classId: number) =>
  (
    await pg.query<{ code: string }>(
      `SELECT ct.code FROM class_component cc JOIN component_type ct ON ct.id = cc.component_type_id
       WHERE cc.class_id = $1 AND cc.required = 1
         AND cc.component_type_id NOT IN (SELECT component_type_id FROM address_component WHERE address_id = $2)`,
      [classId, addressId],
    )
  ).rows.map((r) => r.code);

beforeEach(async () => {
  await createTestDb(); // migrated, empty of user data
  pg = await bootTestPg();
});

describe("migrations", () => {
  it("are numbered without gaps and use Encore's .up.sql naming", () => {
    const files = migrationFiles().map((m) => m.name);
    expect(files.map((f) => parseInt(f, 10))).toEqual(files.map((_, i) => i + 1));
    expect(files.every((f) => /^\d+_[a-z0-9_]+\.up\.sql$/.test(f))).toBe(true);
  });
});

describe("reference data and component rules", () => {
  it("seeds the placeholder profile, three classes and the signal weights", async () => {
    expect((await one<{ confirmed: number }>(`SELECT confirmed FROM profile WHERE code = 'SZNS-ISO19160'`)).confirmed).toBe(0);
    expect((await pg.query(`SELECT 1 FROM address_class`)).rows).toHaveLength(3);
    const w = await one<{ total: number }>(`SELECT SUM(weight) AS total FROM signal_weight`);
    expect(w.total).toBeCloseTo(1, 9);
  });

  it("finds required components that an address is missing", async () => {
    const c1 = await addAddress("a-urban", "street", [["locality", "Matsapha"], ["street_name", "Example Street"], ["plot_number", "12"], ["block", "B"], ["unit", "4"]], -26.51, 31.3, "M202", "Unit 4, Block B, 12 Example Street, Matsapha M202");
    const c2 = await addAddress("a-rural", "rural", [["region", "Hhohho"], ["inkhundla", "Example Inkhundla"], ["umphakatsi", "Example Umphakatsi"], ["sigodzi", "Example Sigodzi"], ["homestead", "H-001"]], -26.3, 31.1, "H100", "Homestead H-001, Example Sigodzi, Example Umphakatsi, Hhohho");
    const c3 = await addAddress("a-bad", "rural", [["region", "Manzini"]], -26.4, 31.2, "M200", "incomplete");
    expect(await missingRequired("a-urban", c1)).toEqual([]);
    expect(await missingRequired("a-rural", c2)).toEqual([]);
    expect((await missingRequired("a-bad", c3)).sort()).toEqual(["homestead", "inkhundla", "sigodzi", "umphakatsi"]);
  });
});

describe("confidence view", () => {
  it("is the weighted best score per signal over the total weight", async () => {
    await addAddress("a-rural", "rural", [["region", "Hhohho"]], -26.3, 31.1, "H100", "x");
    await addAddress("a-urban", "street", [["locality", "Matsapha"]], -26.51, 31.3, "M202", "y");
    await pg.query(`INSERT INTO address_event (address_id, signal, score) VALUES ('a-rural','gps_proximity',1.0), ('a-rural','gps_dwell',0.3), ('a-rural','gps_dwell',0.5)`);
    const rows = (await pg.query<{ address_id: string; confidence: number }>(`SELECT address_id, confidence FROM v_address_confidence`)).rows;
    const conf = Object.fromEntries(rows.map((r) => [r.address_id, r.confidence]));
    expect(conf["a-rural"]).toBeCloseTo(0.4 * 1 + 0.3 * 0.5, 9); // 0.55
    expect(conf["a-urban"]).toBe(0);
  });
});

describe("constraints", () => {
  beforeEach(async () => {
    await addAddress("a-urban", "street", [["locality", "Matsapha"]], -26.51, 31.3, "M202", "y");
  });

  it.each([
    ["a postcode that is not A999", `INSERT INTO postcode VALUES ('MATS','x',2)`],
    ["a position outside Eswatini", `UPDATE address SET lat = 10 WHERE id = 'a-urban'`],
    ["a confidence above 1", `UPDATE address SET confidence = 1.5 WHERE id = 'a-urban'`],
    ["an unknown signal", `INSERT INTO address_event (address_id, signal, score) VALUES ('a-urban','nope',0.5)`],
    ["a score above 1", `INSERT INTO address_event (address_id, signal, score) VALUES ('a-urban','gps_dwell',1.2)`],
    ["an unknown lifecycle", `UPDATE address SET lifecycle = 'maybe' WHERE id = 'a-urban'`],
    ["a user with a phone hash but no last four", `INSERT INTO app_user (id, phone_hash, created_at) VALUES ('u1','h','now')`],
  ])("rejects %s", async (_label, sql) => {
    await expect(pg.query(sql)).rejects.toThrow();
  });

  it("allows one attestation per actor per address, and any number of other signals", async () => {
    await pg.query(`INSERT INTO address_event (address_id, signal, score, actor_id) VALUES ('a-urban','attestation',1,'bob')`);
    await expect(pg.query(`INSERT INTO address_event (address_id, signal, score, actor_id) VALUES ('a-urban','attestation',1,'bob')`)).rejects.toThrow(/duplicate key/);
    await pg.query(`INSERT INTO address_event (address_id, signal, score, actor_id) VALUES ('a-urban','attestation',1,'cara')`);
    await pg.query(`INSERT INTO address_event (address_id, signal, score, actor_id) VALUES ('a-urban','gps_dwell',0.1,'bob'), ('a-urban','gps_dwell',0.1,'bob')`);
  });

  it("makes client event ids unique", async () => {
    await pg.query(`INSERT INTO address_event (address_id, signal, score, client_event_id) VALUES ('a-urban','gps_dwell',0.1,'evt-1')`);
    await expect(pg.query(`INSERT INTO address_event (address_id, signal, score, client_event_id) VALUES ('a-urban','gps_dwell',0.1,'evt-1')`)).rejects.toThrow(/duplicate key/);
  });

  it("cascades deletes from an address to its components, aliases and events", async () => {
    await pg.query(`INSERT INTO address_alias (address_id, alias, alias_type) VALUES ('a-urban','red gate','landmark')`);
    await pg.query(`INSERT INTO address_event (address_id, signal, score) VALUES ('a-urban','gps_dwell',0.1)`);
    await pg.query(`DELETE FROM address WHERE id = 'a-urban'`);
    for (const t of ["address_component", "address_alias", "address_event"]) expect((await pg.query(`SELECT 1 FROM ${t}`)).rows).toHaveLength(0);
  });
});

describe("Postgres specifics", () => {
  it("stores coordinates at full precision (DOUBLE PRECISION, not REAL)", async () => {
    await addAddress("a-precise", "street", [["locality", "Matsapha"]], -26.512345678, 31.301234567, "M202", "p");
    const r = await one<{ lat: number; lng: number }>(`SELECT lat, lng FROM address WHERE id = 'a-precise'`);
    expect(r.lat).toBe(-26.512345678);
    expect(r.lng).toBe(31.301234567);
  });

  it("stores unix-second windows beyond 2038 (BIGINT)", async () => {
    await pg.query(`INSERT INTO rate_limit (key, window_start, count) VALUES ('k', 4102444800, 1)`); // 2100-01-01
    expect(Number((await one<{ window_start: number }>(`SELECT window_start FROM rate_limit`)).window_start)).toBe(4102444800);
  });

  it("lets later inserts into seeded reference tables take fresh ids", async () => {
    const before = await one<{ max: number }>(`SELECT max(id) AS max FROM admin_unit`);
    const row = await one<{ id: number }>(`INSERT INTO admin_unit (component_type_id, name) VALUES (1, 'Test Region') RETURNING id`);
    expect(row.id).toBeGreaterThan(before.max);
  });

  it("writes ISO-8601 UTC timestamps by default", async () => {
    await addAddress("a-time", "street", [["locality", "Matsapha"]], -26.51, 31.3, "M202", "t");
    const r = await one<{ created_at: string }>(`SELECT created_at FROM address WHERE id = 'a-time'`);
    expect(r.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });
});
