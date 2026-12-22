# Stitch prompts: Ekhaya Business Console

Prompts for generating UI ideas for the **business console**, the web app that banks, insurers, lenders, couriers and similar organisations use to check that a customer's address is real. They follow the product plan in `docs/plan.md`: the 0-1 confidence score, the verification states, and the evidence signals.

How to use: paste **Prompt 0** first and keep it as the standing context, then paste one screen prompt at a time. Ask Stitch for two or three variations of each screen, then pick and combine.

## Facts every prompt relies on (keep these consistent)

- Product: **Ekhaya**, an address verification layer on top of Eswatini's national addressing standard (SZNS ISO 19160). It does not invent a competing address format.
- Confidence is a number from 0 to 1, shown as a percentage. It is built from weighted evidence: GPS proximity 40%, GPS dwell 30%, landmark match 20%, attestation 10%. A courier-delivery signal exists but is switched off for now.
- Verification states: `provisional` (under 40%), `probable` (40% and above), `verified` (70% and above **and** at least one person other than the address creator has contributed evidence). Two more states set by humans or time: `disputed` and `stale`.
- Address lifecycle (from the standard): `proposed`, `current`, `retired`.
- Address classes: street, rural (Region, Inkhundla, Umphakatsi, Sigodzi, Homestead), informal settlement.
- Privacy: a home location is personal data. The console shows a result and a coarse map by default. The exact pin is shown only when the address owner has given consent for this business.
- Users are compliance, onboarding and claims staff, not developers. Developers are a secondary user for API keys and webhooks.
- Setting: Eswatini. English and siSwati. Often slow connections, so screens must be light. Currency is SZL.

---

## Prompt 0: Design brief (paste first)

```
Design a web app called "Ekhaya Business Console" for compliance, onboarding and claims staff at banks, insurance companies, lenders and courier firms in Eswatini. They use it to check whether a customer's physical address is real and where it is.

Ekhaya gives every address a confidence score from 0 to 100% and a verification state: Provisional (under 40%), Probable (40% and above), Verified (70% and above with independent confirmation), plus Disputed and Stale. The score is built from four evidence signals: GPS proximity (40% weight), GPS dwell time (30%), landmark match (20%), attestation by another person (10%).

Tone: calm, trustworthy, financial-services grade, but warm and local rather than corporate-generic. Plain language, no jargon. Desktop-first at 1440px with a responsive tablet layout. Light theme with a dark option. High contrast and accessible: never rely on colour alone to show a state, always add an icon and a label.

Colour: a deep green primary, warm sand neutrals, and a clear semantic scale for the states (Verified green, Probable amber-green, Provisional grey-amber, Disputed red, Stale slate). Typography: a clean humanist sans. Dense but readable tables, generous spacing in detail views.

Give me a consistent component set: state badges, a confidence meter, signal rows with strength bars, a coarse map card, data tables with filters, empty states, and toast confirmations. Show real-looking Eswatini sample data: Matsapha, Manzini, Mbabane, postcodes like M202 and H100, siSwati place names.
```

## Prompt 1: Sign-in and organisation onboarding

```
Design the sign-in and first-run onboarding for Ekhaya Business Console. Screens: (1) sign in with work email and one-time code, with a short line on why Ekhaya exists; (2) organisation setup where a new customer enters the legal name, industry (bank, insurer, lender, courier, other), registration number, and the compliance contact; (3) a data-use agreement step that explains in plain language that Ekhaya shows verification results, not raw location history, and that exact pins need the customer's consent; (4) invite teammates with roles (Admin, Analyst, Read-only, Developer). Show progress, and make the consent explanation the most prominent part of step 3.
```

## Prompt 2: Home dashboard

```
Design the home dashboard of Ekhaya Business Console for a bank's compliance team. Top row: four stat tiles for this month: verifications run, share verified, average time to result, requests waiting on the customer. Below: a stacked bar chart of verifications by state (Verified, Probable, Provisional, Disputed, Stale) over the last 12 weeks, a table of "needs attention" items (disputed or stale addresses, requests expiring soon), and a small card showing API and billing usage against the monthly plan in SZL. A prominent "Verify an address" search box at the top. Use accessible chart colours that work in light and dark and do not rely on colour alone.
```

## Prompt 3: Verify an address (single lookup)

```
Design the "Verify an address" screen. A staff member types or pastes an address a customer gave, for example "Unit 4, 12 Example Street, Matsapha M202", or chooses the address class and fills class-specific fields (street: locality, street, plot, unit; rural: Region, Inkhundla, Umphakatsi, Sigodzi, Homestead). Show live matching candidates as they type, each with a state badge and confidence percentage. Include a "Customer reference" field and a "Purpose" dropdown (account opening, loan, insurance policy, claim, delivery). If no candidate is found, show a helpful empty state with the option to send the customer a link to register or confirm their address in the Ekhaya app. Keep it fast and keyboard friendly.
```

## Prompt 4: Verification result and evidence breakdown (the key screen)

