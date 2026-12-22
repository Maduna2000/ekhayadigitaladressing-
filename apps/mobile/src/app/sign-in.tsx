import { useState } from "react";
import { router } from "expo-router";
import { normalizePhone } from "@ekhaya/shared";
import { useApp } from "@/state/app";
import { Screen } from "@/components/Screen";
import { Banner, Button, Card, Field, Heading, Muted, notify } from "@/components/ui";
import { describeError } from "@/core/errors";
import { restoreMine } from "@/core/restore";

export default function SignIn() {
  const app = useApp();
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const normalized = normalizePhone(phone);

  async function sendCode() {
    if (!normalized) return setError("Enter a valid phone number, for example 7612 3456.");
    setBusy(true);
    setError(null);
    try {
      await app.api.requestCode(normalized);
      setStep("code");
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    if (!normalized) return;
    setBusy(true);
    setError(null);
    try {
      await app.session.ensure(app.api); // so this phone's addresses move to the account
      const res = await app.api.verifyCode(normalized, code.trim());
      await app.session.adopt(res);
      const restored = await restoreMine(app.api, app.mine).catch(() => 0);
      void app.sync();
      notify(
        "You are signed in",
        res.merged
          ? `Your addresses from your other phone were joined to this one${restored ? ` (${restored} restored)` : ""}.`
          : restored
            ? `${restored} address${restored === 1 ? "" : "es"} restored.`
            : "Your addresses are now protected by your phone number.",
      );
      router.replace("/");
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Card>
        <Heading>Sign in with your phone</Heading>
        <Muted>
          Your addresses stay yours if you change phones, and you can use Ekhaya on more than one phone. We only keep the last four digits of your number.
        </Muted>
      </Card>
      {error ? <Banner tone="error">{error}</Banner> : null}
      {step === "phone" ? (
        <>
          <Field label="Phone number" placeholder="7612 3456" keyboardType="phone-pad" autoComplete="tel" value={phone} onChangeText={setPhone} />
          <Button title="Send me a code" busy={busy} disabled={!normalized} onPress={sendCode} />
        </>
      ) : (
        <>
          <Muted style={{ marginBottom: 12 }}>We sent a 6-digit code by SMS to {normalized}. It expires in 10 minutes.</Muted>
          <Field label="6-digit code" keyboardType="number-pad" autoComplete="sms-otp" maxLength={6} value={code} onChangeText={setCode} />
          <Button title="Sign in" busy={busy} disabled={code.trim().length !== 6} onPress={verify} />
          <Button title="Use a different number" kind="secondary" onPress={() => { setStep("phone"); setCode(""); setError(null); }} />
        </>
      )}
    </Screen>
  );
}
