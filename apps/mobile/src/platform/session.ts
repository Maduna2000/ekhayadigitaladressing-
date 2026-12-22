import * as SecureStore from "expo-secure-store";
import type { TokenStore } from "@/core/session";

const KEY = "ekhaya.session_token";

/** The session token is a credential, so it goes in the keychain / keystore, not the general store. */
export const tokenStore: TokenStore = {
  get: () => SecureStore.getItemAsync(KEY),
  set: (t) => SecureStore.setItemAsync(KEY, t),
  clear: () => SecureStore.deleteItemAsync(KEY),
};
