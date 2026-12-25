# Munim | Resolution 03 · Save More Money

**One brief, three simultaneous conversations, one price you can verify.** For the first demo, a customer needs one split AC wet service in Indiranagar tomorrow, 10 am–1 pm IST. The quote must include the indoor and outdoor units, labour, travel and applicable taxes. Repairs, parts and gas require separate approval. The customer can listen to the actual offer before requesting a booking.

Local browser rooms and a Sarvam campaign adapter exist. [Agent setup, state prompts and guardrails](voice/AGENT.md) · [Tool contracts](voice/tools.openapi.json). Phone provisioning and live agent acceptance testing are pending.

## What to ship

| User promise | First release and acceptance check | Failure the UI must explain |
|---|---|---|
| Say it once | Voice or typed Hindi/Hinglish → editable service, quantity, locality, date, window, inclusions, private target and optional ceiling. Resolve relative dates in IST. Require review before dial. | Missing date or unclear scope prompts a single follow-up. |
| Call around | Pick 2–3 pre-enrolled contacts with permission for automated calls. Show names and masked numbers, deduplicate, launch together, display per-call progress and Stop all. | Busy, declined, no answer and dropped calls finish separately. Other offers stay visible. |
| Negotiate naturally | Disclose AI role and request permission for recording and private playback. Ask for opening total, clarify fees, make up to two truthful counters and read back amount, scope, validity and time. | Refusal ends the interaction. Unclear numbers trigger read-back. A firm price ends bargaining. |
| Compare like for like | Rank eligible offers by final payable total, then earliest matching slot, then stable vendor ID. Show first → final, inclusions, exclusions, validity and evidence. | Keep conditional offers, missing fees, over-limit and incompatible slots visible with reasons outside ranking. |
| Hear the proof | Tap the price to hear the vendor's final agreement with the preceding question. Show the original transcript, speaker labels and time range. | A missing recording or ambiguous acceptance requires review. No invented audio or inferred agreement. |
| Confirm Booking | One click on a reviewed offer authorizes a callback to that vendor for that exact price and slot and the displayed contact details. Show pending until explicit acceptance. | Changed terms require fresh approval. An uncertain outcome blocks a second booking until reconciled. |

**Cut line.** Ship one service template, Hindi/Hinglish and three consenting participants. A second tested language is the first extension. Defer scraping, open phone lists, payments, WhatsApp, voice cloning and additional categories. For the next template, tempo rental needs route, vehicle size, loading, tolls, waiting time and distance limits before totals are comparable.

## Architecture

