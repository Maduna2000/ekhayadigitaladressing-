import type { Env } from "./db";

/** Delivers a sign-in code. Plug any SMS gateway in behind this. */
export interface OtpSender {
  send(phoneE164: string, message: string): Promise<void>;
}

/** Development only: prints the message to the server log instead of sending an SMS. */
export const consoleSender: OtpSender = {
  async send(phone, message) {
    console.log(`[otp:dev] to ${phone}: ${message}`);
  },
};

/** Posts {to, message} to an HTTPS endpoint you control (a small relay to your SMS gateway). */
export function webhookSender(url: string, token?: string): OtpSender {
  return {
    async send(to, message) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ to, message }),
      });
      if (!res.ok) throw new Error(`SMS gateway answered ${res.status}`);
    },
  };
}

/** Pick a sender from the environment. In production with no gateway, returns null so the API fails closed. */
export function senderFromEnv(env: Env): OtpSender | null {
  if (env.OTP_WEBHOOK_URL) return webhookSender(env.OTP_WEBHOOK_URL, env.OTP_WEBHOOK_TOKEN);
  if (env.ENVIRONMENT === "production") return null;
  return consoleSender;
}
