import type { CreateAddressInput, ProfileClass } from "@ekhaya/shared";
import { MAX_FIX_ACCURACY_M } from "@ekhaya/shared";

export function cleanValues(values: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) {
    const t = v.trim().replace(/\s+/g, " ");
    if (t) out[k] = t;
  }
  return out;
}

export function missingRequired(cls: ProfileClass, values: Record<string, string>): string[] {
  const v = cleanValues(values);
  return cls.components.filter((c) => c.required && !v[c.code]).map((c) => c.code);
}

/** Same ordering rule as the server: most specific component first. The server's version is authoritative. */
export function previewFormatted(cls: ProfileClass, values: Record<string, string>): string {
  const v = cleanValues(values);
  return [...cls.components]
    .sort((a, b) => b.position - a.position)
    .map((c) => v[c.code])
    .filter(Boolean)
    .join(", ");
}

export type FixQuality = "good" | "fair" | "poor";
export function fixQuality(accuracyM: number): FixQuality {
  if (accuracyM <= 15) return "good";
  if (accuracyM <= 30) return "fair";
  return "poor";
}
/** The server ignores fixes worse than this, so the app should not pretend they count. */
export const usableFix = (accuracyM: number) => accuracyM <= MAX_FIX_ACCURACY_M;

export interface BuildInput {
  id: string;
  cls: ProfileClass;
  values: Record<string, string>;
  fix: { lat: number; lng: number; accuracy_m: number };
  landmarks: string[];
}

export function buildCreateInput(b: BuildInput): CreateAddressInput {
  const missing = missingRequired(b.cls, b.values);
  if (missing.length) throw new Error(`Missing: ${missing.join(", ")}`);
  if (!usableFix(b.fix.accuracy_m)) throw new Error("Location is not accurate enough");
  const seen = new Set<string>();
  const aliases = b.landmarks
    .map((l) => l.trim())
    .filter((l) => l && !seen.has(l.toLowerCase()) && seen.add(l.toLowerCase()))
    .slice(0, 10)
    .map((alias) => ({ alias, alias_type: "landmark" as const, language: "en" as const }));
  return {
    id: b.id,
    class: b.cls.code,
    components: cleanValues(b.values),
    lat: b.fix.lat,
    lng: b.fix.lng,
    accuracy_m: Math.max(1, Math.round(b.fix.accuracy_m * 10) / 10),
    aliases,
  };
}
