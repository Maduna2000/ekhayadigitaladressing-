# Ekhaya

Address verification on top of Eswatini's national addressing standard (SZNS ISO 19160). People register an address and submit evidence; Ekhaya turns the evidence into a 0-1 confidence score and a verification state.

- Plan and milestones: [docs/plan.md](docs/plan.md)
- Schema: [docs/schema.md](docs/schema.md)
- Outreach drafts: [docs/outreach.md](docs/outreach.md)
- Business console UI prompts (for Stitch): [docs/stitch-prompts.md](docs/stitch-prompts.md)

## Layout

```
apps/api         Encore service (Hono) + Postgres; the HTTP API and its migrations (src/migrations)
apps/mobile      Expo (React Native) app for capturing and verifying addresses
packages/shared  confidence, signal scoring, geo helpers, zod schemas
gateway/         Encore gateway: the public entry point to the API
```

## Develop

```bash
pnpm install
pnpm check          # typecheck and tests (API tests run on an in-process Postgres; no setup needed)
```

### Run the API (Encore)

The backend is an [Encore](https://encore.dev) app. Encore starts a local Postgres, applies `apps/api/src/migrations`, and serves the API through a gateway.

```bash
curl -L https://encore.dev/install.sh | bash   # once: installs the encore CLI
encore run                                      # from the repo root
```

The API is then at `http://localhost:4000/api/v1/...` (also `http://api.localhost:4000/v1/...`). The dev dashboard with traces and a database shell is linked in the output.

Notes:

- `encore run` cannot run as root, because Postgres refuses to. In a root-only container, run it as an ordinary user.
- Locally, sign-in codes are printed in the `encore run` output (no SMS is sent) and a built-in development secret is used.
- The gateway appends the caller's address to `X-Forwarded-For`; the API reads it from the right and ignores anything the client put on the left. Set `TRUSTED_PROXY_HOPS` if another proxy or load balancer sits in front of the gateway when deployed.

### Secrets for a deployed environment

Set these per environment with `encore secret set --type <local|dev|prod> <Name>`:

| Secret | Purpose |
|---|---|
| `AuthSecret` | 32+ random characters. Keys the phone-number and sign-in-code hashes. Required. |
| `OtpWebhookUrl` | HTTPS endpoint that sends an SMS (receives `POST {to, message}`). In production, `-` turns phone sign-in off rather than printing codes. |
| `OtpWebhookToken` | Bearer token for that webhook, or `-` for none. |

## Mobile app

Expo SDK 58 with Expo Router. It works offline: addresses and evidence are saved on the phone first, then uploaded through a queue that retries safely.

```bash
cd apps/mobile
EXPO_PUBLIC_API_URL=http://<your-computer-ip>:4000/api pnpm exec expo start
```

Use a phone on the same network, or a development build (`pnpm exec expo run:android`). The API must be running (`encore run`). The Android emulator reaches your computer at `10.0.2.2`. Location needs a real device or an emulator with a mock route.

What it does today:

- **Add an address:** pick a class, fill the components for that class, pin the location while the GPS settles, add landmarks. Saves offline.
- **Verify:** "I'm at this address" (GPS proximity), a 10-minute stay-here check (GPS dwell), and for other people's addresses a neighbour confirmation and a landmark check.
- **Addresses near me:** find addresses within 300 m to confirm them.
- **Upload queue:** shows what is waiting and what the server rejected, with retry and remove.

The logic that matters lives in `apps/mobile/src/core` (plain TypeScript, unit tested): the API client, the offline queue, form validation and the dwell session. Screens in `src/app` are thin.

## API (v1)

Everything about addresses needs a bearer token. Each install gets an anonymous account on first use, and can later sign in with a phone number to keep its addresses across phones. Tokens are opaque and stored hashed; codes are single use and burn after 5 wrong guesses. Requests are rate limited per IP and per user (`apps/api/src/policy.ts`); a limited request gets `429` with `Retry-After`.

| Method and path | Purpose |
|---|---|
| `GET /v1/profile` | Classes, components, admin units, postcodes, signal weights (no sign-in needed) |
| `POST /v1/auth/anonymous` | Start an anonymous account; returns a token |
| `POST /v1/auth/otp/request` | Send a sign-in code to a phone number |
| `POST /v1/auth/otp/verify` | Check the code and sign in; an anonymous account's addresses move to the phone's account |
| `GET /v1/auth/me`, `POST /v1/auth/logout` | Who am I, and sign out |
| `GET /v1/addresses/mine` | The signed-in user's addresses (restores a new phone) |
| `POST /v1/addresses` | Create a proposed address |
| `GET /v1/addresses/:id` | Read an address with confidence and state |
| `GET /v1/addresses/nearby?lat&lng&r` | Addresses within `r` metres (max 2000) |
| `POST /v1/addresses/:id/events` | Submit evidence: `gps_proximity`, `gps_dwell`, `landmark_match`, `attestation` |
| `POST /v1/addresses/:id/aliases` | Creator adds a landmark or local name |
| `POST /v1/sync` | Batch of queued operations from the offline app |

Rules worth knowing: the server scores evidence from raw GPS data, so clients cannot claim a score. `verified` needs confidence of 0.7 or more **and** evidence from someone other than the creator. Creators cannot attest or landmark-match their own address.

## Status

M0 (foundations), M1 (core API), M4's sign-in and rate limits, and a first version of M2 (capture app) and M3 (verification flow) are built. The backend runs on Encore and Postgres. The app bundles for Android and its core logic is tested, but it has not yet been run on a physical phone. See the plan.
