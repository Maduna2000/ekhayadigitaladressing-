import { DWELL_FULL_SECONDS, DWELL_MIN_SAMPLES, haversineM, scoreDwell, type Fix, type LatLng, type TimedFix } from "@ekhaya/shared";

const MAX_SAMPLES = 200; // the API accepts at most 200

/** Collects fixes during a "stay here" check and shows live progress using the same scoring as the server. */
export class DwellSession {
  private samples: TimedFix[] = [];

  constructor(private pin: LatLng) {}

  add(fix: TimedFix) {
    this.samples.push(fix);
  }

  progress() {
    const score = scoreDwell(this.samples, this.pin);
    const last = this.samples[this.samples.length - 1];
    const nearPin = !!last && !last.mocked && haversineM(last, this.pin) <= 30;
    const times = this.samples.map((s) => +new Date(s.at));
    const seconds = times.length ? Math.round((Math.max(...times) - Math.min(...times)) / 1000) : 0;
    return {
      score,
      seconds,
      total: this.samples.length,
      nearPin,
      targetSeconds: DWELL_FULL_SECONDS,
      /** At least some credit and enough samples to send. */
      canSubmit: score > 0 && this.samples.length >= DWELL_MIN_SAMPLES,
    };
  }

  /** Samples ready to send, thinned to the API limit while keeping the first and last. */
  toSamples(): (Fix & { at: string })[] {
    const n = this.samples.length;
    const picked =
      n <= MAX_SAMPLES
        ? this.samples
        : Array.from({ length: MAX_SAMPLES }, (_, i) => this.samples[Math.round((i * (n - 1)) / (MAX_SAMPLES - 1))]!);
    return picked.map((s) => ({ lat: s.lat, lng: s.lng, accuracy_m: s.accuracy_m, mocked: s.mocked, at: new Date(s.at).toISOString() }));
  }
}
