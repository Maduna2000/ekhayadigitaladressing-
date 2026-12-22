# Ekhaya build plan

Output of the planning brainstorm, 2026-12-22. Decisions below were made with the project owner; anything marked **Open** still needs a call.

## Decisions so far

| Topic | Decision |
|---|---|
| MVP | **Address capture and verification**: people register an address and submit evidence; Ekhaya turns the evidence into a confidence score. Lookup, SDK and courier delivery signals come after. |
| Team | Solo, part-time. Milestones must be small and each one must leave something working. |
| Stack | Encore (TypeScript, Hono) + Postgres for the API, and React Native (Expo) for mobile. Started on Cloudflare Workers + D1 and moved to Encore at the owner's request. |
| SZNS standard | Build on the placeholder profile (`confirmed = 0`). Profile, classes, components and weights are data, so adopting the real standard is a migration, not a rewrite. |
| Existing assets | Schema (`apps/api/src/migrations/0001`, `0002`), schema test, outreach drafts. |

## Product shape for the MVP

Two kinds of user, one app:

1. **Resident / owner** registers an address: picks the address class, fills the components the class requires, drops a pin, adds landmarks and a siSwati/English local name.
2. **Verifier** (the same resident, a neighbour, or a field agent) produces evidence for an existing address:
   - `gps_proximity`: current GPS fix is within a tolerance of the stored pin, scaled by accuracy.
   - `gps_dwell`: the device stays near the pin for a minimum time (sampled fixes, not one reading).
   - `landmark_match`: the verifier confirms or adds a landmark.
   - `attestation`: another person confirms the address exists.
   - `delivery`: reserved, weight 0 until couriers are on board.

The API recomputes `address.confidence` from `address_event` rows using `signal_weight`, and maps it to `verification` (`provisional` to `verified`). The thresholds for those states are **Open** (see below).

## Architecture

```
apps/mobile   React Native (Expo)   capture, verify, offline queue
apps/api      Encore service (Hono, TypeScript) + Postgres; migrations in src/migrations
gateway/      Encore gateway (public entry point)
packages/shared   types, validation (zod), confidence function, geo helpers
docs/
```

- **Offline first.** The app stores drafts and evidence in local SQLite and syncs when it has signal. Every client-created record carries a client-generated UUID so retries are idempotent.
- **Confidence logic lives in `packages/shared`** and mirrors `v_address_confidence`. A test asserts that the TypeScript function and the SQL view agree on the same fixtures.
- **Spatial queries.** Use a lat/lng bounding box plus an exact distance check in code. Fine for the pilot scale. PostGIS is the upgrade path if the data outgrows it.
- **Validation is class-driven.** The API reads `class_component` to decide which components are required, so the real SZNS profile needs no code change.
- **Public vs internal IDs.** `address.id` stays internal. Expose `formatted` and `official_id` (when issued) only.

## API surface (v1, MVP)

| Method and path | Purpose |
|---|---|
| `GET /v1/profile` | Active profile, classes, components, admin units (cached by the app for offline) |
| `POST /v1/addresses` | Create a proposed address with components, pin, aliases |
| `GET /v1/addresses/:id` | Read one address with confidence and verification state |
| `GET /v1/addresses/nearby?lat&lng&r` | Candidates near a point (used to avoid duplicates at capture time) |
| `POST /v1/addresses/:id/events` | Submit evidence (signal, score inputs, location, accuracy) |
| `POST /v1/sync` | Batch upload of queued drafts and events |

Duplicate detection at capture is a first-class concern: warn when a `nearby` result shares the same plot or street components.

## Build status (2026-12-22)

| Milestone | Status |
|---|---|
| M0 Foundations | Done: monorepo, CI, schema test |
| M1 Core API | Done. Moved from Workers + D1 to Encore + Postgres; 65 API tests run on PGlite (in-process Postgres), and the service was also exercised end to end under `encore run` |
| M2 Capture app | First version built: offline capture, queue, class-driven form. Bundles for Android, 18 core tests. **Not yet run on a phone** |
| M3 Verification flow | First version built: proximity, dwell, neighbour confirmation, landmark check, evidence breakdown. Needs real-device testing |
| M4 Hardening | Partly done: anonymous and phone sign-in (hashed phone numbers, single-use codes, session tokens), per-IP and per-user rate limits, account merge. **Left:** privacy controls (exact pins are still returned in full), error reporting, backups, a real SMS gateway |
| M5 Field test | Not started |

Deviations from the plan: the local store uses `expo-sqlite`'s key-value store rather than a full SQLite schema, since the queue and cache are small. Location is foreground only; the stay-here check keeps the screen awake.

