import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import type { NearbyItem } from "@ekhaya/shared";
import { useApp } from "@/state/app";
import { Screen } from "@/components/Screen";
import { Banner, Button, Card, Muted, StateBadge, theme } from "@/components/ui";
import { formatDistance, percent } from "@/core/present";
import { ensureLocationPermission, getBestFix } from "@/platform/location";

export default function Nearby() {
  const app = useApp();
  const [items, setItems] = useState<NearbyItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const search = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const perm = await ensureLocationPermission();
      if (perm !== "granted") return setError("Turn on location for Ekhaya in your phone settings.");
      const fix = await getBestFix({ targetAccuracyM: 30, timeoutMs: 15_000 });
      if (!fix) return setError("No location yet. Move to an open area and try again.");
      setItems(await app.api.nearby(fix.lat, fix.lng, 300));
    } catch (e) {
      setError(e instanceof Error ? `Could not search: ${e.message}` : "Could not search");
    } finally {
      setLoading(false);
    }
  }, [app]);

  useEffect(() => {
    void search();
  }, [search]);

  return (
    <Screen>
      <Muted style={{ marginBottom: 12 }}>Addresses within 300 m. Open one to confirm it if you know it is real. This needs an internet connection.</Muted>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <Button title="Search again" kind="secondary" busy={loading} onPress={search} />
      {items?.length === 0 ? <Muted>No addresses found nearby yet.</Muted> : null}
      {items?.map((n) => (
        <Pressable key={n.id} accessibilityRole="button" onPress={() => router.push(`/address/${n.id}`)}>
          <Card>
            <Text style={{ fontWeight: "700", color: theme.text, marginBottom: 6 }}>{n.formatted}</Text>
            <View style={{ flexDirection: "row", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <StateBadge state={n.verification} />
              <Muted>{percent(n.confidence)} · {formatDistance(n.distance_m)} away</Muted>
            </View>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}
