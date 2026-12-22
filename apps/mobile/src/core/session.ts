import type { SessionResponse } from "@ekhaya/shared";
import { Emitter, readJson, type KV } from "./kv";

/** Where the secret token lives. On a phone this is the keychain / keystore. */
export interface TokenStore {
  get(): Promise<string | null>;
  set(token: string): Promise<void>;
  clear(): Promise<void>;
}

interface Saved {
  anonymous: boolean;
  phoneLast4: string | null;
  /** The server ended the session; do not quietly start a new identity. */
  expired: boolean;
}

export interface SessionSnapshot {
  hasToken: boolean;
  expired: boolean;
  anonymous: boolean;
  phoneLast4: string | null;
}

/**
 * The signed-in user on this phone. Every install starts anonymous so it works at once;
 * phone sign-in later protects the addresses and carries them to a new phone.
 */
export class Session extends Emitter {
  private _token: string | null = null;
  private saved: Saved = { anonymous: true, phoneLast4: null, expired: false };

  constructor(private tokens: TokenStore, private kv: KV, private key = "session.v1") {
    super();
  }

  async load() {
    this._token = await this.tokens.get();
    this.saved = await readJson<Saved>(this.kv, this.key, this.saved);
    this.emit();
  }

  get token() {
    return this._token;
  }

  snapshot(): SessionSnapshot {
    return { hasToken: !!this._token, expired: this.saved.expired, anonymous: this.saved.anonymous, phoneLast4: this.saved.phoneLast4 };
  }

  private async persist() {
    await this.kv.setItem(this.key, JSON.stringify(this.saved));
    this.emit();
  }

  async adopt(res: SessionResponse) {
    await this.tokens.set(res.token);
    this._token = res.token;
    this.saved = { anonymous: res.user.anonymous, phoneLast4: res.user.phone_last4, expired: false };
    await this.persist();
  }

  /** The server no longer accepts our token, or the user signed out. */
  async end() {
    await this.tokens.clear();
    this._token = null;
    this.saved = { ...this.saved, expired: true };
    await this.persist();
  }

  /** Give up on the old identity and allow a brand-new anonymous one. */
  async startFresh() {
    this.saved = { anonymous: true, phoneLast4: null, expired: false };
    await this.persist();
  }

  /** Make sure there is a session, creating an anonymous one on first use. Returns false when not possible right now. */
  async ensure(api: { anonymous(): Promise<SessionResponse> }): Promise<boolean> {
    if (this._token) return true;
    if (this.saved.expired) return false;
    try {
      await this.adopt(await api.anonymous());
      return true;
    } catch {
      return false; // offline, or rate limited: try again later
    }
  }
}
