import { Text } from "react-native";
import { useApp, useStore } from "@/state/app";
import { Screen } from "@/components/Screen";
import { Banner, Button, Card, Heading, Muted, theme } from "@/components/ui";
import { API_URL } from "@/platform/config";

function describe(op: { op: string; body?: unknown }) {
  switch (op.op) {
    case "create_address": return "New address";
    case "add_event": return `Evidence: ${(op.body as { signal?: string })?.signal ?? ""}`;
    case "add_alias": return "Landmark";
    default: return op.op;
  }
}

export default function Settings() {
  const app = useApp();
  const items = useStore(app.outbox, () => app.outbox.list());
  const pending = items.filter((i) => i.status === "pending");
  const failed = items.filter((i) => i.status === "failed");

  return (
    <Screen>
      <Heading>Upload queue</Heading>
      {app.lastSyncOffline ? <Banner tone="warn">The server could not be reached. Changes stay on this phone until it can.</Banner> : null}
      <Muted style={{ marginBottom: 8 }}>{pending.length} waiting · {failed.length} rejected</Muted>
      <Button title="Upload now" busy={app.syncing} disabled={!pending.length} onPress={() => void app.sync()} />

      {failed.map((f) => (
        <Card key={f.key}>
          <Text style={{ fontWeight: "700", color: theme.danger }}>{describe(f.op)} was rejected</Text>
          <Muted style={{ marginVertical: 6 }}>{f.error?.message}</Muted>
          <Button title="Try again" kind="secondary" onPress={() => void app.outbox.retry(f.key).then(() => app.sync())} />
          <Button title="Remove" kind="danger" onPress={() => void app.outbox.dismiss(f.key)} style={{ marginBottom: 0 }} />
        </Card>
      ))}
      {pending.map((p) => (
        <Card key={p.key}>
          <Text style={{ color: theme.text }}>{describe(p.op)}</Text>
          <Muted>Queued {new Date(p.queuedAt).toLocaleString()}{p.attempts ? ` · ${p.attempts} attempt${p.attempts === 1 ? "" : "s"}` : ""}</Muted>
        </Card>
      ))}

      <Heading>About this app</Heading>
      <Card>
        <Muted>Address formats: {app.profile ? `${app.profile.profile.name} (${app.profile.profile.version}${app.profile.profile.confirmed ? "" : ", draft"})` : "not downloaded"}</Muted>
        <Muted>Server: {API_URL}</Muted>
        <Muted>This phone’s anonymous ID: {app.deviceId}</Muted>
      </Card>
    </Screen>
  );
}
