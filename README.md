# Ekhaya

Address verification on top of Eswatini's national addressing standard (SZNS ISO 19160). People register an address and submit evidence; Ekhaya turns the evidence into a 0-1 confidence score and a verification state.

- Plan and milestones: [docs/plan.md](docs/plan.md)
- Schema: [docs/schema.md](docs/schema.md)
- Outreach drafts: [docs/outreach.md](docs/outreach.md)
- Business console UI prompts (for Stitch): [docs/stitch-prompts.md](docs/stitch-prompts.md)

## Layout

```
apps/api         Cloudflare Worker (Hono) + D1; the HTTP API
apps/mobile      Expo (React Native) app for capturing and verifying addresses
packages/shared  confidence, signal scoring, geo helpers, zod schemas
db/              migrations, schema test
```

## Develop

```bash
pnpm install
pnpm check          # typecheck, unit tests, schema test
```

Run the API locally against D1:

```bash
cd apps/api
pnpm exec wrangler d1 create ekhaya        # once; paste the id into wrangler.toml
pnpm migrate:local
pnpm dev
```

## Mobile app

Expo SDK 58 with Expo Router. It works offline: addresses and evidence are saved on the phone first, then uploaded through a queue that retries safely.

```bash
cd apps/mobile
EXPO_PUBLIC_API_URL=http://<your-computer-ip>:8787 pnpm exec expo start
```

Use a phone on the same network, or a development build (`pnpm exec expo run:android`). The API must be running (`pnpm dev` in `apps/api`). Location needs a real device or an emulator with a mock route.

What it does today:

- **Add an address:** pick a class, fill the components for that class, pin the location while the GPS settles, add landmarks. Saves offline.
- **Verify:** "I'm at this address" (GPS proximity), a 10-minute stay-here check (GPS dwell), and for other people's addresses a neighbour confirmation and a landmark check.
- **Addresses near me:** find addresses within 300 m to confirm them.
- **Upload queue:** shows what is waiting and what the server rejected, with retry and remove.

The logic that matters lives in `apps/mobile/src/core` (plain TypeScript, unit tested): the API client, the offline queue, form validation and the dwell session. Screens in `src/app` are thin.

## API (v1)

Writes need an `X-Device-Id` header (8-64 characters) until real auth lands.

| Method and path | Purpose |
|---|---|
| `GET /v1/profile` | Classes, components, admin units, postcodes, signal weights |
| `POST /v1/addresses` | Create a proposed address |
| `GET /v1/addresses/:id` | Read an address with confidence and state |
| `GET /v1/addresses/nearby?lat&lng&r` | Addresses within `r` metres (max 2000) |
| `POST /v1/addresses/:id/events` | Submit evidence: `gps_proximity`, `gps_dwell`, `landmark_match`, `attestation` |
| `POST /v1/addresses/:id/aliases` | Creator adds a landmark or local name |
| `POST /v1/sync` | Batch of queued operations from the offline app |

Rules worth knowing: the server scores evidence from raw GPS data, so clients cannot claim a score. `verified` needs confidence of 0.7 or more **and** evidence from someone other than the creator. Creators cannot attest or landmark-match their own address.

## Status

M0 (foundations), M1 (core API) and a first version of M2 (capture app) and M3 (verification flow) are built. The app bundles for Android and its core logic is tested, but it has not yet been run on a physical phone. See the plan.
