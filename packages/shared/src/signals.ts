import { haversineM, type LatLng } from "./geo";

/**
 * Scoring of raw GPS evidence. The server runs this on what the device reports, so a client
 * cannot simply claim a score. Constants are starting values to tune in the field test.
 */
export const MAX_FIX_ACCURACY_M = 50; // fixes worse than this are ignored
export const PROXIMITY_FULL_M = 15; // within this distance: full score
export const PROXIMITY_ZERO_M = 100; // beyond this distance: no score
export const DWELL_RADIUS_M = 30;
export const DWELL_FULL_SECONDS = 600; // 10 minutes near the pin: full score
export const DWELL_MIN_SAMPLES = 3;
export const DWELL_MIN_VALID_RATIO = 0.8;

export interface Fix extends LatLng {
  accuracy_m: number;
  /** Set by the OS when the position comes from a mock-location app. Scores zero. */
  mocked?: boolean;
}
export interface TimedFix extends Fix {
  at: string | number;
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

export function scoreProximity(fix: Fix, pin: LatLng): number {
  if (fix.mocked || fix.accuracy_m > MAX_FIX_ACCURACY_M) return 0;
  const d = haversineM(fix, pin);
  if (d <= PROXIMITY_FULL_M) return 1;
  if (d >= PROXIMITY_ZERO_M) return 0;
  return clamp01(1 - (d - PROXIMITY_FULL_M) / (PROXIMITY_ZERO_M - PROXIMITY_FULL_M));
}

export function scoreDwell(samples: TimedFix[], pin: LatLng): number {
  if (samples.length < DWELL_MIN_SAMPLES) return 0;
  const sorted = [...samples].sort((a, b) => +new Date(a.at) - +new Date(b.at));
  const valid = sorted.filter((s) => !s.mocked && s.accuracy_m <= MAX_FIX_ACCURACY_M && haversineM(s, pin) <= DWELL_RADIUS_M);
  if (valid.length < DWELL_MIN_SAMPLES) return 0;
  if (valid.length / sorted.length < DWELL_MIN_VALID_RATIO) return 0;
  const first = valid[0]!;
  const last = valid[valid.length - 1]!;
  const seconds = (+new Date(last.at) - +new Date(first.at)) / 1000;
  return clamp01(seconds / DWELL_FULL_SECONDS);
}
