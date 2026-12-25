# Munim · Negotiate AC service quotes by voice

Munim takes one reviewed service brief, negotiates with multiple vendors in parallel and ranks comparable, all-inclusive quotes. The first demo covers split AC wet servicing in Hindi and Hinglish. The customer chooses whether to proceed.

**Current status** · Three browser rooms work locally. The Sarvam outbound campaign adapter and two negotiation tools are implemented. The dashboard currently starts browser rooms only. A live phone run still needs the launch controls, workspace setup and an end-to-end test.

[Architecture](docs/architecture.md) · [Build audit](docs/prd-audit.md) · [Agent prompts](docs/voice/AGENT.md) · [Tool contracts](docs/voice/tools.openapi.json)

## How calling works

| Mode | Who answers | How to try it |
|---|---|---|
| Rehearsal | Testers in browser tabs | Choose Rehearsal. Enter structured offers without an API key. |
| Live browser | Testers in browser tabs | Choose Live with a Sarvam model key. Speak or type a reply in each room. |
| Outbound phone | Consenting test vendors on their phones | The server can submit a cohort to a configured Sarvam Voice Agents campaign. The phone launch UI and live verification are pending. |

### Outbound phone sequence

1. **Review the job.** Dictate turns speech into an editable brief. Confirm the number of ACs, scope, locality, service date, IST window and total budget. The planned launch screen must show the selected test contacts and ask for approval.
2. **Submit once.** The phone path in [server.js](src/server.js) requires live mode, phone mode and approval. It selects the first three to five configured numbers. [campaign.js](src/sarvam/campaign.js) sends one cohort with a shared job scope and a distinct dial reference per contact. The customer's private ceiling stays on the server.
3. **Dial in parallel.** Sarvam uses the rented outbound number and the campaign's dialing rate, available lines and concurrency. Cohort acceptance means queued. Verify overlapping conversations from call timestamps. Sarvam controls busy and unanswered retries. Keep automatic retries off for initial tests.
4. **Negotiate independently.** Munim discloses its AI role and asks for permission, gets an opening price, probes for fees and a slot, makes at most two counters, then reads back the full offer. A firm price skips bargaining. Quote collection gives no authority to book.
5. **Compare in real time.** `record_quote` saves terms and revisions. `get_lowest_live_quote` checks for a current, confirmed, shareable offer from another vendor on the same job and slot. When none qualifies, the agent continues without waiting. [Negotiation rules](src/sarvam/tools.js)
6. **Review the result.** The server polls Sarvam analytics every ten seconds, matches attempts by campaign, cohort and vendor, and retrieves connected transcripts. Sarvam 105B extracts prices, charges and timing. Check the agreement against the readback before treating it as verified. The browser polls Munim once per second. [Receipt logic](src/quotes/receipt.js)

Closing or clearing the dashboard can leave submitted calls running. Manage phone campaigns in Sarvam Voice Agents. After a submission timeout, check the campaign before retrying to avoid duplicate dials.

## Build progress

Checked items have local implementation or test evidence. Open items are release gates.

- [x] Reviewable AC brief, private price limit and three independent browser rooms.
- [x] Four-state phone prompts, fee checks, bounded counters and authenticated quote tools.
- [x] Local tests for quote sharing, duplicate tool delivery, price limits and booking decisions.
- [x] Browser rehearsal with separate vendor acceptance and a synthetic microphone test using stub provider responses.
- [ ] **Next — launch one approved phone test.** Wire the phone selector and consent control to Start, show masked contacts and verify each HTTPS tool in the Sarvam dashboard.
- [ ] Handle busy and unanswered attempts with missing end times. Verify agreement even when Munim speaks last. Require matching tool and transcript evidence for ranked phone quotes.
- [ ] Prove three overlapping calls, a permitted price match, fee-inclusive ranking and playback of the vendor's actual price reduction.
- [ ] Capture a consented, clearly labelled replay that works offline and cannot dial or book.
- [ ] Verify hosted access, durable session state, contact suppression and recording expiry before a public deployment.

## Hackathon timeline · December 2026

| IST date | Milestone | Evidence to keep |
|---|---|---|
| Dec 25 | Provision a Sarvam number and validate one approved test call | Interaction ID and successful responses from both tools |
| Dec 26 | Rehearse three rooms and prepare the offline fallback | One shared quote, one withheld quote and replay with the network disabled |
| Dec 27 | Run three phone negotiations together | Overlapping timestamps, fee correction, winning receipt and price-drop audio |
| Dec 28 | Run the five vendor test scenarios and rehearse the hosted demo | Results for fixed price, extra fees, noise, impatience and code-switching |
| Dec 29 | Record the two-minute walkthrough and submit early | Public repo, setup instructions, demo link, video and submission receipt |

