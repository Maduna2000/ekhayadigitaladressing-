# Ekhaya

Address verification on top of Eswatini's national addressing standard (SZNS ISO 19160). People register an address and submit evidence; Ekhaya turns the evidence into a 0-1 confidence score and a verification state.

- Plan and milestones: [docs/plan.md](docs/plan.md)
- Schema: [docs/schema.md](docs/schema.md)
- Outreach drafts: [docs/outreach.md](docs/outreach.md)
- Business console UI prompts (for Stitch): [docs/stitch-prompts.md](docs/stitch-prompts.md)

## Layout

```
apps/api         Cloudflare Worker (Hono) + D1; the HTTP API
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

M0 (foundations) and M1 (core API) are built and tested. Next: M2, the React Native capture app. See the plan.
