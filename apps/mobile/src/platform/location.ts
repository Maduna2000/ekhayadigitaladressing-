import * as Location from "expo-location";
import type { Fix, TimedFix } from "@ekhaya/shared";
import { FixCollector } from "@/core/fixes";

export type Permission = "granted" | "denied" | "blocked";

export async function ensureLocationPermission(): Promise<Permission> {
  const cur = await Location.getForegroundPermissionsAsync();
  if (cur.granted) return "granted";
  if (!cur.canAskAgain) return "blocked";
  const res = await Location.requestForegroundPermissionsAsync();
  return res.granted ? "granted" : res.canAskAgain ? "denied" : "blocked";
}

function toFix(loc: Location.LocationObject): Fix {
  return {
    lat: loc.coords.latitude,
    lng: loc.coords.longitude,
    accuracy_m: loc.coords.accuracy ?? 9999,
    mocked: loc.mocked === true ? true : undefined,
  };
}

/**
 * Let the GPS settle: resolves with the best fix once it is accurate enough, or the best seen when time runs out.
 * `onUpdate` receives every improvement so the screen can show accuracy improving.
 */
export async function getBestFix(opts: { targetAccuracyM?: number; timeoutMs?: number; onUpdate?: (best: Fix) => void } = {}): Promise<Fix | null> {
  const target = opts.targetAccuracyM ?? 15;
  const collector = new FixCollector();
  const sub: { current: Location.LocationSubscription | null } = { current: null };
  try {
    return await new Promise<Fix | null>(async (resolve) => {
      const timer = setTimeout(() => resolve(collector.best()), opts.timeoutMs ?? 25_000);
      const finish = (v: Fix | null) => {
        clearTimeout(timer);
        resolve(v);
      };
      sub.current = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0 },
        (loc) => {
          const before = collector.best()?.accuracy_m;
          const best = collector.add(toFix(loc));
          if (best.accuracy_m !== before) opts.onUpdate?.(best);
          if (collector.reached(target)) finish(collector.best());
        },
        () => finish(collector.best()),
      );
    });
  } finally {
    sub.current?.remove();
  }
}

/** Continuous fixes for a stay-here check. Returns a function that stops listening. */
export async function watchFixes(onFix: (fix: TimedFix) => void, onError?: (msg: string) => void): Promise<() => void> {
  const sub = await Location.watchPositionAsync(
    { accuracy: Location.Accuracy.High, timeInterval: 5000, distanceInterval: 0 },
    (loc) => onFix({ ...toFix(loc), at: new Date(loc.timestamp).toISOString() }),
    (msg) => onError?.(msg),
  );
  return () => sub.remove();
}