The cutoff is **00:00 IST on Dec 30**, immediately after Dec 29. Commit meaningful progress each build day and log leaderboard updates separately from the final submission. [Official hackathon FAQ](https://www.sarvam.ai/year-end-hackathon/faq)

## Run locally

Run `npm run prepare` once per clone to enable the pre-commit and pre-push checks. Keep every `.env` file local, including example files. Use the environment variable names below as the setup reference. Run `npm run check:secrets` to scan all local Git refs before sharing a branch.

Use Node 22.14+ and desktop Edge or Chrome. The application uses Node built-ins and browser APIs.

1. Save `SARVAM_API_KEY=your_key` in a file named `.env` in the project root beside `package.json`. The variable can also come from the environment. Refresh the setup page after adding the file. Keep it private.
2. Run `npm start` from the project directory. In PowerShell you can also run `node src/server.js`.
3. Open [Munim](http://127.0.0.1:4173). Choose Live for Sarvam-powered browser voice. Rehearsal works without a key and uses manual structured replies. New rooms keep the selected mode for their entire session.
4. To check credentials and all three services, run `npm run check:sarvam`. It uses API credits to synthesize a fixed Hindi quote, transcribe it and check the extracted price. No customer information is needed.

## Configure outbound calling

1. In Sarvam Voice Agents, complete KYC, rent an outbound number, assign it to a group and configure the agent version and campaign. [Number setup](https://docs.sarvam.ai/voice-agents/deploy/telephony/rent-from-sarvam) · [Campaign setup](https://docs.sarvam.ai/voice-agents/deploy/campaigns/create-campaign)
2. Set the following server-side values in `.env` alongside `SARVAM_API_KEY`. Keep credentials and real contact lists private.

   | Variable | Value |
   |---|---|
   | `VOICE_KEY` | Voice Agents workspace API key |
   | `VOICE_ORG`, `VOICE_WORKSPACE` | Organization and workspace IDs |
   | `VOICE_AGENT`, `VOICE_CAMPAIGN` | Agent and active campaign IDs |
   | `VOICE_TEST_NUMBERS` | Three to five unique, consenting Indian test mobiles, comma-separated, each in +91 followed by ten digits |
   | `VOICE_TOOL_SECRET` | Separate random secret of at least 32 characters, also saved in the agent's Bearer auth credential |

3. Restart the server. Follow the [agent guide](docs/voice/AGENT.md) to configure the campaign variables and expose only the two authenticated POST routes over HTTPS. Test `/voice/record_quote` and `/voice/get_lowest_live_quote` with synthetic data before dialing.

## Rehearse three parallel browser conversations

- Use fictional data. Edit the prefilled brief or click Speak brief, speak and stop. Review all fields. Try “कल इंदिरानगर में सुबह दस से दोपहर एक के बीच एक split AC की wet service चाहिए। Target एक हज़ार, limit बारह सौ।”
- Create the rooms. Keep the dashboard open and launch each vendor link in its own tab on this computer. These are private role links. Anyone with the customer link has access to all rooms and recordings.
- Each tester joins after consent. Allow microphone access, use headphones and alternate Speak reply and Stop & send, up to 24 seconds per turn. Use Hear Munim if autoplay is blocked. Live text also goes through Sarvam. One person can rotate among tabs, submitting a turn in one while another processes.
- Test the default ₹1,000 target and ₹1,200 limit. Have the first vendor open at ₹1,300, then say “एक हज़ार पचास final है, सब शामिल है।” Have the second open at ₹1,150 and settle at ₹1,100. Have the third say “आठ सौ पचास, travel extra” and then give a fixed ₹1,250 total. Confirm each full readback with a short “हाँ”. In rehearsal tick firm price for each final amount.
- Expect ₹1,050 first, ₹250 off its own opening and ₹100 below the best comparable opening. The third quote exceeds the limit. Open the transcript and play the recorded turns. A typed confirmation has text evidence.
- Confirm one quote on the dashboard. The chosen room must accept the same terms to finish the booking. A decline lets the customer choose another quote. This is a test booking with a browser participant. No phone or payment connection is required.

## Project layout

| Directory | Contents |
|---|---|
| [src/](src/) | HTTP server and session management |
| [src/quotes/](src/quotes/) | Negotiation rules, quote verification and receipts |
| [src/sarvam/](src/sarvam/) | Model client, campaign adapter and live negotiation tools |
| [public/](public/) | Browser UI, styles and microphone capture |
| [tests/](tests/) | Node unit tests, browser smoke test and voice fixtures |
| [scripts/](scripts/) | Live Sarvam credential and model check |
| [docs/](docs/) | Architecture, PRD audit, voice prompts and API contracts |

## Implementation and tests

The Node process serves static pages, isolates owner and vendor sessions and runs concurrent requests. The browser polls once per second and records push-to-talk WAV clips. [sarvam.js](src/sarvam/models.js) calls [Saaras](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/rest-api), [Sarvam chat](https://docs.sarvam.ai/api/token-factory/chat-completions) and [Bulbul](https://docs.sarvam.ai/api-reference/text-to-speech/convert). The model extracts facts. [policy.js](src/quotes/policy.js) controls counters, readbacks, evidence, ranking eligibility and booking. The browser calculates comparison deltas from eligible pairs. Whole rupee quotes only. No open-ended charges qualify. Keep the server on loopback. Session state and recordings use process memory and expire after two hours or restart. End & clear deletes a request immediately from the server. Server cleanup does not control Sarvam's retention.

Run `npm test` for negotiation and booking rules. With Python Playwright and Microsoft Edge installed, run `npm run test:browser`. It starts an isolated server on port 4174, checks simultaneous rooms, booking and voice with a synthetic microphone and stub provider responses. The browser test uses synthetic responses. The credential check and ordinary Live browser sessions use the actual provider.
