# Munim

**Ask once. Compare all-in vendor prices in your language.**

Munim is a voice-first web app for the Sarvam hackathon. Describe a purchase, add up to five Indian mobile numbers, and review what the AI will ask. Munim can negotiate a better price, collect quotes, or check availability. Each campaign shows who answered, what each vendor offered, and which prices have supporting evidence.

[Open the demo](https://munim-sarvam.onrender.com) · [Browse campaigns](https://munim-sarvam.onrender.com/campaigns) · [Run locally](#run-locally) · [Deploy](#deploy-to-render) · [Development timeline](#development-timeline)

> **Hackathon build complete · 29 December 2026**
>
> 10 Sarvam capabilities · 13 interface languages · 3 negotiation goals · 73 automated Node tests

> [!IMPORTANT]
> The public demo can spend real Sarvam credits and place real calls. Use **Practice negotiation** with a typed request to explore the flow without dialing. Only call people who have agreed to an AI call and recording. Campaign details and available conversations are public. Use sample data.

## Try a negotiation

> “I need 100 samosas in Pune tomorrow morning, including packing and delivery. Try for ₹1,000 and don’t go above ₹2,000.”

1. **Choose a contact mode.** **Call vendors** is the default. **Practice negotiation** creates three vendor rooms where you can enter replies yourself.
2. **Speak or type.** Include quantity, location, timing and budget in one request. Leave timing out for a flexible enquiry. Voice capture stops after a pause or when you tap Stop.
3. **Check the AI review.** Speech is transcribed and reviewed automatically. For typed phone requests, choose **Review with AI**. Verify the goal, vendor-facing message, target and ceiling. The example sets a ₹2,000 limit for the entire order.
4. **Add recipients.** Enter up to five Indian mobile numbers, or select contacts on supported devices. Check the full numbers on the form. Remove unwanted entries before submitting.
5. **Confirm the call.** Tick the permission box directly above the call button. Review the recipients and cost warning in the final confirmation. The server checks the connection and saves the initial report before dialing.
6. **Compare results.** Open **Campaigns**, choose a report, and inspect each conversation. Translate both speakers, compare quotes, run the deal analyser or export a CSV.

| Goal | What Munim asks for | When to choose it |
| --- | --- | --- |
| **Bargain** | An opening total, possible reductions, fees and a final readback | You want a better price within a ceiling |
| **Quote** | A comparable all-inclusive total without counteroffers | You are collecting supplier prices |
| **Availability** | Stock, capacity, delivery or a time slot | You need a yes or no before discussing price |

The AI infers the goal. You can change it before calling. Editing the request requires another review. Reviews expire after 30 minutes, at midnight in India, or after a server restart.

## Reading a campaign

Open [Campaigns](https://munim-sarvam.onrender.com/campaigns) for summaries and select a campaign for its own page at `/campaigns/<id>`. Reports include the request, dates, limits, recipients, attempt outcomes, durations, prices and verification details.

| Report field | How to interpret it |
| --- | --- |
| Outcome | Distinguishes answered calls, busy lines, no answer, voicemail, wrong numbers and other failures when evidence is available. A generic failure alone cannot establish a wrong number. |
| Opening | The first supported whole-order price. |
| Last recorded / closing | The most recent reported or closing amount. A number mentioned during bargaining may still be unconfirmed. |
| Verified offer | An all-inclusive price supported by the confirmation flow or corroborating vendor evidence. A verified price alone does not establish a booking. |
| Savings | Counted only when the agreement and price evidence pass the stricter confirmation checks. A missing amount stays unknown. |

**Example.** If a vendor opens at ₹2,400 and offers ₹1,900 including delivery, the potential reduction is ₹500. Munim only counts it as savings after the agreement checks pass. If delivery is still extra, compare the revised total first.

### Negotiation rules

- Prices are whole-order amounts in INR. The target and ceiling stay out of the vendor-facing job description. They may appear in the campaign report.
- Bargaining allows up to two counteroffers. Munim respects firm prices, refusals, withdrawals and opt-outs. The ceiling limits how high Munim can go.
- Another vendor’s price can be used anonymously only with explicit sharing permission and a matching, confirmed, unexpired offer.
- The opening language follows the campaign request where supported. The greeting identifies the AI and asks permission before discussing the job.
- Callback events, analytics and transcript review help recover missing prices in old and new campaigns. Trace-only evidence cannot establish agreement.

## Development timeline

All milestones below are complete for the hackathon build. Dates follow the repository’s commit history.

| Date | Completed milestone | What shipped |
| --- | --- | --- |
| 25 Dec 2026 | ✅ [Foundation](https://github.com/ajmalrafi/munim/commit/8ebee3930e4554dcba18630979f746be7f3f696b) | Initial app, negotiation logic and vendor-room workflow |
| 26 Dec 2026 | ✅ [Hosting and callbacks](https://github.com/ajmalrafi/munim/commit/eee3a0af2a2dff2c8998cb14ab460b3d89b2c1e2) | Docker and Render setup, HTTPS voice tools and callback authentication |
| 27 Dec 2026 | ✅ [Multi-vendor requests](https://github.com/ajmalrafi/munim/commit/e1da947b7ba93fb30b2b6794d6df73b46207d66f) | Unified request field, automatic goal detection, multiple numbers and phone contacts |
| 27 Dec 2026 | ✅ [Campaign history](https://github.com/ajmalrafi/munim/commit/ba8eebb0337c403af6d7aae81cd0f5b541235ebd) | Supabase reports, dedicated campaign pages, masked numbers, conversation retrieval and persistent price recovery |
| 27 Dec 2026 | ✅ [Negotiation quality](https://github.com/ajmalrafi/munim/commit/928080636382ab590de433d722678c3888b4dbf9) | Multilingual openings, callback and silence handling, mandatory AI review and stronger offer verification |
| 28 Dec 2026 | ✅ [Public demo](https://github.com/ajmalrafi/munim/commit/e41839692614684858606e51b0b6b7b3373dd966) | Public AI tools, voice creation, calling, historical translation and deal analysis, with owner-only voice deletion |
| 28 Dec 2026 | ✅ [Form and consent](https://github.com/ajmalrafi/munim/commit/927a36f1a7496f886081da38f202716e892cbed1) | Compact desktop layout, responsive mobile form, editable recipient list and automatic preflight checks |
| 29 Dec 2026 | ✅ [Voice Studio](https://github.com/ajmalrafi/munim/commit/f051cb0b850d7c915a7d125e4bd47e8e70ed13ce) | Fixed saved-voice retrieval, nested creation responses, multipart preview requests and visible playback controls |

## How the app works

```mermaid
flowchart TD
    UI["Browser or installed PWA"] -->|"Request, contacts and consent"| API["Munim Node.js server"]
    API -->|"Speech, documents, review and analysis"| AI["Sarvam model APIs"]
    API -->|"Direct calls or campaign cohort"| VA["Sarvam Voice Agents"]
    VA <-->|"Conversation"| V["Up to five vendors"]
    VA -->|"Authenticated quote callbacks"| API
    API -->|"Attempts, traces and transcripts"| VA
    API -->|"Campaign reports"| DB[("Supabase or local history")]
    API -->|"Results and translations"| UI
```

The frontend uses HTML, CSS and JavaScript. The backend uses Node.js built-ins with no runtime npm dependencies. The PWA caches the application shell. Calls, AI tools and remote reports require connectivity.

### Ten Sarvam capabilities

| Service | Role |
| --- | --- |
| Dictate | Transcribes spoken requests, including mixed-language speech and numbers |
| Saaras | Provides fallback transcription and speech recognition for live browser rooms |
| Sarvam 105B | Extracts the structured brief, interprets replies and audits quote evidence |
| Sarvam Prism | Assesses bargaining flexibility, firm prices and hidden-fee risk in browser negotiations |
| Mayura / Sarvam Translate | Translates both sides of a conversation and supports regional subtitles |
| Bulbul | Generates built-in Shubh and Priya voice previews and browser-room speech |
| Document AI + Clef | Extracts totals and line items from bills or quotes and checks image legibility |
| Token Factory | Powers selectable deal-analysis models alongside Sarvam 105B |
| Content Studio | Creates, lists and previews saved voices |
| Voice Agents | Handles outbound conversations, quote callbacks and call analytics |

**Languages.** The interface supports English, Hindi, Bengali, Gujarati, Kannada, Malayalam, Marathi, Odia, Punjabi, Tamil, Telugu, Urdu and Assamese. Speech recognition supports up to 23 languages. Translation, speech output and telephone greetings have their own language coverage.

**Voice Studio.** Open Settings to record or upload a clean 10–15 second single-speaker sample, up to 5 MB. Confirm permission before cloning. A shared voice can be used by other visitors to generate speech. Use **Refresh** before retrying an uncertain upload. **Preview** generates a clip with playback controls. The hosted telephone agent has its own voice configuration.

**Bill comparison.** Attach a PDF or image under Sarvam Powerups. Review extracted items, fees and totals before using the invoice as a benchmark. The deal analyser compares the available evidence and flags risks. You can revisit past campaigns without calling the vendors again.

## Run locally

Use Node.js 22 for parity with the Docker image. The package declares Node.js 18.18 or later. Git is needed for the repository checks.

```sh
git clone https://github.com/ajmalrafi/munim.git
cd munim
npm start
```

Open [localhost:4173](http://127.0.0.1:4173), choose **Practice negotiation**, and type a sample request. No API key is required for manual practice. Run `npm run dev` for automatic server restarts during development.

To enable integrations, copy [`.env.example`](.env.example) to `.env` and restart the server. Use `Copy-Item .env.example .env` in PowerShell or `cp .env.example .env` on macOS and Linux. Keep `VOICE_ENABLE_CALLS=false` until the intended recipients have consented. Never commit the populated file.

### Configuration

| Variables | Purpose |
| --- | --- |
| `SARVAM_API_KEY` | Speech, review, translation, document extraction, voice creation and AI analysis |
| `MUNIM_ADMIN_PASSWORD` | Owner access at `/signin` with username `munim`. Use a unique password of at least 20 characters. |
| `MUNIM_PUBLIC_CALLS` | Enables public AI features, practice and access to the call workflow. The Render Blueprint sets this to `true`. |
| `VOICE_ENABLE_CALLS` | Separate switch for real dialing. Render requires explicit `true`. Set `false` locally to disable calls. |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | Server-side campaign storage on Render. Apply the [database schema](docs/campaign-history.sql) first. |
| `VOICE_KEY`, `VOICE_ORG`, `VOICE_WORKSPACE` | Voice Agents credentials and workspace. The model key is the fallback when no separate voice key is set. |
| `VOICE_AGENT`, `VOICE_AGENT_VERSION` | Hosted agent and committed numeric version. The Munim demo uses version **4**. Use your own published version for a separate deployment. |
| `VOICE_DIAL_MODE` | `single` submits one outbound per vendor in one report. `campaign` uses a scheduled cohort and requires `VOICE_CAMPAIGN`. |
| `VOICE_CONNECTION_ID`, `VOICE_CALLER_NUMBER` | Rented outbound line for direct calls. Recipients are entered on the form. |
| `VOICE_TOOL_SECRET` | Shared callback credential of at least 32 characters. Keep it out of URLs and client code. |
| `VOICE_CALLBACK_PORT`, `VOICE_CALLBACK_ORIGIN` | Local HTTPS tunnel setup only. Render uses its service hostname and port. |
| `VOICE_TEST_NUMBERS` | Optional saved shortcuts for the owner. Public visitors supply their own numbers. |

### Public access and data handling

| On Render | What visitors can do |
| --- | --- |
| Public access off | Browse masked reports, available conversations and voice names |
| Public access on, dialing off | Also use metered AI services, practice rooms, voice cloning, previews, translation and deal analysis |
| Both switches on | Also submit real calls to entered numbers after review and confirmation |
| Owner signed in | Manage shared voices, including deletion, and use configured owner features |

The permission checkbox is a user declaration. It does not verify phone ownership. Monitor credits when public access is enabled. Switch off **both** public access and dialing after a demo if you want read-only guest access.

The entry form displays full numbers. Stored campaign reports contain recipient numbers, request details, limits, attempt metadata and prices. Public reports mask the first six subscriber digits of Indian mobiles. Free text can still contain sensitive information.

Munim retrieves conversations from Sarvam on demand and offers transcript viewing and translation. It does not save full transcripts or call audio in campaign history. Sarvam may retain recordings separately. The website has no call-recording player.

## Deploy to Render

1. Follow the [Render guide](docs/RENDER.md) and configure the [Blueprint](render.yaml). The project uses a single Docker web service in Singapore with `/health` as the health check.
2. Configure Supabase and the server secrets. Local history uses the ignored `.munim-history/` folder when Supabase is absent.
3. Bind the hosted agent’s two authenticated POST tools to `/voice/record_quote` and `/voice/get_lowest_live_quote`. Use the [tool contract](docs/voice/tools.openapi.json) and [agent guide](docs/voice/AGENT.md).
4. Deploy the intended commit and run the check below from the matching checkout. It verifies public assets, access settings and signed callbacks using disposable references. It does not dial or run inference.
5. Confirm the hosted agent’s saved credentials separately. Enable paid calls only after checking the configuration and reviewing the [first-call guide](docs/voice/FIRST-CALL.md).

```sh
npm run check:render -- https://munim-sarvam.onrender.com
```

**Branches.** `main` contains the completed project. The Render Blueprint tracks `render-ready` with automatic deployment disabled. A push to `main` runs GitHub Actions. The deployment workflow publishes a container after verification and can invoke a configured Render deploy hook. Check the deployed revision in Render.

**Operations.** Active rooms, reviews and callback references live in memory on one server. Avoid restarts during calls. Saved reports persist in Supabase. The server checks both callbacks and writes the initial report before submitting an outbound call.

For a local container without outbound calling, run the following commands.

```sh
docker build -t munim .
docker run --rm -p 127.0.0.1:4173:4173 -e VOICE_ENABLE_CALLS=false munim
```

## Tests and verification

The completed build passed **73 Node tests** with simulated provider responses. These tests check application behavior without asserting that every paid service has been exercised live.

| Command | Coverage and cost |
| --- | --- |
| `npm run test:ci` | JavaScript syntax, negotiation rules, campaign reports, recovery, permissions, mocked speech and voice APIs. No paid calls. |
| `npm run check:secrets` | Scans Git history for possible credentials |
| `npm run test:browser` | Optional Playwright and Chromium checks with simulated audio. See the [test setup](.github/actions/browser-test/action.yml). |
| `npm run check:render -- <url>` | Deployment and callback verification without phone calls |
| `npm run voice:ids` | Read-only campaign lookup for a configured workspace |
| `npm run check:sarvam`, `npm run check:rooms` | **Metered** live service checks. Run only when you intend to use credits. |

## Repository guide

| Path | Contents |
| --- | --- |
| [public/](public/) | Responsive form, campaign pages, Voice Studio, PWA assets and translations |
| [src/server.js](src/server.js) | HTTP routes, guest and owner permissions, sessions and call preflight |
| [src/quotes/](src/quotes/) | Negotiation policy, evidence checks and receipts |
| [src/sarvam/](src/sarvam/) | Model clients, greetings, outbound calls and authenticated tools |
| [src/history.js](src/history.js) · [src/price-recovery.js](src/price-recovery.js) | Report persistence and missing-price recovery |
| [tests/](tests/) · [scripts/](scripts/) | Test fixtures, integration checks and deployment utilities |
| [docs/architecture.md](docs/architecture.md) · [docs/voice/](docs/voice/) | System design, agent instructions and webhook contracts |
| [munim-voice-hooks/](munim-voice-hooks/) | Optional separate webhook relay for alternate setups |
| [.github/workflows/](.github/workflows/) | CI, container publishing and secret checks |
