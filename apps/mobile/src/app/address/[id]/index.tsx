import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { haversineM, type AddressView } from "@ekhaya/shared";
import { useApp, useStore } from "@/state/app";
import { HttpError } from "@/core/api";
import { Screen } from "@/components/Screen";
import { Banner, Button, Card, ConfidenceMeter, Field, Heading, Muted, ProgressBar, StateBadge, confirm, notify, theme } from "@/components/ui";
import { SIGNALS, formatDistance, percent, stateInfo } from "@/core/present";
import { usableFix } from "@/core/form";
import { ensureLocationPermission, getBestFix } from "@/platform/location";
import { newId } from "@/platform/device";

export default function AddressScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const app = useApp();
  const item = useStore(app.mine, () => app.mine.get(id));
  const waiting = useStore(app.outbox, () =>
    app.outbox.pending().some((o) => o.op.op === "create_address" && (o.op.body as { id?: string }).id === id),
  );
  const rejected = useStore(app.outbox, () =>
    app.outbox.failed().find((o) => o.op.op === "create_address" && (o.op.body as { id?: string }).id === id),
  );
  const [remote, setRemote] = useState<AddressView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [landmark, setLandmark] = useState("");

  const view = remote ?? item?.view ?? null;
  const isMine = !!item || !!view?.is_mine;

  const load = useCallback(async () => {
    try {
      const v = await app.api.getAddress(id);
      setRemote(v);
      setLoadError(null);
      if (app.mine.get(id)) await app.mine.setView(v);
    } catch (e) {
      if (e instanceof HttpError && e.status === 404 && app.mine.get(id)) return; // not uploaded yet
      setLoadError(e instanceof HttpError ? e.message : "No connection. Showing what is saved on this phone.");
    }
  }, [app, id]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Queue evidence, try to upload straight away, and report what the server said. */
  async function submit(body: Record<string, unknown>, okMessage: string) {
    const queued = await app.outbox.enqueue({
      op: "add_event",
      address_id: id,
      body: { ...body, client_event_id: newId() } as never,
    });
    const res = await app.sync();
    await load();
    const applied = res.applied.find((a) => a.item.key === queued.key);
    if (!applied) {
      const failed = app.outbox.failed().find((f) => f.key === queued.key);
      notify(failed ? "Not accepted" : "Saved on this phone", failed?.error?.message ?? "It will upload when you are back online.");
      return;
    }
    const b = applied.body as { matched?: boolean; event?: { score: number } | null };
    if (b.matched === false) notify("No match", "That landmark was not found for this address.");
    else if (b.event && b.event.score === 0) notify("Recorded, but it did not count", "Your location was too far from the address or not accurate enough.");
    else notify(okMessage);
  }

  async function imHere() {
    const pin = view?.position ?? item?.position;
    const perm = await ensureLocationPermission();
    if (perm !== "granted") return notify("Location is off", "Turn on location for Ekhaya in your phone settings.");
    setBusy("here");
    try {
      const fix = await getBestFix({ targetAccuracyM: 15, timeoutMs: 25_000 });
      if (!fix) return notify("No location yet", "Move to an open area and try again.");
      if (fix.mocked) return notify("Mock location detected", "Turn off the mock-location app and try again.");
      if (!usableFix(fix.accuracy_m)) return notify("Location is too weak", `Accuracy is ±${Math.round(fix.accuracy_m)} m. Move to an open area and try again.`);
      if (pin) {
        const d = haversineM(fix, pin);
        if (d > 60 && !(await confirm("You seem far away", `You are about ${formatDistance(d)} from this address. It will not count unless you are there.`, "Send anyway"))) return;
      }
      await submit({ signal: "gps_proximity", fix }, "Thank you. Your visit was recorded.");
    } finally {
      setBusy(null);
    }
  }

  async function attest() {
    if (!(await confirm("Confirm this address", "Do you know this address exists here? Only confirm if you have seen it yourself.", "Yes, it exists"))) return;
    setBusy("attest");
    try {
      await submit({ signal: "attestation" }, "Thank you. Your confirmation was recorded.");
    } finally {
      setBusy(null);
    }
  }

  async function matchLandmark() {
    const t = landmark.trim();
    if (!t) return;
    setBusy("landmark");
    try {
      await submit({ signal: "landmark_match", landmark: t }, "That landmark matches. Thank you.");
      setLandmark("");
    } finally {
      setBusy(null);
    }
  }

  async function addAlias() {
    const t = landmark.trim();
    if (!t) return;
    setBusy("alias");
    try {
      await app.outbox.enqueue({ op: "add_alias", address_id: id, body: { alias: t, alias_type: "landmark", language: "en" } });
      setLandmark("");
      await app.sync();
      await load();
    } finally {
      setBusy(null);
    }
  }

  const formatted = view?.formatted ?? item?.formatted ?? "Address";
  const state = view?.verification ?? "provisional";
  const confidence = view?.confidence ?? 0;
  const needsOther = !!view && confidence >= 0.7 && state !== "verified";

  return (
    <Screen>
      {rejected ? (
        <Banner tone="error">
          <Text style={{ color: theme.danger, fontWeight: "600" }}>The server did not accept this address: {rejected.error?.message}</Text>
          <Button title="Review in settings" kind="danger" onPress={() => router.push("/settings")} style={{ marginTop: 8, marginBottom: 0 }} />
        </Banner>
      ) : waiting ? (
        <Banner tone="warn">Waiting to upload. You can already add evidence; it will be sent in order.</Banner>
      ) : null}
      {loadError && !view ? <Banner tone="error">{loadError}</Banner> : null}

      <Card>
        <Text style={{ fontSize: 20, fontWeight: "800", color: theme.text, marginBottom: 8 }}>{formatted}</Text>
        <StateBadge state={state} large />
        <Muted style={{ marginTop: 8, marginBottom: 16 }}>{needsOther ? "Strong evidence. It needs confirmation from another person to be verified." : stateInfo(state).hint}</Muted>
        <ConfidenceMeter value={confidence} />
        {view?.official_id ? <Muted style={{ marginTop: 14 }}>Official ID: {view.official_id}</Muted> : null}
      </Card>

      <Heading>Evidence</Heading>
      {view ? (
        view.evidence.map((e) => {
          const info = SIGNALS[e.signal] ?? { title: e.signal, done: "", todo: "" };
          const off = e.weight === 0;
          return (
            <Card key={e.signal} style={off ? { opacity: 0.6 } : undefined}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Text style={{ fontWeight: "700", color: theme.text }}>{info.title}</Text>
                <Muted>{off ? "Coming soon" : `up to ${percent(e.weight)}`}</Muted>
              </View>
              {!off ? <View style={{ marginVertical: 8 }}><ProgressBar value={e.best_score} label={`${info.title}: ${percent(e.best_score)}`} /></View> : null}
              <Muted>{off ? info.todo : e.best_score > 0 ? `${info.done}${e.contributors > 1 ? ` (${e.contributors} people)` : ""}` : info.todo}</Muted>
            </Card>
          );
        })
      ) : (
        <Muted style={{ marginBottom: 12 }}>Evidence appears here once this address has uploaded.</Muted>
      )}

      {view?.aliases.length ? (
        <>
          <Heading>Landmarks</Heading>
          <Card>{view.aliases.map((a) => <Text key={a.id} style={{ color: theme.text, marginBottom: 4 }}>• {a.alias}</Text>)}</Card>
        </>
      ) : null}

      <Heading>Help verify this address</Heading>
      <Button title="I’m at this address" busy={busy === "here"} onPress={imHere} />
      <Button title="Stay-here check (10 minutes)" kind="secondary" onPress={() => router.push(`/address/${id}/dwell`)} />
      {!isMine ? (
        <>
          <Button title="I know this address exists" kind="secondary" busy={busy === "attest"} onPress={attest} />
          <Field label="Confirm a landmark" placeholder="e.g. next to the red gate" value={landmark} onChangeText={setLandmark} />
          <Button title="Check landmark" kind="secondary" busy={busy === "landmark"} disabled={!landmark.trim()} onPress={matchLandmark} />
        </>
      ) : (
        <>
          <Field label="Add a landmark" placeholder="e.g. opposite the school" value={landmark} onChangeText={setLandmark} />
          <Button title="Add landmark" kind="secondary" busy={busy === "alias"} disabled={!landmark.trim()} onPress={addAlias} />
          <Muted>You cannot confirm your own address. Ask a neighbour to open it and confirm.</Muted>
        </>
      )}
    </Screen>
  );
}