Use one Node application for the dashboard, job scope, campaign launch, two authenticated voice tools and receipt review. Sarvam hosts the conversations and outbound numbers. The local browser rooms exercise the same job and receipt rules. Phone numbers come from Deploy → Phone Numbers → Rent from Sarvam. Complete KYC, assign the rented number to an outbound group and use its campaign ID in Munim. [Number provisioning](https://docs.sarvam.ai/voice-agents/deploy/telephony/rent-from-sarvam)

```mermaid
flowchart LR
    U[Browser] -->|Brief and decisions| A[Munim Node app]
    A -->|Dictate| S[Sarvam Models]
    A -->|Stream 3–5 contacts| V[Sarvam Voice Agents campaign]
    V <-->|Managed number| P[Consenting vendors]
    V -->|Two HTTPS tools| A
    A -->|Quote revisions| D[(Session store)]
    V -->|Call results| A
    A -->|Asynchronous transcript review| S
    A -->|Status and receipts| U
```

### Where each product earns its place

| Moment | Sarvam capability | Output |
|---|---|---|
| Brief | Dictate with structured output, with 105B fallback on degraded responses | Reviewed locality, units, gas inspection, date, time and target. |
| Call | Voice Agents, campaigns, phone rental, Saaras, conversational 105B where available, Bulbul, language switching, interruption and End call | Separate vendor conversations. The phone agent owns the audio loop. |
| Negotiation | State-specific API tools | Exact amounts, same-slot confirmation and a permitted counter. See [agent prompts](voice/AGENT.md). |
| Review | Agent Analytics transcripts, recordings and Sarvam 105B extraction | Reconcile the vendor evidence with the live revision and flag contradictions. Store the dropped-price turn separately from the acceptance turn. |
| Quality | Voice Agents traces and analytics | Inspect recognition errors, interruptions, latency, retries and tool failures on test calls. |
| Invoice extension | Sarvam Document AI when a customer supplies a bill | Compare invoiced charges to the confirmed terms after service. Count realized savings only with a valid baseline. |

### Fast path and deployment

- The live tool handlers are synchronous in-memory decisions over at most five vendors. One independent call never waits for another. A normal negotiation uses opening, all-in, one comparison, a revised total and confirmation. A firm offer skips comparison. Keep speech synthesis, transcript reads, chat calls, media downloads and dashboard delivery outside these handlers.
- The current demo runs on loopback, keeps sessions for up to two hours and polls provider results every ten seconds. Restrict a local HTTPS tunnel to the two tool routes. A browser tab may poll the local app without delaying a call. Do not publish the entire local operator interface.
- For deployment, keep the UI and API in one always-on service close to the Sarvam workspace. Replace the process-local session and dial maps with pooled Postgres. Store one immutable job version, its vendor rows, quote revisions, opt-outs and an event outbox. Use one transaction per change, a unique dial reference and interaction binding, and compare-and-swap on revision. Save the exact decision for idempotent replay. Index the live offer query by request version, slot, confirmed status and total. Keep the offer read and counter reservation in the same transaction. Use the database clock for expiry.
- Replace per-run analytics scans with authenticated Sarvam campaign completion events plus one reconciliation sweep for missing results. Acknowledge a persisted event immediately. Let a background job in the same service perform transcript review, evidence extraction and receipt generation. Stream committed changes to the dashboard using SSE with a reconnect cursor. Add a separate worker only when measured queue lag warrants it. Keep consented evidence in private storage with expiry.
- For each real test run measure tool p50/p95, end of vendor speech to first agent audio, and the proportion of final amounts backed by the correct clips. Initial goals are under 100 ms p95 for the application tool round trip and under 1.5 seconds median for the spoken response. Benchmark three and five simultaneous calls before raising concurrency. Track Sarvam call and model quotas separately. [Voice Agents analytics](https://docs.sarvam.ai/voice-agents/monitor/agent-analytics/overview)
- Before public exposure implement operator authentication, shared spend limits, durable opt-out enforcement, customer isolation, and restart-safe persistence. Verify the signed event delivery mechanism separately from the API tool bearer credential. Keep all test numbers enrolled and cap automated attempts in the campaign.

## Money and evidence

Store integer paise. Compute totals from unit price × quantity plus mandatory extras and applicable tax, counting included items once. Unknown fees stay unknown. Keep a separately confirmed all-inclusive total and flag any disagreement with arithmetic. Require scope match, availability, valid terms, explicit confirmation, evidence and compliance with any ceiling for eligibility. Recheck expiry at click time.

**Illustrative test fixture** for a ₹1,200 ceiling, using the same service window.

| Vendor | Opening all-in | Final terms | Result |
|---|---:|---|---|
| A | ₹1,300 | ₹1,050 inclusive | #1 · ₹250 negotiated reduction |
| B | ₹1,150 | ₹950 + ₹150 travel, confirmed total ₹1,100 | #2 · ₹50 negotiated reduction |
| C | Unknown | ₹850 plus unspecified visit fee | Needs clarification |

Show **₹250 negotiated off A's opening** and **₹100 below the best comparable opening** (₹1,150 − ₹1,050). Keep the metrics separate. Use the same eligible cohort with verified opening and final totals for the comparison. With one pair show only that vendor's change. Show increases honestly and omit unsupported baselines. Budget headroom is a separate field. Label the result quoted until the vendor accepts, and reserve realized savings for an actual invoice. Track app cost per run separately using measured audio seconds, synthesized characters, token counts and provider charges. [Sarvam pricing](https://docs.sarvam.ai/api/getting-started/pricing)

## Proposed deployment contracts

| Record | Minimum persisted fields |
|---|---|
| Request | Owner, reviewed brief version, private constraints, authorization time, status, cancellation time |
| Vendor / attempt | Enrolment, opt-out, language, request, purpose, provider call ID, state, consent, timestamps, failure reason |
| Turn / evidence | Attempt, speaker, sequence, final text, start/end offset, private media key, deletion time |
| Quote revision | Attempt, scope version, price components, opening and final totals, slot, expiry, supporting turn IDs, confirmation and eligibility reasons |
| Booking | Request, approved revision, authorized details, idempotency key, state, acceptance evidence |
| Job / event | Unique operation ID, request, sequence, payload, lease, attempts and completion time |

- Create a draft via `POST /requests`. On `POST /requests/:id/start`, freeze the reviewed scope and enqueue one job per unique vendor in one transaction. Stream progress via `GET /requests/:id/events` with replay after reconnect. `POST /requests/:id/stop` cancels queued work and ends active calls.
- Bind provider calls to attempts using provider IDs and short-lived media credentials. Verify callback authenticity using the provider's supported method. Deduplicate events, reject invalid state transitions and reconcile uncertain outbound requests before retrying. A completed call alone says nothing about the quote.
- On `POST /requests/:id/bookings`, check owner and quote revision, lock the request and allow one pending or confirmed booking. Persist authorization and callback job together. Reuse the result on repeated clicks. Transition pending → confirmed only with matching vendor acceptance. Resolve rejection, changed terms or timeout visibly. Require a new click for a different vendor.
- UI screens are a brief review, live call cards, comparison with timestamped playback and booking receipt. Keep the selected revision stable if another offer arrives. Display partial results immediately. Show “No comparable quotes” when applicable.

See the [build timeline and progress tracker](../README.md#build-progress).

### Release checks

- Run three simultaneous sessions with different amounts and one interruption. Verify no crossed audio, prices or names. Measure end-of-speech to first audible response, with a proposed median target under 1.5 seconds. Log observed median and p95 with sample size.
- Test Hindi amounts, English switches, uncertain totals, conditional prices, tax included twice, per-unit pricing, a refusal, a dropped call and a booking price change. Every ranked price must match its clip in the demo set.
- Reject duplicate numbers, unapproved destinations, unauthorized playback and expired quotes. Confirm opt-out stops future contact. Simulate duplicate callbacks, two booking clicks and a worker restart during an outbound request. Verify at most one accepted booking.
- Record a 90-second walkthrough with a consenting test group. Show one brief, overlapping call times, a real counter, a cheaper-looking quote losing on fees, the winning clip and the vendor's booking response. Label any cuts and test participants. Include a reproducible setup, model call sites, test instructions and measured outcomes in the README.
