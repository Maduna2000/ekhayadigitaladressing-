import { z } from "zod";
import { ESWATINI } from "./geo";

/** Client-generated ids (UUIDs from the app) so retries are idempotent. */
export const clientId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, "must be 8-64 characters: letters, digits, - or _");

const lat = z.number().min(ESWATINI.latMin).max(ESWATINI.latMax);
const lng = z.number().min(ESWATINI.lngMin).max(ESWATINI.lngMax);
const accuracy = z.number().positive().max(10_000);

export const fixInput = z.object({ lat, lng, accuracy_m: accuracy, mocked: z.boolean().optional() });
export const timedFixInput = fixInput.extend({ at: z.string().datetime() });

export const aliasInput = z.object({
  alias: z.string().trim().min(1).max(120),
  alias_type: z.enum(["landmark", "local_name", "former", "alternate"]).default("landmark"),
  language: z.enum(["en", "ss"]).default("en"),
});

export const createAddressInput = z.object({
  id: clientId.optional(),
  class: z.string().min(1).max(40),
  /** component_type.code -> value, e.g. { locality: "Matsapha", street_name: "...", plot_number: "12" } */
  components: z.record(z.string(), z.string().trim().min(1).max(120)),
  lat,
  lng,
  accuracy_m: accuracy,
  postcode: z.string().regex(/^[A-Z][0-9]{3}$/).optional(),
  aliases: z.array(aliasInput).max(10).default([]),
});

export const eventInput = z.discriminatedUnion("signal", [
  z.object({ signal: z.literal("gps_proximity"), client_event_id: clientId.optional(), fix: fixInput }),
  z.object({
    signal: z.literal("gps_dwell"),
    client_event_id: clientId.optional(),
    samples: z.array(timedFixInput).min(3).max(200),
  }),
  z.object({
    signal: z.literal("landmark_match"),
    client_event_id: clientId.optional(),
    landmark: z.string().trim().min(1).max(120),
  }),
  z.object({ signal: z.literal("attestation"), client_event_id: clientId.optional() }),
]);

export const syncInput = z.object({
  ops: z
    .array(
      z.discriminatedUnion("op", [
        z.object({ op: z.literal("create_address"), body: createAddressInput }),
        z.object({ op: z.literal("add_event"), address_id: z.string().min(1), body: eventInput }),
        z.object({ op: z.literal("add_alias"), address_id: z.string().min(1), body: aliasInput }),
      ]),
    )
    .min(1)
    .max(100),
});

export const phoneInput = z.object({ phone: z.string().trim().min(6).max(24) });
export const otpVerifyInput = phoneInput.extend({ code: z.string().regex(/^[0-9]{6}$/, "must be 6 digits") });

export type AliasInput = z.infer<typeof aliasInput>;
export type CreateAddressInput = z.infer<typeof createAddressInput>;
export type EventInput = z.infer<typeof eventInput>;
export type SyncInput = z.infer<typeof syncInput>;
export type SyncOp = z.input<typeof syncInput>["ops"][number];
