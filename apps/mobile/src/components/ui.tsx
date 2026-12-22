import { Alert, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps, type ViewStyle } from "react-native";
import type { ReactNode } from "react";
import { percent, stateInfo } from "@/core/present";

export const theme = {
  primary: "#1F5C3F",
  primaryText: "#FFFFFF",
  bg: "#F6F1E7",
  card: "#FFFFFF",
  text: "#1B1F1C",
  muted: "#5C625E",
  border: "#D9D2C3",
  danger: "#8A1C1C",
  warn: "#8A5A00",
};

export function confirm(title: string, message: string, ok = "Continue"): Promise<boolean> {
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
      { text: ok, onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) }),
  );
}

export function notify(title: string, message?: string) {
  Alert.alert(title, message);
}

export function Button({ title, onPress, kind = "primary", disabled, busy, style }: {
  title: string; onPress: () => void; kind?: "primary" | "secondary" | "danger"; disabled?: boolean; busy?: boolean; style?: ViewStyle;
}) {
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [
        s.btn,
        kind === "primary" && { backgroundColor: theme.primary },
        kind === "secondary" && { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.primary },
        kind === "danger" && { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.danger },
        off && { opacity: 0.5 },
        pressed && { opacity: 0.8 },
        style,
      ]}
    >
      <Text style={[s.btnText, kind === "primary" ? { color: theme.primaryText } : { color: kind === "danger" ? theme.danger : theme.primary }]}>
        {busy ? "Please wait…" : title}
      </Text>
    </Pressable>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export function Heading({ children }: { children: ReactNode }) {
  return <Text accessibilityRole="header" style={s.h}>{children}</Text>;
}

export function Muted({ children, style }: { children: ReactNode; style?: object }) {
  return <Text style={[{ color: theme.muted, fontSize: 14 }, style]}>{children}</Text>;
}

export function Field({ label, required, ...props }: TextInputProps & { label: string; required?: boolean }) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={s.label}>{label}{required ? " *" : ""}</Text>
      <TextInput accessibilityLabel={label} placeholderTextColor="#8A8F8B" style={s.input} autoCorrect={false} {...props} />
    </View>
  );
}

export function Chip({ label, selected, onPress }: { label: string; selected?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: !!selected }} onPress={onPress}
      style={[s.chip, selected && { backgroundColor: theme.primary, borderColor: theme.primary }]}>
      <Text style={{ color: selected ? "#fff" : theme.text, fontWeight: "600" }}>{selected ? "✓ " : ""}{label}</Text>
    </Pressable>
  );
}

export function Banner({ tone, children }: { tone: "info" | "warn" | "error"; children: ReactNode }) {
  const c = tone === "error" ? { bg: "#F6D4D4", fg: theme.danger } : tone === "warn" ? { bg: "#F7E7B8", fg: theme.warn } : { bg: "#DCE9E0", fg: theme.primary };
  return (
    <View accessibilityRole="alert" style={{ backgroundColor: c.bg, borderRadius: 10, padding: 12, marginBottom: 12 }}>
      {typeof children === "string" ? <Text style={{ color: c.fg, fontWeight: "600" }}>{children}</Text> : children}
    </View>
  );
}

export function StateBadge({ state, large }: { state: string; large?: boolean }) {
  const i = stateInfo(state);
  return (
    <View accessibilityLabel={`Status: ${i.label}`} style={{ alignSelf: "flex-start", backgroundColor: i.bg, borderRadius: 999, paddingHorizontal: large ? 14 : 10, paddingVertical: large ? 6 : 3, flexDirection: "row", gap: 6 }}>
      <Text style={{ color: i.color, fontSize: large ? 16 : 13 }}>{i.symbol}</Text>
      <Text style={{ color: i.color, fontWeight: "700", fontSize: large ? 16 : 13 }}>{i.label}</Text>
    </View>
  );
}

/** Bar with tick marks where the state changes: 40% (probable) and 70% (verified). */
export function ConfidenceMeter({ value }: { value: number }) {
  const v = Math.max(0, Math.min(1, value));
  return (
    <View accessible accessibilityLabel={`Confidence ${percent(v)}`}>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6, marginBottom: 6 }}>
        <Text style={{ fontSize: 34, fontWeight: "800", color: theme.text }}>{percent(v)}</Text>
        <Text style={{ color: theme.muted }}>confidence</Text>
      </View>
      <View style={{ height: 12, borderRadius: 6, backgroundColor: "#E7E1D3", overflow: "hidden" }}>
        <View style={{ width: `${v * 100}%`, height: "100%", backgroundColor: theme.primary }} />
      </View>
      <View style={{ height: 14 }}>
        {[40, 70].map((t) => (
          <View key={t} style={{ position: "absolute", left: `${t}%`, top: -12, alignItems: "center", width: 1 }}>
            <View style={{ width: 2, height: 12, backgroundColor: theme.text, opacity: 0.5 }} />
            <Text style={{ fontSize: 11, color: theme.muted, width: 40, textAlign: "center" }}>{t}%</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

export function ProgressBar({ value, label }: { value: number; label?: string }) {
  const v = Math.max(0, Math.min(1, value));
  return (
    <View accessible accessibilityLabel={label ?? `${percent(v)} complete`}>
      <View style={{ height: 10, borderRadius: 5, backgroundColor: "#E7E1D3", overflow: "hidden" }}>
        <View style={{ width: `${v * 100}%`, height: "100%", backgroundColor: theme.primary }} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  btn: { minHeight: 48, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: 16, marginBottom: 10 },
  btnText: { fontSize: 16, fontWeight: "700" },
  card: { backgroundColor: theme.card, borderRadius: 14, padding: 16, marginBottom: 12, borderWidth: 1, borderColor: theme.border },
  h: { fontSize: 18, fontWeight: "800", color: theme.text, marginBottom: 8 },
  label: { fontSize: 14, fontWeight: "600", color: theme.text, marginBottom: 4 },
  input: { minHeight: 48, borderWidth: 1, borderColor: theme.border, borderRadius: 10, paddingHorizontal: 12, fontSize: 16, backgroundColor: "#fff", color: theme.text },
  chip: { borderWidth: 1, borderColor: theme.border, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: "#fff", marginRight: 8, marginBottom: 8 },
});
