/** Labels and colours. Every state has text and a symbol, so colour is never the only signal. */

export const STATES: Record<string, { label: string; symbol: string; color: string; bg: string; hint: string }> = {
  provisional: { label: "Provisional", symbol: "○", color: "#6B5B1E", bg: "#F3EBC9", hint: "Not enough evidence yet." },
  probable: { label: "Probable", symbol: "◐", color: "#3F5E1F", bg: "#E1EDC6", hint: "Good evidence. Another person can confirm it." },
  verified: { label: "Verified", symbol: "●", color: "#14532D", bg: "#CDEBD6", hint: "Confirmed by evidence and another person." },
  disputed: { label: "Disputed", symbol: "✕", color: "#8A1C1C", bg: "#F6D4D4", hint: "Someone has questioned this address." },
  stale: { label: "Stale", symbol: "◌", color: "#3F4A5A", bg: "#DDE2EA", hint: "Evidence is old. Please check again." },
};

export function stateInfo(v: string) {
  return STATES[v] ?? STATES.provisional!;
}

export const percent = (confidence: number) => `${Math.round(confidence * 100)}%`;

export const SIGNALS: Record<string, { title: string; done: string; todo: string }> = {
  gps_proximity: { title: "Being there", done: "A phone was at the address.", todo: "Stand at the address and tap “I’m at this address”." },
  gps_dwell: { title: "Staying there", done: "A phone stayed near the address.", todo: "Stay near the address for 10 minutes." },
  landmark_match: { title: "Landmark", done: "Another person matched a landmark.", todo: "Someone else confirms a landmark." },
  attestation: { title: "Neighbour confirmation", done: "Another person confirmed it exists.", todo: "Someone else confirms the address." },
  delivery: { title: "Courier delivery", done: "A delivery was completed here.", todo: "Coming soon." },
};

export const formatDistance = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);

export function formatDuration(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
