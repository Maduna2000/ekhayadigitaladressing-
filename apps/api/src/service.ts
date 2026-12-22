import {
  boundingBox, computeConfidence, geohashEncode, haversineM, scoreDwell, scoreProximity, verificationState,
  type AddressView, type AliasInput, type CreateAddressInput, type EventInput, type EvidenceView,
} from "@ekhaya/shared";
import { ApiError } from "./errors";
import { PROFILE_CODE, isUniqueViolation, nowIso, type Db } from "./db";
import type { Guard } from "./policy";

// ----------------------------------------------------------------- types ---

interface AddressRow {
  id: string;
  class_id: number;
  class_code: string;
  official_id: string | null;
  formatted: string | null;
  postcode: string | null;
  lat: number;
  lng: number;
  accuracy_m: number | null;
  lifecycle: string;
  source: string;
  confidence: number;
  verification: string;
  verified_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}


const ADDRESS_SELECT = `SELECT a.*, ac.code AS class_code FROM address a JOIN address_class ac ON ac.id = a.class_id`;

// ------------------------------------------------------------------ read ---

export async function getAddress(db: Db, id: string, viewer?: string): Promise<AddressView> {
  const row = await db.prepare(`${ADDRESS_SELECT} WHERE a.id = ?`).bind(id).first<AddressRow>();
  if (!row) throw new ApiError(404, "not_found", "Address not found");
  const comps = await db
    .prepare(
      `SELECT ct.code, c.value FROM address_component c
       JOIN component_type ct ON ct.id = c.component_type_id WHERE c.address_id = ?`,
    )
    .bind(id)
    .all<{ code: string; value: string }>();
  const aliases = await db
    .prepare(`SELECT id, alias, alias_type, language FROM address_alias WHERE address_id = ? ORDER BY id`)
    .bind(id)
    .all<AddressView["aliases"][number]>();
  const evidence = await db
    .prepare(
      `SELECT w.signal, w.weight, COALESCE(MAX(e.score), 0) AS best_score,
              COUNT(DISTINCT CASE WHEN e.score > 0 THEN e.actor_id END)::int AS contributors
       FROM signal_weight w LEFT JOIN address_event e ON e.signal = w.signal AND e.address_id = ?
       GROUP BY w.signal, w.weight ORDER BY w.weight DESC, w.signal`,
    )
    .bind(id)
    .all<EvidenceView>();
  return {
    id: row.id,
    class: row.class_code,
    official_id: row.official_id,
    formatted: row.formatted,
    postcode: row.postcode,
    position: { lat: row.lat, lng: row.lng, accuracy_m: row.accuracy_m },
    lifecycle: row.lifecycle,
    source: row.source,
    confidence: row.confidence,
    verification: row.verification,
    verified_at: row.verified_at,
    components: Object.fromEntries(comps.results.map((c) => [c.code, c.value])),
    aliases: aliases.results,
    evidence: evidence.results,
    is_mine: !!viewer && row.created_by === viewer,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/** Addresses created by this user, newest first. Used to restore them on a new phone. */
export async function listMine(db: Db, actor: string): Promise<AddressView[]> {
  const rows = await db
    .prepare(`SELECT id FROM address WHERE created_by = ? ORDER BY created_at DESC, id LIMIT 50`)
    .bind(actor)
    .all<{ id: string }>();
  return Promise.all(rows.results.map((r) => getAddress(db, r.id, actor)));
}

export async function getProfile(db: Db) {
  const profile = await db
    .prepare(`SELECT code, name, version, confirmed, source FROM profile WHERE code = ?`)
    .bind(PROFILE_CODE)
    .first<{ code: string; name: string; version: string; confirmed: number; source: string | null }>();
  if (!profile) throw new ApiError(500, "no_profile", "Profile is not loaded");
  const classes = await db
    .prepare(
      `SELECT ac.id, ac.code, ac.name, ac.description, ac.confirmed FROM address_class ac
       JOIN profile p ON p.id = ac.profile_id WHERE p.code = ? ORDER BY ac.id`,
    )
    .bind(PROFILE_CODE)
    .all<{ id: number; code: string; name: string; description: string | null; confirmed: number }>();
  const comps = await db
    .prepare(
      `SELECT cc.class_id, ct.code, ct.name, ct.kind, cc.position, cc.required FROM class_component cc
       JOIN component_type ct ON ct.id = cc.component_type_id ORDER BY cc.class_id, cc.position`,
    )
    .all<{ class_id: number; code: string; name: string; kind: string; position: number; required: number }>();
  const units = await db
    .prepare(
      `SELECT u.id, u.parent_id, ct.code AS component, u.name, u.official_code FROM admin_unit u
       JOIN component_type ct ON ct.id = u.component_type_id ORDER BY u.id`,
    )
    .all();
  const postcodes = await db.prepare(`SELECT code, place_name, region_id FROM postcode ORDER BY code`).all();
  const weights = await db.prepare(`SELECT signal, weight FROM signal_weight ORDER BY signal`).all();
  return {
    profile: { ...profile, confirmed: !!profile.confirmed },
    classes: classes.results.map(({ id, ...c }) => ({
      ...c,
      confirmed: !!c.confirmed,
      components: comps.results
        .filter((x) => x.class_id === id)
        .map(({ class_id: _c, ...x }) => ({ ...x, required: !!x.required })),
    })),
    admin_units: units.results,
    postcodes: postcodes.results,
    signal_weights: weights.results,
  };
}

export async function nearby(db: Db, lat: number, lng: number, radiusM: number) {
  const box = boundingBox({ lat, lng }, radiusM);
  const rows = await db
    .prepare(
      `SELECT id, formatted, lat, lng, confidence, verification FROM address
       WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ? LIMIT 500`,
    )
    .bind(box.latMin, box.latMax, box.lngMin, box.lngMax)
    .all<{ id: string; formatted: string | null; lat: number; lng: number; confidence: number; verification: string }>();
  return rows.results
    .map((r) => ({
      id: r.id,
      formatted: r.formatted,
      position: { lat: r.lat, lng: r.lng },
      distance_m: Math.round(haversineM({ lat, lng }, r)),
      confidence: r.confidence,
      verification: r.verification,
    }))
    .filter((r) => r.distance_m <= radiusM)
    .sort((a, b) => a.distance_m - b.distance_m)
    .slice(0, 50);
}

// ---------------------------------------------------------------- create ---

export async function createAddress(
  db: Db,
  actor: string,
  input: CreateAddressInput,
  guard?: Guard,
): Promise<{ created: boolean; address: AddressView }> {
  // Idempotent retry: same client id from the same device returns the existing record.
  if (input.id) {
    const existing = await db.prepare(`SELECT created_by FROM address WHERE id = ?`).bind(input.id).first<{ created_by: string | null }>();
    if (existing) {
      if (existing.created_by !== actor) throw new ApiError(409, "id_conflict", "That id is already used");
      return { created: false, address: await getAddress(db, input.id, actor) };
    }
  }

  const cls = await db
    .prepare(
      `SELECT ac.id FROM address_class ac JOIN profile p ON p.id = ac.profile_id WHERE p.code = ? AND ac.code = ?`,
    )
    .bind(PROFILE_CODE, input.class)
    .first<{ id: number }>();
  if (!cls) throw new ApiError(422, "unknown_class", `Unknown address class "${input.class}"`);

  const defs = await db
    .prepare(
      `SELECT ct.id, ct.code, ct.kind, cc.position, cc.required FROM class_component cc
       JOIN component_type ct ON ct.id = cc.component_type_id WHERE cc.class_id = ? ORDER BY cc.position`,
    )
    .bind(cls.id)
    .all<{ id: number; code: string; kind: string; position: number; required: number }>();

  const allowed = new Set(defs.results.map((d) => d.code));
  const unknown = Object.keys(input.components).filter((k) => !allowed.has(k));
  if (unknown.length) throw new ApiError(422, "unknown_components", "Components not used by this class", unknown);
  const missing = defs.results.filter((d) => d.required && !input.components[d.code]).map((d) => d.code);
  if (missing.length) throw new ApiError(422, "missing_components", "Required components are missing", missing);

  // Keep official spelling when a value matches a known administrative unit.
  const comps: { typeId: number; code: string; value: string; adminUnitId: number | null; position: number }[] = [];
  for (const d of defs.results) {
    let value = input.components[d.code];
    if (value === undefined) continue;
    let adminUnitId: number | null = null;
    if (d.kind === "admin") {
      const unit = await db
        .prepare(`SELECT id, name FROM admin_unit WHERE component_type_id = ? AND lower(name) = lower(?)`)
        .bind(d.id, value)
        .first<{ id: number; name: string }>();
      if (unit) {
        adminUnitId = unit.id;
        value = unit.name;
      }
    }
    comps.push({ typeId: d.id, code: d.code, value, adminUnitId, position: d.position });
  }

  let postcode = input.postcode ?? null;
  if (postcode) {
    const ok = await db.prepare(`SELECT code FROM postcode WHERE code = ?`).bind(postcode).first();
    if (!ok) throw new ApiError(422, "unknown_postcode", `Unknown postcode ${postcode}`);
  } else {
    const locality = comps.find((c) => c.code === "locality")?.value;
    if (locality) {
      const hit = await db.prepare(`SELECT code FROM postcode WHERE lower(place_name) = lower(?)`).bind(locality).first<{ code: string }>();
      postcode = hit?.code ?? null;
    }
  }

  const parts = [...comps].sort((a, b) => b.position - a.position).map((c) => c.value);
  const formatted = parts.join(", ") + (postcode ? ` ${postcode}` : "");

  const dup = await db
    .prepare(`SELECT id FROM address WHERE class_id = ? AND lower(formatted) = lower(?) LIMIT 1`)
    .bind(cls.id, formatted)
    .first<{ id: string }>();
  if (dup) throw new ApiError(409, "duplicate", "An address with these components already exists", { existing_id: dup.id });

  await guard?.("create_address"); // charged only when a new address is really about to be written
  const id = input.id ?? crypto.randomUUID();
  const now = nowIso();
  const stmts = [
    db
      .prepare(
        `INSERT INTO address (id, class_id, formatted, postcode, lat, lng, accuracy_m, geohash, created_by, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(id, cls.id, formatted, postcode, input.lat, input.lng, input.accuracy_m, geohashEncode(input.lat, input.lng), actor, now, now),
    ...comps.map((c) =>
      db.prepare(`INSERT INTO address_component (address_id, component_type_id, value, admin_unit_id) VALUES (?,?,?,?)`).bind(id, c.typeId, c.value, c.adminUnitId),
    ),
    ...input.aliases.map((a) =>
      db.prepare(`INSERT INTO address_alias (address_id, alias, alias_type, language) VALUES (?,?,?,?)`).bind(id, a.alias, a.alias_type, a.language),
    ),
  ];
  await db.batch(stmts);
  return { created: true, address: await getAddress(db, id, actor) };
}

// ----------------------------------------------------------------- alias ---

export async function addAlias(db: Db, actor: string, addressId: string, input: AliasInput) {
  const row = await db.prepare(`SELECT created_by FROM address WHERE id = ?`).bind(addressId).first<{ created_by: string | null }>();
  if (!row) throw new ApiError(404, "not_found", "Address not found");
  // Only the creator adds aliases; otherwise anyone could plant a landmark and then "match" it.
  if (row.created_by !== actor) throw new ApiError(403, "not_owner", "Only the creator can add aliases");
  const dup = await db
    .prepare(`SELECT id FROM address_alias WHERE address_id = ? AND lower(alias) = lower(?)`)
    .bind(addressId, input.alias)
    .first();
  if (!dup) {
    await db
      .prepare(`INSERT INTO address_alias (address_id, alias, alias_type, language) VALUES (?,?,?,?)`)
      .bind(addressId, input.alias, input.alias_type, input.language)
      .run();
  }
  return getAddress(db, addressId, actor);
}

// ---------------------------------------------------------------- events ---

const MAX_FUTURE_MS = 120_000;
const MAX_AGE_MS = 24 * 3600_000;
const MAX_SPAN_MS = 6 * 3600_000;

export interface EventResult {
  event: { id: number; signal: string; score: number } | null;
  matched?: boolean;
  duplicate?: boolean;
  address: AddressView;
}

export async function addEvent(
  db: Db,
  actor: string,
  addressId: string,
  input: EventInput,
  opts: { now?: number; guard?: Guard } = {},
): Promise<EventResult> {
  const nowMs = opts.now ?? Date.now();
  const addr = await db
    .prepare(`SELECT id, lat, lng, created_by FROM address WHERE id = ?`)
    .bind(addressId)
    .first<{ id: string; lat: number; lng: number; created_by: string | null }>();
  if (!addr) throw new ApiError(404, "not_found", "Address not found");
  const pin = { lat: addr.lat, lng: addr.lng };
  const isCreator = addr.created_by === actor;

  if (input.client_event_id) {
    const prior = await db
      .prepare(`SELECT id, address_id, actor_id, signal, score FROM address_event WHERE client_event_id = ?`)
      .bind(input.client_event_id)
      .first<{ id: number; address_id: string; actor_id: string | null; signal: string; score: number }>();
    if (prior) {
      if (prior.address_id !== addressId || prior.actor_id !== actor) throw new ApiError(409, "id_conflict", "That event id is already used");
      return { event: { id: prior.id, signal: prior.signal, score: prior.score }, duplicate: true, address: await getAddress(db, addressId, actor) };
    }
  }

  let score = 0;
  let where: { lat: number | null; lng: number | null; accuracy_m: number | null } = { lat: null, lng: null, accuracy_m: null };
  let detail: Record<string, unknown> = {};

  switch (input.signal) {
    case "gps_proximity": {
      score = scoreProximity(input.fix, pin);
      where = { lat: input.fix.lat, lng: input.fix.lng, accuracy_m: input.fix.accuracy_m };
      detail = { distance_m: Math.round(haversineM(input.fix, pin)) };
      break;
    }
    case "gps_dwell": {
      const times = input.samples.map((s) => Date.parse(s.at));
      if (times.some((t) => t > nowMs + MAX_FUTURE_MS)) throw new ApiError(422, "future_timestamp", "Sample time is in the future");
      if (times.some((t) => t < nowMs - MAX_AGE_MS)) throw new ApiError(422, "stale_samples", "Samples are older than 24 hours");
      if (Math.max(...times) - Math.min(...times) > MAX_SPAN_MS) throw new ApiError(422, "span_too_long", "Samples span more than 6 hours");
      score = scoreDwell(input.samples, pin);
      const last = input.samples[input.samples.length - 1]!;
      where = { lat: last.lat, lng: last.lng, accuracy_m: last.accuracy_m };
      detail = { samples: input.samples.length, seconds: Math.round((Math.max(...times) - Math.min(...times)) / 1000) };
      break;
    }
    case "landmark_match": {
      if (isCreator) throw new ApiError(403, "own_address", "Landmarks must be confirmed by someone other than the creator");
      const hit = await db
        .prepare(`SELECT id FROM address_alias WHERE address_id = ? AND lower(alias) = lower(?) AND alias_type IN ('landmark','local_name')`)
        .bind(addressId, input.landmark)
        .first<{ id: number }>();
      if (!hit) return { event: null, matched: false, address: await getAddress(db, addressId, actor) };
      score = 1;
      detail = { landmark: input.landmark, alias_id: hit.id };
      break;
    }
    case "attestation": {
      if (isCreator) throw new ApiError(403, "own_address", "Attestation must come from someone other than the creator");
      score = 1;
      break;
    }
  }

  await opts.guard?.(input.signal === "attestation" ? "attestation" : "event");

  let eventId: number;
  try {
    const res = (await db
      .prepare(
        `INSERT INTO address_event (address_id, signal, score, actor_id, lat, lng, accuracy_m, detail, client_event_id, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING id`,
      )
      .bind(addressId, input.signal, score, actor, where.lat, where.lng, where.accuracy_m, JSON.stringify(detail), input.client_event_id ?? null, nowIso())
      .first<{ id: number }>())!;
    eventId = res.id;
  } catch (e) {
    if (isUniqueViolation(e)) throw new ApiError(409, "already_recorded", "You have already submitted this evidence");
    throw e;
  }

  await recompute(db, addressId, addr.created_by);
  return {
    event: { id: eventId, signal: input.signal, score },
    ...(input.signal === "landmark_match" ? { matched: true } : {}),
    address: await getAddress(db, addressId, actor),
  };
}

/** Recompute confidence and verification state from the evidence rows. */
export async function recompute(db: Db, addressId: string, createdBy: string | null) {
  const w = await db.prepare(`SELECT signal, weight FROM signal_weight`).all<{ signal: string; weight: number }>();
  const weights = Object.fromEntries(w.results.map((r) => [r.signal, r.weight]));
  const ev = await db
    .prepare(`SELECT signal, MAX(score) AS score FROM address_event WHERE address_id = ? GROUP BY signal`)
    .bind(addressId)
    .all<{ signal: string; score: number }>();
  const confidence = computeConfidence(weights, ev.results);
  const ind = await db
    .prepare(`SELECT 1 AS x FROM address_event WHERE address_id = ? AND actor_id IS NOT NULL AND actor_id IS DISTINCT FROM ?::text AND score > 0 LIMIT 1`)
    .bind(addressId, createdBy)
    .first();
  const state = verificationState(confidence, { independent: !!ind });
  const now = nowIso();
  await db
    .prepare(
      `UPDATE address SET confidence = ?,
         verification = CASE WHEN verification IN ('disputed','stale') THEN verification ELSE ?::text END,
         verified_at = CASE WHEN ?::text = 'verified' THEN COALESCE(verified_at, ?::text) ELSE verified_at END,
         updated_at = ?
       WHERE id = ?`,
    )
    .bind(confidence, state, state, now, now, addressId)
    .run();
}
