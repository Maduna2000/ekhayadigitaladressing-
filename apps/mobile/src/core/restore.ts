import type { AddressView } from "@ekhaya/shared";
import type { MineStore } from "./mine";

/** After signing in on a new phone: bring this account's addresses (from any device) into the local list. */
export async function restoreMine(api: { mine(): Promise<AddressView[]> }, mine: MineStore): Promise<number> {
  const views = await api.mine();
  let added = 0;
  for (const v of views) {
    if (!mine.get(v.id)) {
      await mine.add({
        id: v.id,
        class: v.class,
        formatted: v.formatted ?? "Address",
        position: { lat: v.position.lat, lng: v.position.lng, accuracy_m: v.position.accuracy_m ?? 0 },
        createdAt: v.created_at,
      });
      added++;
    }
    await mine.setView(v);
  }
  return added;
}
