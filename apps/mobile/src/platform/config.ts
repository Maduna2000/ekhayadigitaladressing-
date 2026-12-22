import Constants from "expo-constants";

/** Set EXPO_PUBLIC_API_URL for builds; app.json "extra.apiUrl" is the local-dev default. */
export const API_URL: string =
  process.env.EXPO_PUBLIC_API_URL ?? (Constants.expoConfig?.extra?.apiUrl as string | undefined) ?? "http://localhost:8787";