```
Design the verification result page for one address. At the top: the formatted address, address class, official ID if issued, a large state badge, and a confidence meter showing the percentage with tick marks at 40% and 70%. Beside it, a coarse map card (neighbourhood level, not the exact pin) with a locked "Exact location requires customer consent" overlay and a "Request consent" button.

Below, an "Evidence" panel with one row per signal: GPS proximity (40%), GPS dwell time (30%), landmark match (20%), attestation (10%), and a greyed "Courier delivery" row marked "Coming soon". Each row shows what was observed in plain words (for example "Phone was within 8 m of the address"), the strength as a bar, the number of independent contributors, and the date of the latest evidence. Add a clear callout explaining why an address with a high score may still be "Probable": it needs at least one person other than the creator.

Then a timeline of events (created, evidence added, state changes, disputes), and action buttons: "Accept for this application", "Request more evidence from customer", "Flag as disputed", "Download verification certificate (PDF)". Show the freshness of the result prominently, since stale evidence matters.
```

## Prompt 5: Request customer consent and confirmation

```
Design the flow where a business asks its customer to confirm their address and share location consent. The staff member picks the customer's phone number, chooses what is requested (confirm the address, confirm on site by GPS, share exact location with this business), sets an expiry, and previews the message the customer will receive by SMS or WhatsApp in English and siSwati. After sending, show a request status tracker (sent, opened, in progress, completed, expired, declined) with a log of reminders. Make the customer's consent choices and their withdrawal rights visible and respectful.
```

## Prompt 6: Batch verification

```
Design a bulk verification workflow for a lender checking a few thousand existing customer addresses. Steps: upload a CSV, map columns to Ekhaya fields (with sample rows and auto-suggested mappings), validate and show row-level problems (missing plot number, unknown postcode, coordinates outside Eswatini), confirm cost in SZL, then run. The results view shows progress, a summary by state, and a filterable table with per-row badges, a confidence column, and bulk actions to export, re-run, or send consent requests to the customers whose address is Provisional. Include a downloadable results file and a saved-filter feature.
```

## Prompt 7: Address search and portfolio view

```
Design a "Verified addresses" portfolio page that lists every address this business has checked. Left filter rail: state, address class, region, confidence range (slider with 40% and 70% marks), date checked, staleness, and purpose. Main area: a table with address, customer reference, state badge, confidence, last evidence date, and the owner of the case. A toggle switches to a map view showing clustered coarse markers coloured by state. Include saved views, column controls, and a bulk "re-verify stale addresses" action.
```

## Prompt 8: Disputes and stale addresses queue

```
Design a review queue for disputed and stale addresses. Each card shows the address, why it was flagged (two people contradict each other, evidence is older than 12 months, owner reported a move), the evidence side by side, and the case history. Staff can resolve with a note, request fresh evidence, or escalate to Ekhaya support. Show service-level timers and assignment. Keep the tone neutral, and make clear that Ekhaya shows evidence and the business makes its own decision.
```

## Prompt 9: Developer settings (API keys, webhooks, sandbox)

```
Design a developer area inside Ekhaya Business Console. Tabs: API keys (create, name, scope, rotate, last used), Webhooks (endpoint URL, events such as address.verified and address.disputed, delivery log with retry and replay), Sandbox (a toggle with test data and sample responses), and Usage (requests per day chart, rate limit status, errors). Show a copyable request example and the JSON response for a verification, including the state, the confidence, and the per-signal breakdown. Add a clear banner when the sandbox is active.
```

## Prompt 10: Audit log, reports and compliance exports

```
Design an audit and reporting area for compliance officers. An audit log lists who looked up which address, when, for what purpose, and whether exact location was viewed, with filters and CSV export. A reports page offers scheduled monthly reports (verification volumes, state mix, disputes resolved, consent requests and outcomes) and a one-click regulator-ready export. Add a data-retention panel that shows when results expire and lets an admin purge records on request.
```

## Prompt 11: Billing, team and settings

```
Design the settings area: team members and roles with a permissions matrix, organisation profile, billing (plan, usage-based verification charges in SZL, invoices, payment method), notification preferences (email, WhatsApp, webhook), language (English or siSwati), and security (two-step sign-in, session list, allowed IP ranges). Keep it clean and scannable, and show the cost per verification clearly.
```

## Prompt 12: Components and states sheet

```
Create a component and states reference sheet for Ekhaya Business Console: the five verification state badges (with icons) in default, hover and compact forms; the confidence meter at 0%, 25%, 40%, 55%, 70%, 85% and 100%; signal evidence rows in strong, weak, missing and "coming soon" states; coarse-map card in locked and unlocked consent states; empty, loading, error and offline-warning states; toast messages; and the data table with filters. Show light and dark themes side by side.
```

---

## Refinement prompts (use after you pick a direction)

- "Keep this layout, but make the evidence panel quieter and the confidence meter the hero."
- "Make this denser for analysts who review 200 cases a day. Keep the same hierarchy."
- "Show this screen with an address that is Probable at 62% because only the creator has contributed evidence."
- "Show the same screen in siSwati labels and check that longer text still fits."
- "Redesign for a tablet used by a claims adjuster in the field, with larger tap targets."
- "Remove anything that implies we store the customer's movement history. Show only verification results."

## Notes for turning ideas into build work

- The console needs backend pieces the current API does not have: organisations and users, API keys, verification requests with customer consent, webhooks, usage metering and an audit log. See the business-console track in `docs/plan.md`.
- The confidence score, states and signals shown here come straight from the existing schema and `packages/shared`. If Stitch proposes extra signals or states, treat them as ideas and check them against `docs/schema.md` first.
