export interface Policy {
  key: string;
  limit: number;
  windowSec: number;
}

/**
 * Rate limits. Starting values for the pilot; tune from real traffic.
 * IP limits are generous because many phones share one mobile-network address.
 */
export const POLICY = {
  ipGlobal: { key: "ip", limit: 600, windowSec: 60 },
  userGlobal: { key: "user", limit: 120, windowSec: 60 },

  anonSignup: { key: "anon_signup_ip", limit: 10, windowSec: 3600 },
  otpRequestPhone: { key: "otp_request_phone", limit: 3, windowSec: 600 },
  otpRequestIp: { key: "otp_request_ip", limit: 20, windowSec: 3600 },
  otpVerifyPhone: { key: "otp_verify_phone", limit: 10, windowSec: 600 },
  otpVerifyIp: { key: "otp_verify_ip", limit: 40, windowSec: 3600 },

  createAddress: { key: "create_address", limit: 20, windowSec: 86_400 },
  event: { key: "event", limit: 100, windowSec: 3600 },
  attestation: { key: "attestation", limit: 30, windowSec: 86_400 },
  nearby: { key: "nearby", limit: 120, windowSec: 3600 },
} as const satisfies Record<string, Policy>;

export type GuardKind = "create_address" | "event" | "attestation";
export const GUARD_POLICY: Record<GuardKind, Policy> = {
  create_address: POLICY.createAddress,
  event: POLICY.event,
  attestation: POLICY.attestation,
};

/** Called by the service right before a write, so rejected requests never use up quota. */
export type Guard = (kind: GuardKind) => Promise<void>;
