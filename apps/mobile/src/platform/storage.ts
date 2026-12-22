import Storage from "expo-sqlite/kv-store";
import type { KV } from "@/core/kv";

/** Offline queue and local cache live in SQLite through expo-sqlite's key-value store. */
export const kv: KV = {
  getItem: (k) => Storage.getItem(k),
  setItem: (k, v) => Storage.setItem(k, v),
  removeItem: (k) => Storage.removeItem(k),
};
