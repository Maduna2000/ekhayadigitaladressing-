import type { AddressView } from "@ekhaya/shared";
import { Emitter, readJson, type KV } from "./kv";

/** An address this device created. Kept locally so it shows up before the server has seen it. */
export interface MineItem {
  id: string;
  class: string;
  /** Formatted locally until the server returns its own. */
  formatted: string;
  position: { lat: number; lng: number; accuracy_m: number };
  createdAt: string;
  /** Latest server copy, once synced. */
  view?: AddressView;
}

export class MineStore extends Emitter {
  private items: MineItem[] = [];
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private kv: KV, private storeKey = "mine.v1") {
    super();
  }

  async load() {
    this.items = await readJson<MineItem[]>(this.kv, this.storeKey, []);
    this.emit();
  }

  list(): MineItem[] {
    return this.items;
  }
  get(id: string): MineItem | undefined {
    return this.items.find((i) => i.id === id);
  }

  private mutate(fn: () => void) {
    const run = this.chain.then(async () => {
      fn();
      await this.kv.setItem(this.storeKey, JSON.stringify(this.items));
      this.emit();
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  add(item: MineItem) {
    return this.mutate(() => {
      if (!this.items.some((i) => i.id === item.id)) this.items = [item, ...this.items];
    });
  }

  /** Store the latest server copy. Ignored for addresses this device did not create. */
  setView(view: AddressView) {
    return this.mutate(() => {
      this.items = this.items.map((i) => (i.id === view.id ? { ...i, view, formatted: view.formatted ?? i.formatted } : i));
    });
  }

  remove(id: string) {
    return this.mutate(() => void (this.items = this.items.filter((i) => i.id !== id)));
  }
}
