import { useCallback, useState } from "react";
import { FlatList, Pressable, RefreshControl, Text, View } from "react-native";
import { router } from "expo-router";
import { useApp, useStore } from "@/state/app";
import { Banner, Button, Card, Muted, StateBadge, theme } from "@/components/ui";
import { percent } from "@/core/present";

export default function Home() {
  const app = useApp();
  const items = useStore(app.mine, () => app.mine.list());
  const queue = useStore(app.outbox, () => ({
    pending: app.outbox.pending().length,
    failed: app.outbox.failed().length,
    uploading: app.outbox.pending().filter((o) => o.op.op === "create_address").map((o) => (o.op as { body: { id?: string } }).body.id),
  }));
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await app.sync();
      await Promise.all(
        app.mine.list().filter((i) => !queue.uploading.includes(i.id)).map((i) => app.api.getAddress(i.id).then((v) => app.mine.setView(v)).catch(() => undefined)),
      );
    } finally {
      setRefreshing(false);
    }
  }, [app, queue.uploading]);

  return (
    <FlatList
      style={{ backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
      data={items}
      keyExtractor={(i) => i.id}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      ListHeaderComponent={
        <View>
          {app.account.expired ? (
            <Banner tone="error">
              <Text style={{ color: theme.danger, fontWeight: "600", marginBottom: 6 }}>You were signed out. Changes stay on this phone until you sign in.</Text>
              <Button title="Sign in with my phone" kind="danger" onPress={() => router.push("/sign-in")} />
              <Button title="Start a new anonymous account" kind="secondary" onPress={() => void app.session.startFresh().then(() => app.sync())} style={{ marginBottom: 0 }} />
            </Banner>
          ) : app.account.anonymous && items.length > 0 ? (
            <Banner tone="info">
              <Text style={{ color: theme.primary, fontWeight: "600", marginBottom: 6 }}>Protect your addresses. Sign in with your phone so you keep them if you change phones.</Text>
              <Button title="Sign in with my phone" kind="secondary" onPress={() => router.push("/sign-in")} style={{ marginBottom: 0 }} />
            </Banner>
          ) : null}
          {app.profileError && !app.profile ? <Banner tone="error">Address formats could not be loaded. Connect to the internet once to download them.</Banner> : null}
          {app.profile && !app.profile.profile.confirmed ? (
            <Banner tone="info">Address formats are a working draft until the national standard is confirmed.</Banner>
          ) : null}
          {queue.pending > 0 ? (
            <Banner tone="warn">
              <Text style={{ color: theme.warn, fontWeight: "600", marginBottom: 6 }}>
                {queue.pending} change{queue.pending === 1 ? "" : "s"} waiting to upload{app.lastSyncOffline ? " (no connection or server busy)" : ""}
              </Text>
              <Button title="Upload now" kind="secondary" busy={app.syncing} onPress={() => void app.sync()} style={{ marginBottom: 0 }} />
            </Banner>
          ) : null}
          {queue.failed > 0 ? (
            <Banner tone="error">
              <Text style={{ color: theme.danger, fontWeight: "600", marginBottom: 6 }}>{queue.failed} change{queue.failed === 1 ? " was" : "s were"} rejected by the server.</Text>
              <Button title="Review" kind="danger" onPress={() => router.push("/settings")} style={{ marginBottom: 0 }} />
            </Banner>
          ) : null}
          <Button title="Add an address" onPress={() => router.push("/new")} />
          <Button title="Addresses near me" kind="secondary" onPress={() => router.push("/nearby")} />
          <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: "800", marginVertical: 8, color: theme.text }}>My addresses</Text>
        </View>
      }
      ListEmptyComponent={<Muted>Nothing here yet. Stand at an address and tap “Add an address”. It works without internet.</Muted>}
      ListFooterComponent={<Button title="Settings and sync" kind="secondary" onPress={() => router.push("/settings")} style={{ marginTop: 16 }} />}
      renderItem={({ item }) => {
        const waiting = queue.uploading.includes(item.id);
        return (
          <Pressable accessibilityRole="button" onPress={() => router.push(`/address/${item.id}`)}>
            <Card>
              <Text style={{ fontSize: 16, fontWeight: "700", color: theme.text, marginBottom: 6 }}>{item.formatted}</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <StateBadge state={item.view?.verification ?? "provisional"} />
                <Muted>{item.view ? percent(item.view.confidence) : "0%"} confidence</Muted>
                {waiting ? <Muted>· waiting to upload</Muted> : null}
              </View>
            </Card>
          </Pressable>
        );
      }}
    />
  );
}
