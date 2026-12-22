import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState } from "react-native";
import type { ProfileResponse } from "@ekhaya/shared";
import { createApi, type Api } from "@/core/api";
import { Outbox, type FlushResult } from "@/core/outbox";
import { MineStore } from "@/core/mine";
import { readJson } from "@/core/kv";
import { getDeviceId, newId } from "@/platform/device";
import { kv } from "@/platform/storage";
import { API_URL } from "@/platform/config";

interface AppValue {
  deviceId: string;
  api: Api;
  outbox: Outbox;
  mine: MineStore;
  profile: ProfileResponse | null;
  profileError: string | null;
  /** Push queued writes to the server; safe to call any time. */
  sync: () => Promise<FlushResult>;
  syncing: boolean;
  lastSyncOffline: boolean;
}

const Ctx = createContext<AppValue | null>(null);
const PROFILE_KEY = "profile.v1";

export function AppProvider({ children }: { children: ReactNode }) {
  const [boot, setBoot] = useState<{ deviceId: string; outbox: Outbox; mine: MineStore } | null>(null);
  const [profile, setProfile] = useState<ProfileResponse | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncOffline, setLastSyncOffline] = useState(false);

  useEffect(() => {
    (async () => {
      const deviceId = await getDeviceId();
      const outbox = new Outbox(kv, newId);
      const mine = new MineStore(kv);
      await Promise.all([outbox.load(), mine.load()]);
      setProfile(await readJson<ProfileResponse | null>(kv, PROFILE_KEY, null));
      setBoot({ deviceId, outbox, mine });
    })();
  }, []);

  const api = useMemo(() => (boot ? createApi({ baseUrl: API_URL, deviceId: boot.deviceId }) : null), [boot]);

  const sync = useCallback(async (): Promise<FlushResult> => {
    if (!boot || !api) return { sent: 0, failed: 0, offline: false, applied: [] };
    setSyncing(true);
    try {
      const res = await boot.outbox.flush(api);
      setLastSyncOffline(res.offline);
      // Keep the local copy of my addresses in step with what the server returned.
      for (const a of res.applied) {
        const body = a.body;
        if (a.item.op.op === "create_address" && body?.id) await boot.mine.setView(body);
        else if (body?.address?.id) await boot.mine.setView(body.address);
        else if (body?.id && body?.components) await boot.mine.setView(body);
      }
      return res;
    } finally {
      setSyncing(false);
    }
  }, [boot, api]);

  // Fetch the address profile (classes and components). The cached copy keeps forms working offline.
  useEffect(() => {
    if (!api) return;
    api
      .getProfile()
      .then(async (p) => {
        setProfile(p);
        setProfileError(null);
        await kv.setItem(PROFILE_KEY, JSON.stringify(p));
      })
      .catch((e) => setProfileError(e instanceof Error ? e.message : "Could not load address formats"));
  }, [api]);

  // Sync on start, whenever the app comes back to the foreground, and every 30 s while open.
  const syncRef = useRef(sync);
  syncRef.current = sync;
  useEffect(() => {
    if (!boot) return;
    void syncRef.current();
    const sub = AppState.addEventListener("change", (s) => s === "active" && void syncRef.current());
    const t = setInterval(() => {
      if (boot.outbox.pending().length) void syncRef.current();
    }, 30_000);
    return () => {
      sub.remove();
      clearInterval(t);
    };
  }, [boot]);

  if (!boot || !api) return null;
  return (
    <Ctx.Provider value={{ deviceId: boot.deviceId, api, outbox: boot.outbox, mine: boot.mine, profile, profileError, sync, syncing, lastSyncOffline }}>
      {children}
    </Ctx.Provider>
  );
}

export function useApp(): AppValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp must be used inside AppProvider");
  return v;
}

/** Re-render when a store changes. */
export function useStore<T extends { subscribe: (fn: () => void) => () => void }, R>(store: T, read: () => R): R {
  const cache = useRef<{ v: R; s: string } | null>(null);
  const get = () => {
    const v = read();
    const s = JSON.stringify(v);
    if (!cache.current || cache.current.s !== s) cache.current = { v, s };
    return cache.current.v;
  };
  return useSyncExternalStore(store.subscribe, get, get);
}
