import { useEffect, useRef, useState } from "react";
import { Text } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useKeepAwake } from "expo-keep-awake";
import type { LatLng } from "@ekhaya/shared";
import { useApp } from "@/state/app";
import { DwellSession } from "@/core/dwell";
import { formatDuration, percent } from "@/core/present";
import { Screen } from "@/components/Screen";
import { Banner, Button, Card, Heading, Muted, ProgressBar, notify, theme } from "@/components/ui";
import { ensureLocationPermission, watchFixes } from "@/platform/location";
import { newId } from "@/platform/device";

export default function Dwell() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const app = useApp();
  const [pin, setPin] = useState<LatLng | null>(app.mine.get(id)?.position ?? null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, tick] = useState(0);
  const session = useRef<DwellSession | null>(null);
  const stop = useRef<(() => void) | null>(null);

  useKeepAwake(); // the check only works while the screen stays on

  useEffect(() => {
    if (pin) return;
    app.api.getAddress(id).then((v) => setPin(v.position)).catch(() => setError("This address needs a connection to open the first time."));
  }, [app, id, pin]);

  useEffect(() => () => stop.current?.(), []);

  async function start() {
    if (!pin) return;
    const perm = await ensureLocationPermission();
    if (perm !== "granted") return notify("Location is off", "Turn on location for Ekhaya in your phone settings.");
    session.current = new DwellSession(pin);
    try {
      stop.current = await watchFixes(
        (fix) => {
          session.current?.add(fix);
          tick((n) => n + 1);
        },
        (m) => setError(m),
      );
      setRunning(true);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start location");
    }
  }

  async function finish() {
    stop.current?.();
    stop.current = null;
    setRunning(false);
    const s = session.current;
    if (!s || !s.progress().canSubmit) return notify("Not enough yet", "Stay near the address a little longer and try again.");
    await app.outbox.enqueue({
      op: "add_event",
      address_id: id,
      body: { signal: "gps_dwell", client_event_id: newId(), samples: s.toSamples() },
    });
    void app.sync();
    notify("Recorded", "Your stay was saved and will upload when you have a connection.");
    router.back();
  }

  const p = session.current?.progress();
  const done = !!p && p.score >= 1;

  return (
    <Screen>
      <Card>
        <Heading>Stay near the address for 10 minutes</Heading>
        <Muted>Keep this screen open and stay within about 30 metres of the address. The score grows the longer you stay.</Muted>
      </Card>
      {error ? <Banner tone="error">{error}</Banner> : null}
      {p ? (
        <Card>
          <Text style={{ fontSize: 40, fontWeight: "800", color: theme.text }}>{formatDuration(p.seconds)}</Text>
          <Muted>of {formatDuration(p.targetSeconds)} · {p.total} location readings</Muted>
          <Text style={{ marginVertical: 8 }}><ProgressBar value={p.score} label={`Progress ${percent(p.score)}`} /></Text>
          <Text style={{ color: p.nearPin ? theme.primary : theme.danger, fontWeight: "700" }}>
            {p.nearPin ? "✓ You are near the address" : "✕ Move back to the address"}
          </Text>
        </Card>
      ) : null}
      {!running ? <Button title={p ? "Start again" : "Start"} disabled={!pin} onPress={start} /> : null}
      {running ? <Button title={done ? "Finish and send" : "Finish early and send"} disabled={!p?.canSubmit} onPress={finish} /> : null}
      <Button title="Cancel" kind="secondary" onPress={() => router.back()} />
    </Screen>
  );
}
