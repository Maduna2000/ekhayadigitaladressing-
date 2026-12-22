// The only module that talks to the Encore SDK: it declares the database and secrets and adapts them to the API's Env.
import { secret } from "@encore.dev/sdk/config";
import { appMeta } from "@encore.dev/sdk/env";
import { Database, type DatabaseRef, type Transaction } from "@encore.dev/sdk/storage/postgres";
import type { Env } from "./db";
import { createPgDb, type PgClient } from "./pg";

/** Encore creates this Postgres database and applies ./migrations in order (locally, in previews and in the cloud). */
const database = new Database("ekhaya", { migrations: "./migrations" });

const authSecret = secret("AuthSecret", {
  description: "Keys the phone-number and sign-in-code hashes. 32+ random characters. Changing it signs everyone out of phone sign-in.",
});
// Encore requires every secret to have a value in deployed environments; set "-" for one you do not use.
const otpWebhookUrl = secret("OtpWebhookUrl", {
  description: "HTTPS endpoint that sends an SMS: receives POST {to, message}. In production, '-' disables phone sign-in.",
});
const otpWebhookToken = secret("OtpWebhookToken", { description: "Bearer token sent to the SMS webhook. '-' for none." });

/** "" (unset locally) and "-" (deliberately unused) both mean "not configured". */
const configured = (v: string): string | undefined => (v.trim() && v.trim() !== "-" ? v.trim() : undefined);

type Param = string | number | boolean | null;

function fromTransaction(tx: Transaction): PgClient {
  const self: PgClient = {
    rows: (sql, params) => tx.rawQueryAll(sql, ...(params as Param[])),
    // Already inside a transaction: nested work simply joins it.
    transaction: (fn) => fn(self),
  };
  return self;
}

export function fromDatabase(db: DatabaseRef): PgClient {
  return {
    rows: (sql, params) => db.rawQueryAll(sql, ...(params as Param[])),
    async transaction(fn) {
      const tx = await db.begin();
      try {
        const out = await fn(fromTransaction(tx));
        await tx.commit();
        return out;
      } catch (e) {
        await tx.rollback().catch(() => {});
        throw e;
      }
    },
  };
}

// Local development only: `encore run` leaves an unset secret empty. Deployed environments must set AuthSecret.
const LOCAL_DEV_SECRET = "local-development-only-secret-do-not-deploy";

export const env: Env = {
  DB: createPgDb(fromDatabase(database.write())),
  get AUTH_SECRET() {
    return authSecret() || (appMeta().environment.name === "local" ? LOCAL_DEV_SECRET : undefined);
  },
  get ENVIRONMENT() {
    return appMeta().environment.type === "production" ? "production" : "development";
  },
  get OTP_WEBHOOK_URL() {
    return configured(otpWebhookUrl());
  },
  get OTP_WEBHOOK_TOKEN() {
    return configured(otpWebhookToken());
  },
  TRUSTED_PROXY_HOPS: Number(process.env.TRUSTED_PROXY_HOPS ?? 1) || 1,
};
