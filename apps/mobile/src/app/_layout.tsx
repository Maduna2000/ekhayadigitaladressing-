import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProvider } from "@/state/app";
import { theme } from "@/components/ui";

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AppProvider>
        <StatusBar style="light" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: theme.primary },
            headerTintColor: "#fff",
            headerTitleStyle: { fontWeight: "700" },
            contentStyle: { backgroundColor: theme.bg },
          }}
        >
          <Stack.Screen name="index" options={{ title: "Ekhaya" }} />
          <Stack.Screen name="new" options={{ title: "Add an address" }} />
          <Stack.Screen name="nearby" options={{ title: "Addresses near me" }} />
          <Stack.Screen name="sign-in" options={{ title: "Sign in" }} />
          <Stack.Screen name="settings" options={{ title: "Settings and sync" }} />
          <Stack.Screen name="address/[id]/index" options={{ title: "Address" }} />
          <Stack.Screen name="address/[id]/dwell" options={{ title: "Stay-here check" }} />
        </Stack>
      </AppProvider>
    </SafeAreaProvider>
  );
}
