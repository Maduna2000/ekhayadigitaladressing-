import Constants from "expo-constants";

/**
 * The Encore gateway, path-routed: http://<host>:4000/api. Set EXPO_PUBLIC_API_URL for builds and for a phone
 * (use your computer's LAN address; the Android emulator reaches the host at 10.0.2.2). app.json "extra.apiUrl" is the default.
 */
export const API_URL: string =
  process.env.EXPO_PUBLIC_API_URL ?? (Constants.expoConfig?.extra?.apiUrl as string | undefined) ?? "http://localhost:4000/api";
