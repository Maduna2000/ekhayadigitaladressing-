import { useMemo, useState } from "react";
import { Text, View } from "react-native";
import { router } from "expo-router";
import type { Fix } from "@ekhaya/shared";
import { useApp } from "@/state/app";
import { Screen } from "@/components/Screen";
import { Banner, Button, Card, Chip, Field, Heading, Muted, confirm, notify, theme } from "@/components/ui";
import { buildCreateInput, fixQuality, missingRequired, previewFormatted, usableFix } from "@/core/form";
import { ensureLocationPermission, getBestFix } from "@/platform/location";
import { newId } from "@/platform/device";

const QUALITY_TEXT = { good: "Good", fair: "Fair", poor: "Weak" } as const;

export default function NewAddress() {
  const app = useApp();
  const classes = app.profile?.classes ?? [];
  const [classCode, setClassCode] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [landmarks, setLandmarks] = useState<string[]>([]);
  const [landmarkText, setLandmarkText] = useState("");
  const [fix, setFix] = useState<Fix | null>(null);
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);

  const cls = classes.find((c) => c.code === classCode) ?? null;
  const units = app.profile?.admin_units ?? [];
  const missing = cls ? missingRequired(cls, values) : [];
  const preview = cls ? previewFormatted(cls, values) : "";

  const unitChips = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const u of units) (out[u.component] ??= []).push(u.name);
    return out;
  }, [units]);

  async function locate() {
    const perm = await ensureLocationPermission();
    if (perm !== "granted") {
      notify("Location is off", perm === "blocked" ? "Turn on location for Ekhaya in your phone settings." : "Ekhaya needs your location to record where the address is.");
      return;
    }
    setLocating(true);
    try {
      const best = await getBestFix({ targetAccuracyM: 15, timeoutMs: 25_000, onUpdate: setFix });
      if (!best) notify("No location yet", "Move to an open area and try again.");
      else setFix(best);
    } finally {
      setLocating(false);
    }
  }

  function addLandmark() {
    const t = landmarkText.trim();
    if (t && !landmarks.some((l) => l.toLowerCase() === t.toLowerCase())) setLandmarks([...landmarks, t]);
    setLandmarkText("");
  }

  async function save() {
    if (!cls || !fix) return;
    setSaving(true);
    try {
      const id = newId();
      const input = buildCreateInput({ id, cls, values, fix, landmarks });
      // If we are online, warn about addresses that already exist right here.
      try {
        const near = await app.api.nearby(fix.lat, fix.lng, 40);
        if (near.length) {
          const list = near.slice(0, 3).map((n) => `• ${n.formatted} (${Math.round(n.distance_m)} m)`).join("\n");
          if (!(await confirm("Already on the map?", `These addresses are very close:\n${list}\n\nAdd yours anyway?`, "Add anyway"))) return;
        }
      } catch {
        /* offline: the server checks for duplicates when it uploads */
      }
      await app.mine.add({
        id,
        class: cls.code,
        formatted: preview,
        position: { lat: fix.lat, lng: fix.lng, accuracy_m: fix.accuracy_m },
        createdAt: new Date().toISOString(),
      });
      await app.outbox.enqueue({ op: "create_address", body: input });
      void app.sync();
      router.replace(`/address/${id}`);
    } catch (e) {
      notify("Could not save", e instanceof Error ? e.message : undefined);
    } finally {
      setSaving(false);
    }
  }

  if (!app.profile) {
    return (
      <Screen>
        <Banner tone="error">Address formats have not been downloaded yet. Connect to the internet once, then come back.</Banner>
      </Screen>
    );
  }

  return (
    <Screen>
      <Heading>1. What kind of address?</Heading>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {classes.map((c) => (
          <Chip key={c.code} label={c.name} selected={c.code === classCode} onPress={() => { setClassCode(c.code); setValues({}); }} />
        ))}
      </View>
      {cls?.description ? <Muted style={{ marginBottom: 8 }}>{cls.description}</Muted> : null}

      {cls ? (
        <>
          <Heading>2. Address details</Heading>
          {cls.components.map((c) => (
            <View key={c.code}>
              <Field
                label={c.name}
                required={c.required}
                value={values[c.code] ?? ""}
                onChangeText={(t) => setValues((v) => ({ ...v, [c.code]: t }))}
                autoCapitalize="words"
              />
              {c.kind === "admin" && (unitChips[c.code]?.length ?? 0) > 0 && (unitChips[c.code]?.length ?? 0) <= 12 ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: -6, marginBottom: 6 }}>
                  {unitChips[c.code]!.map((n) => (
                    <Chip key={n} label={n} selected={values[c.code] === n} onPress={() => setValues((v) => ({ ...v, [c.code]: n }))} />
                  ))}
                </View>
              ) : null}
            </View>
          ))}
          {preview ? (
            <Card>
              <Muted>Will be saved as</Muted>
              <Text style={{ fontWeight: "700", fontSize: 16, color: theme.text }}>{preview}</Text>
            </Card>
          ) : null}

          <Heading>3. Pin the location</Heading>
          <Muted style={{ marginBottom: 8 }}>Stand at the entrance or gate, outside if you can. Wait until the accuracy is good.</Muted>
          {fix ? (
            <Card>
              <Text style={{ fontWeight: "700", color: theme.text }}>
                Accuracy: ±{Math.round(fix.accuracy_m)} m ({QUALITY_TEXT[fixQuality(fix.accuracy_m)]})
              </Text>
              <Muted>{fix.lat.toFixed(5)}, {fix.lng.toFixed(5)}</Muted>
              {!usableFix(fix.accuracy_m) ? <Text style={{ color: theme.danger, marginTop: 6 }}>Too weak to use. Move to an open area and try again.</Text> : null}
              {fix.mocked ? <Text style={{ color: theme.danger, marginTop: 6 }}>A mock-location app is active. Turn it off.</Text> : null}
            </Card>
          ) : null}
          <Button title={fix ? "Measure again" : "Use my current location"} kind="secondary" busy={locating} onPress={locate} />

          <Heading>4. Landmarks (optional)</Heading>
          <Muted style={{ marginBottom: 8 }}>Things that help someone find the place, such as “next to the red gate”.</Muted>
          <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
            {landmarks.map((l) => (
              <Chip key={l} label={`${l}  ✕`} onPress={() => setLandmarks(landmarks.filter((x) => x !== l))} />
            ))}
          </View>
          <Field label="Add a landmark" value={landmarkText} onChangeText={setLandmarkText} onSubmitEditing={addLandmark} returnKeyType="done" />
          <Button title="Add landmark" kind="secondary" disabled={!landmarkText.trim()} onPress={addLandmark} />

          <Heading>5. Save</Heading>
          {missing.length ? <Muted style={{ marginBottom: 8 }}>Still needed: {missing.map((m) => cls.components.find((c) => c.code === m)?.name ?? m).join(", ")}</Muted> : null}
          {!fix ? <Muted style={{ marginBottom: 8 }}>Pin the location first.</Muted> : null}
          <Button title="Save address" busy={saving} disabled={!!missing.length || !fix || !usableFix(fix.accuracy_m) || !!fix.mocked} onPress={save} />
          <Muted>Saved on this phone first, then uploaded when you have a connection.</Muted>
        </>
      ) : null}
    </Screen>
  );
}
