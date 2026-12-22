import { describe, expect, it } from "vitest";
import {
  computeConfidence, verificationState, geohashEncode, haversineM, boundingBox, inEswatini,
  scoreProximity, scoreDwell, createAddressInput, eventInput, normalizePhone, otpVerifyInput,
} from "../src";

const pin = { lat: -26.51, lng: 31.3 };
const weights = { gps_proximity: 0.4, gps_dwell: 0.3, landmark_match: 0.2, attestation: 0.1, delivery: 0 };

describe("geo", () => {
  it("encodes a known geohash", () => {
    expect(geohashEncode(57.64911, 10.40744, 11)).toBe("u4pruydqqvj");
  });
  it("measures distance", () => {
    const d = haversineM({ lat: 0, lng: 0 }, { lat: 0, lng: 1 });
    expect(d).toBeGreaterThan(111_000);
    expect(d).toBeLessThan(111_400);
  });
  it("bounding box contains points within the radius", () => {
    const box = boundingBox(pin, 500);
    const east = { lat: pin.lat, lng: pin.lng + (400 / 111_320) / Math.cos((pin.lat * Math.PI) / 180) };
    expect(east.lng).toBeLessThan(box.lngMax);
    expect(box.latMin).toBeLessThan(pin.lat);
  });
  it("knows Eswatini's range", () => {
    expect(inEswatini(-26.5, 31.3)).toBe(true);
    expect(inEswatini(10, 31.3)).toBe(false);
  });
});

describe("confidence", () => {
  it("matches the SQL view example: proximity 1.0 + dwell 0.5 = 0.55", () => {
    const c = computeConfidence(weights, [
      { signal: "gps_proximity", score: 1 },
      { signal: "gps_dwell", score: 0.3 },
      { signal: "gps_dwell", score: 0.5 },
    ]);
    expect(c).toBeCloseTo(0.55, 9);
  });
  it("ignores signals with no weight and empty evidence", () => {
    expect(computeConfidence(weights, [])).toBe(0);
    expect(computeConfidence(weights, [{ signal: "unknown", score: 1 }])).toBe(0);
  });
  it("verified needs independent evidence", () => {
    expect(verificationState(0.7, { independent: false })).toBe("probable");
    expect(verificationState(0.7, { independent: true })).toBe("verified");
    expect(verificationState(0.4, { independent: true })).toBe("probable");
    expect(verificationState(0.39, { independent: true })).toBe("provisional");
  });
  it("tolerates float error at the threshold", () => {
    const c = computeConfidence(weights, [{ signal: "gps_proximity", score: 1 }, { signal: "gps_dwell", score: 1 }]);
    expect(verificationState(c, { independent: true })).toBe("verified");
  });
});

describe("signals", () => {
  it("scores proximity by distance and accuracy", () => {
    expect(scoreProximity({ ...pin, accuracy_m: 5 }, pin)).toBe(1);
    expect(scoreProximity({ lat: pin.lat - 0.0005, lng: pin.lng, accuracy_m: 5 }, pin)).toBeGreaterThan(0); // ~55 m
    expect(scoreProximity({ lat: pin.lat - 0.0005, lng: pin.lng, accuracy_m: 5 }, pin)).toBeLessThan(1);
    expect(scoreProximity({ lat: pin.lat - 0.002, lng: pin.lng, accuracy_m: 5 }, pin)).toBe(0); // ~220 m
    expect(scoreProximity({ ...pin, accuracy_m: 120 }, pin)).toBe(0); // poor fix
    expect(scoreProximity({ ...pin, accuracy_m: 5, mocked: true }, pin)).toBe(0); // mock-location app
  });
  const t0 = Date.parse("2026-12-22T10:00:00Z");
  const at = (s: number) => new Date(t0 + s * 1000).toISOString();
  it("scores dwell by time near the pin", () => {
    const s = (sec: number) => ({ ...pin, accuracy_m: 8, at: at(sec) });
    expect(scoreDwell([s(0), s(150), s(300)], pin)).toBeCloseTo(0.5, 9);
    expect(scoreDwell([s(0), s(300), s(900)], pin)).toBe(1);
    expect(scoreDwell([s(0), s(10)], pin)).toBe(0); // too few samples
  });
  it("rejects dwell when samples wander off", () => {
    const near = (sec: number) => ({ ...pin, accuracy_m: 8, at: at(sec) });
    const far = (sec: number) => ({ lat: pin.lat - 0.01, lng: pin.lng, accuracy_m: 8, at: at(sec) });
    expect(scoreDwell([near(0), far(100), far(200), near(300), near(600)], pin)).toBe(0);
  });
});

describe("schemas", () => {
  it("rejects coordinates outside Eswatini", () => {
    const r = createAddressInput.safeParse({ class: "street", components: { locality: "x" }, lat: 10, lng: 31, accuracy_m: 5 });
    expect(r.success).toBe(false);
  });
  it("applies alias defaults", () => {
    const r = createAddressInput.parse({
      class: "street", components: { locality: "Matsapha" }, lat: -26.5, lng: 31.3, accuracy_m: 5,
      aliases: [{ alias: "near the big tree" }],
    });
    expect(r.aliases[0]).toMatchObject({ alias_type: "landmark", language: "en" });
  });
  it("discriminates events by signal", () => {
    expect(eventInput.safeParse({ signal: "attestation" }).success).toBe(true);
    expect(eventInput.safeParse({ signal: "gps_proximity" }).success).toBe(false);
    expect(eventInput.safeParse({ signal: "delivery" }).success).toBe(false);
  });
});

describe("phone", () => {
  it("normalises Eswatini numbers in the common ways people type them", () => {
    for (const v of ["7612 3456", "76123456", "268 7612 3456", "+268 7612 3456", "00268-7612-3456", "(+268) 76123456"]) {
      expect(normalizePhone(v)).toBe("+26876123456");
    }
  });
  it("accepts other international numbers and rejects junk", () => {
    expect(normalizePhone("+27 82 123 4567")).toBe("+27821234567");
    for (const v of ["", "abc", "1234", "+268 123", "+2687612345678", "0761234567890123456"]) expect(normalizePhone(v)).toBeNull();
  });
  it("requires a six digit code", () => {
    expect(otpVerifyInput.safeParse({ phone: "76123456", code: "123456" }).success).toBe(true);
    expect(otpVerifyInput.safeParse({ phone: "76123456", code: "12345" }).success).toBe(false);
    expect(otpVerifyInput.safeParse({ phone: "76123456", code: "12345a" }).success).toBe(false);
  });
});
