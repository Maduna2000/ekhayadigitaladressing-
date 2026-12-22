/** Verification confidence. Mirrors the v_address_confidence view in db/migrations/0001. */

export type Weights = Record<string, number>;
export interface Evidence {
  signal: string;
  score: number;
}

export type VerificationState = "provisional" | "probable" | "verified";

/** Thresholds are a first guess; tune them from field data in M5. */
export const THRESHOLDS = { probable: 0.4, verified: 0.7 } as const;

const EPS = 1e-9;

/** sum(weight x best score per signal) / total weight. Signals without a weight row are ignored. */
export function computeConfidence(weights: Weights, events: Evidence[]): number {
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  if (total <= 0) return 0;
  const best = new Map<string, number>();
  for (const e of events) best.set(e.signal, Math.max(best.get(e.signal) ?? 0, e.score));
  let sum = 0;
  for (const [signal, weight] of Object.entries(weights)) sum += weight * (best.get(signal) ?? 0);
  return Math.min(1, sum / total);
}

/**
 * Map confidence to a state. "verified" also needs evidence from someone other than
 * the creator, so one person with a spoofed GPS cannot verify their own address.
 */
export function verificationState(confidence: number, opts: { independent: boolean }): VerificationState {
  if (confidence >= THRESHOLDS.verified - EPS && opts.independent) return "verified";
  if (confidence >= THRESHOLDS.probable - EPS) return "probable";
  return "provisional";
}
