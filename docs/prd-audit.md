# Munim AI · Pre-build audit of the reference PRD

**Decision: revise before implementation.** Keep Munim as the only spoken, displayed and submitted name. Select Resolution 03, Save More Money. Use one wet-service template, three consenting test vendors, Hindi/Hinglish, one Kankarbagh job and a customer decision. This audit describes the existing repo and proposed acceptance criteria. No phone calls were placed.

## 1. What can break the demo

| Priority | Finding | Acceptance criterion |
|---|---|---|
| P0 | The brief says “budget around 1500” for two split ACs. A per-unit target would double the intended price. The PRD also conflates gas inspection with gas refill. | Show two split units, indoor + outdoor wet service, pressure check included, refill excluded, total target ₹1,500, ceiling unset. Ask for missing locality, date or window. Review once before launch. |
| P0 | The browser start form sends brief and live. The phone branch requires phone=true and approved=true as well. The campaign adapter uses the first N configured test contacts. | Show distinct browser, phone and replay modes. Display the masked roster, reviewed scope and exact dial count. Submit approved contacts once. A cohort submission is queued until individual attempts are observed. |
| P0 | SARVAM_API_KEY, workspace campaign settings and the webhook secret were unavailable to the local runtime during audit. | Complete KYC, rent an outbound Sarvam number, attach it to a group, verify credits and active campaign. Use a test call to check interaction ID, revision type, language switching and both HTTPS tool results. Prove three overlapping calls with attempt timestamps. [Sarvam phone setup](https://docs.sarvam.ai/voice-agents/deploy/telephony/rent-from-sarvam) · [Campaigns](https://docs.sarvam.ai/voice-agents/deploy/campaigns/create-campaign) |
| P0 | A normal thank-you after agreement can invalidate every phone quote. src/quotes/receipt.js currently requires the last transcript turn to belong to the vendor. The agent explicitly gives a closing line and asks a separate sharing question. | Attach evidence to the vendor’s price acceptance immediately after the last complete readback. Ignore separate sharing answers and sign-off. A later correction or withdrawal invalidates the agreement. Test yes → no sharing → thanks and yes → extra GST → goodbye. |
| P0 | A call with no live tool state can be ranked from model extraction alone. A transcript can also finish before a late or failed tool write. | Require matching interaction, confirmed revision, INR amount, scope, slot, explicit yes and evidence for verified ranking. Show conflicts and missing facts in review. Expire at the earliest agreed deadline or service start. |
| P0 | Campaign analytics currently skips attempts with no end time. Unconnected attempts may have a null end time. This can leave Busy or No answer stuck on Dialing. | Process terminal and retryable failures with attempt ID, connectivity and next action, including null end time. Suppress duplicate deliveries and older revisions. Simulate a busy first try and a later successful retry. [Campaign payload](https://docs.sarvam.ai/api-reference/campaigns/webhook-payload) |
| P0 | The PRD promises live translated transcripts with only quote tool calls and a completion event. SSE delivers only the events the backend receives. | Ship live milestones from tool events. Show transcript availability separately. A tool can request the transcript so far on invocation. Validate a dedicated turn source before promising continuous subtitles. [API tool context](https://docs.sarvam.ai/voice-agents/build/tools/https-tool) |
| P0 | Phone recordings are available as whole-call downloads. Price-drop evidence is currently a transcript index. Phone turns lack reliable audio offsets. | Play the actual vendor offer and preceding question from time-aligned evidence. Keep a second clip for the readback and agreement. For failed alignment show transcript or full recording with an explicit label. [Recording API](https://docs.sarvam.ai/voice-agents/api/analytics/recordings) |
| P0 | The “100% deterministic” target depends on real people and carrier timing. Tests and replay are scheduled on the last day. | Prepare an explicitly labelled consented replay and a seeded rehearsal by day two. Test both with network off. Replay must make zero campaign and booking requests. Run the five adversarial personas before the final rehearsal. [Agent tests](https://docs.sarvam.ai/voice-agents/build/tests) |

## 2. Resolve the negotiation contradictions

Use Discover → Probe → Counter → Exit. Follow the [existing state prompts](voice/AGENT.md) and [tool schemas](voice/tools.openapi.json) as the baseline.

- Keep the ceiling private. For the strict “never reveal target” rule, remove numerical target counters in both prompt and policy. A private target can end bargaining or trigger a best-rate question. If numerical counters are desired, create a separate customer-approved offer field. The current ask_target action can speak the target.
- A single explicit “fixed rate” ends bargaining. Read back the terms once. A request to stop ends the conversation immediately. Never treat a fixed rate as authorization to book. No automatic retries after refusal or opt-out. Set the same 120-second call limit and two-counter maximum on the agent and server.
- Match only the same immutable request, all units and inclusions, same date and appointment, different vendor, explicit anonymous sharing permission and a current confirmed price. Respect opt-outs and disputes. Never use a bill, model inference, buyer target or unconfirmed opening as another vendor’s offer.
- Parallelism creates a race. If all three reach Counter together, no reference may exist yet. Do not wait. For the demo have one tester provide a firm, complete total quickly and explicitly allow anonymous sharing. A second vendor asks about scope before pricing. Test the no-reference case too.
- Quote agreed means a nonbinding, expiring rate. Booking requires an additional owner action and vendor acceptance. Rename the P2 control “Request booking” with pending, accepted, changed and declined outcomes. Fifteen seconds is a goal for the callback, never a guarantee. Browser acceptance exists, phone booking is pending.

## 3. Correct the money model

All amounts cover every requested unit, at the same site, for the same service, tax and time terms. Store the headline, first comparable all-in amount and final confirmed all-in amount separately. Each fee needs a type, amount or unknown, included/extra/waived/conditional status and source turn. An unknown mandatory fee disqualifies a quote. Do not automatically add a discretionary gas refill, repair or part.

| Test vendor | Headline | Initial all-in | Final all-in | Result |
|---|---:|---:|---:|---|
| A | ₹1,400 | ₹1,700 including ₹300 travel | ₹1,500 | Eligible. ₹200 negotiated reduction. |
| B | ₹1,600 | ₹1,600 | ₹1,450 | Winner. ₹150 negotiated reduction. |
| C | ₹1,200 | Unknown GST | Unknown | Needs clarification. |

Show B at ₹1,450. B reduced its comparable quote by ₹150. The best comparable opening was ₹1,600, so Munim beat it by ₹150. These are two views of the same outcome. Never sum them or aggregate reductions across mutually exclusive vendors. A ₹1,500 budget leaves ₹50 headroom. An increase must remain visible. If no comparable baseline exists, omit savings. Realized savings require a matching invoice and defensible baseline.

Use 105B for evidence-backed facts and deterministic code for totals, ranking and deltas. A vendor correcting a misheard number is a correction, not a discount. Preserve the original utterance, corrected value and evidence.

## 4. Contract and deployment edits

Keep one Node app and hosted Voice Agents with a number rented through Sarvam. Keep the current browser adapter for rehearsal. During calls, authenticate, validate, read or write the quote and return the policy action. Keep models for evaluation, video, storage and translation off the synchronous tool path. Replace the in-memory map with durable revisions and event storage before scaling to multiple instances. [Current architecture](architecture.md)

| Existing contract | PRD decision |
|---|---|
| POST /brief and /start | Reuse them. Freeze the reviewed job version and enforce idempotency on launch. Return a stable campaign handle, independent of owner credentials. |
| POST /voice/record_quote | Keep opening, all_in, confirmed, void and opt_out. Declined or unavailable is a call disposition. Keep opaque dial and interaction bindings, revision, firmness, time and sharing permission. |
| POST /voice/get_lowest_live_quote | Backend chooses a permitted action. Return anonymous amount only for match or a separately authorized counter. Keep the 50 ms goal as a measured p95 target. |
| Proposed /webhooks/call-ended | Configure a stored and signed campaign webhook. Authenticate the raw payload, deduplicate by attempt, persist and acknowledge. Separate agent end hooks from campaign results. Fetch recordings by interaction ID. Reconcile missed events via analytics. [Webhook](https://docs.sarvam.ai/api-reference/campaigns/webhook-payload) · [Transcript](https://docs.sarvam.ai/voice-agents/api/analytics/transcripts) |
| Dashboard and persistence | Start with existing browser polling. Campaign state is in memory and analytics polls every ten seconds. Use SSE with sequence and replay after adding a durable event source. Keep only owner-authorized, expiring evidence links. Never expose full vendor numbers in public receipts. |

Separate call state from quote validity and booking. Add request, vendor, attempt, interaction, revision, decision timestamps, quote expiry, earliest_slot_ist as ISO with offset, confirmed window, evidence turn IDs, media start/end offsets, consent and share permissions. The proposed VendorQuote omits several of these. Treat model-extracted facts as proposals until evidence checks pass.

## 5. Sarvam product audit

| Feature | Recommendation |
|---|---|
| Dictate | Keep. The sample is supported through structured output. Review Dictate's output and fallback. Confirm model pin and account access in a live test. [Version pinning](https://docs.sarvam.ai/api/api-guides-tutorials/dictate/how-to/pin-model-version) |
| Voice Agents, Saaras, Bulbul, Sarvam 105B | Use Sarvam-hosted call audio, interruptions and language switching. Voice Agents dynamically routes the LLM. Verify the configured voice in the workspace. Track direct browser API use separately from managed dependencies. [Voice models](https://docs.sarvam.ai/voice-agents/build/models) |
| Prism | Classify explicit evidence as extra fee, firm, conditional or unclear. Never claim a vendor’s hidden floor or predict a bluff from a confidence value. Benchmark before advertising a latency. [Decision API](https://docs.sarvam.ai/api/token-factory/models/sarvam-prism) |
| Document AI | Optional after P0. Test one consented invoice or screenshot via field extraction. Require user review of date, quantity, service, amount and included fees. Use a historical reference label. [Document AI](https://docs.sarvam.ai/doc-ai/getting-started/overview) |
| Mayura | Translate verified transcript excerpts after the call first. Preserve original amounts, source turns and audio. [Mayura](https://docs.sarvam.ai/api/api-guides-tutorials/models/mayura) |

## 6. Release gates

- **Dec 25** — confirm registration, number rental and account concurrency. Run one authorized phone test against both tools. If provisioning is delayed, label the browser demo clearly.
- **Dec 26** — three rooms, consent, changed fees, price proof and explicit sharing. Prepare the replay fixture. Test a call with no lower peer.
- **Dec 27** — verify three overlapping test calls, correct fee and slot ranking, and exact price-drop playback. Reconcile a late event and a duplicate.
- **Dec 28** — run five Voice Agents simulations, deploy the demo, capture one consented recording and rehearse replay offline. Only add a product extension when the core loop passes.
- **Dec 29** — rehearse a 120-second walkthrough and submit early. Review counts for 90% and the leaderboard 10%. The cutoff is 00:00 IST Dec 30. [Hackathon FAQ](https://www.sarvam.ai/year-end-hackathon/faq) · [Official scoring](https://www.sarvam.ai/year-end-hackathon)

Measure intake from end of speech to editable draft, launch from reviewed click to campaign acceptance, and voice latency from vendor end of speech to first audible response. Record p50/p95 and sample size separately. A ten-second recording leaves five seconds for everything else under a 15-second end-to-end target. Keep user review time visible. For a three-call run capped at 120 seconds each, published pay-as-you-go agent plus Sarvam telephony rates give ₹23.40 before GST. Ten such runs plus a ₹59 number equal ₹293 before GST, other model calls, tests and retries. Check actual credit eligibility and balances in the workspace. [Rates](https://docs.sarvam.ai/voice-agents/pricing)
