import * as SecureStore from "expo-secure-store";
import * as Crypto from "expo-crypto";

const KEY = "ekhaya.device_id";

/** Anonymous identity until sign-in exists. Kept in the keychain / keystore. */
export async function getDeviceId(): Promise<string> {
  const existing = await SecureStore.getItemAsync(KEY);
  if (existing) return existing;
  const id = Crypto.randomUUID();
  await SecureStore.setItemAsync(KEY, id);
  return id;
}

export const newId = () => Crypto.randomUUID();