## Milestones (solo, part-time)

Each milestone ends with something demonstrable. Rough sizes assume about 10 hours a week; adjust once the first one is done.

| # | Milestone | Done when | Size |
|---|---|---|---|
| M0 | **Foundations** | Monorepo, CI (lint, typecheck, tests, schema test), service deployed to an Encore staging environment, migrations applied on deploy | 1 week |
| M1 | **Core API** | Profile, create address, read address, nearby, events endpoints with tests (Vitest + PGlite). Confidence recomputed on each event | 2 weeks |
| M2 | **Capture app** | Create an address end to end on a phone, class-driven form, pin drop, offline draft queue and sync | 3 weeks |
| M3 | **Verification flow** | Proximity, dwell, landmark and attestation signals from the app; confidence and state shown on the address screen | 2 weeks |
| M4 | **Hardening** | Auth, rate limits, abuse checks, privacy controls, error reporting, backups | 1-2 weeks |
| M5 | **Matsapha field test** | 20-50 real addresses captured and verified; weights and thresholds tuned from real data | 2 weeks |

Total is about 11-12 part-time weeks to a field-tested MVP.

## Business console track (added after the first plan)

Banks, insurers, lenders and couriers need to check their customers' addresses. That is a second product surface on the same data, and it is also how Ekhaya earns revenue. UI prompts for it are in `docs/stitch-prompts.md`.

What it adds on the backend (none of this exists yet):

- Organisations, staff users and roles; API keys and a sandbox.
- Verification requests with **customer consent** before an exact location is shared.
- Webhooks, usage metering for billing, and an audit log of who looked up what.
- Coarse-by-default results: state, confidence and signal breakdown, not raw location history.

Suggested placement: design with Stitch now, build the web console after M5 (field test), so real confidence data shapes it. A thin read-only console (lookup plus result page) could come earlier as a demo for bank and insurer conversations.

## Parallel track: non-code work (start now, do not wait for M0)

These unblock the product and cost almost no build time:

1. Send the three outreach drafts in `docs/outreach.md` (ESWASA purchase, ESCCOM, courier pilot) and track replies in the table there.
2. When the standard arrives, read it against `docs/schema.md`, then write a new migration that flips `confirmed` to 1 and corrects classes, components and ordering.
3. Source the real inkhundla, umphakatsi, sigodzi list and postcodes (ESCCOM or a verified dataset) as a separate seed migration.

## Risks and how the plan handles them

| Risk | Mitigation |
|---|---|
| The standard differs from the placeholder profile | Everything profile-shaped is data; keep migrations small and reversible; do not hard-code components in the app or API. |
| Overlap with the national addressing project | ESCCOM outreach early; position as a verification layer on top of the official address, as the schema already does. |
| Bad or spoofed GPS | Require `accuracy_m`, reject poor fixes, use multiple samples for dwell, keep the bounding-box check, flag mock-location where the OS exposes it. |
| Fake attestations | Weight is only 0.10, one attestation per actor per address, rate limits, actor reputation later. |
| Home locations are personal data | Collect the minimum, record consent, keep exact pins out of public responses until the owner agrees, check Eswatini data-protection requirements before the field test. |
| Poor connectivity | Offline queue and cached profile are in scope from M2, not an afterthought. |
| Solo bandwidth | Keep to one app, one API, one DB; no extra services; defer the SDK and courier features. |
| React Native cost for one person | Use Expo with managed workflow to avoid native build work; ship test builds through EAS or direct APK for the field test. |

## Open questions

1. **Identity.** Decided and built: anonymous account first, phone OTP to keep addresses across phones. **Still open:** which SMS provider works for Eswatini numbers; the API sends through a webhook you point at it.
2. **Verification thresholds.** What confidence moves an address from `provisional` to `probable` to `verified`? Start with 0.4 and 0.7, then tune in M5.
3. **Who may attest.** Anyone, only previously verified users, or field agents only?
4. **Field agents.** Will you recruit a few for the Matsapha test, or will it be you walking the streets?
5. **Languages.** English only at first, or siSwati UI strings from the start? The schema already stores both alias languages.
6. **Distribution.** Android first is the likely choice; confirm whether iOS is needed for the pilot.
7. **Hosting and data residency.** Encore deploys to your own AWS or Google Cloud account, so you choose the region. Confirm whether ESCCOM or the standard imposes any in-country requirement (nearest cloud regions are in South Africa).

## Next three actions

1. Send the ESWASA and ESCCOM emails (fill the brackets in `docs/outreach.md`).
2. Start M0: create the monorepo skeleton and wire the existing schema test into CI.
3. Answer open questions 1-3 so M1 and M3 can be specified in detail.
