# Munim

**Voice-first vendor negotiation and quote-comparison agent powered by Sarvam AI.**

Munim is a zero-dependency Node.js web app (installable PWA in 13 Indian languages) that turns a single spoken or typed request into parallel vendor enquiries. It checks for hidden fees, protects your private budget limit, respects firm prices, audits transcripts, and compares verified all-inclusive quotes in INR so you can save money without endless phone tag.

## Highlights

Every phone campaign requires a Sarvam AI review. Voice input is reviewed after transcription. For typed input, select **Review with AI** when the request is ready. Check the vendor message, goal and private limits, then confirm dialing separately. Editing the request requires another review. Changing the goal or selecting additional contacts reuses the current review. Reviews expire after 30 minutes, at midnight in India or when the server restarts. Typed practice remains available without AI.

- **Ask once, three goals:** Switch between **Bargain** (negotiate a lower total), **Quote** (collect comparable quotes without haggling), and **Availability** (stock, delivery, or capability checks only).
- **Two contact modes in the UI:**
  - **Call vendors:** Outbound calling to up to 5 Indian mobile numbers via Sarvam Voice Agents (`single` direct-call mode or `campaign` cohort mode), with a consent checklist, setup verification, and persistent campaign reports.
  - **Practice negotiation:** Create 3 local vendor rooms (`Vendor A`, `Vendor B`, `Vendor C`) to rehearse negotiations with manual replies and zero phone calls. *(The backend also supports live Sarvam-powered browser vendor rooms via `POST /start` with `live: true` and `phone: false`, exercised by `npm run check:rooms`.)*
- **Bill anchoring & AI deal advice:** Upload a PDF/image invoice, rate card, or quote screenshot to anchor negotiations with historical pricing, then compare offers with selectable open-weight Token Factory LLMs.
- **Campaign history & recovery:** Open the **Campaigns** dialog to browse and filter saved runs, then drill into `/campaigns/<id>` for per-vendor status, CSV export, on-demand Sarvam transcript fetch/translation, and post-campaign deal analysis.
- **Multilingual PWA:** 13 interface languages (`English`, `हिन्दी`, `বাংলা`, `తెలుగు`, `मराठी`, `தமிழ்`, `اردو`, `ગુજરાતી`, `ಕನ್ನಡ`, `മലയാളം`, `ਪੰਜਾਬੀ`, `ଓଡ଼ିଆ`, `অসমীয়া`) via `public/locales/*.json`, plus a service worker (`public/sw.js`) and web manifest.

## Sarvam AI Stack

Munim integrates 10 Sarvam AI capabilities directly from `src/sarvam/models.js`, `src/sarvam/campaign.js`, and `src/sarvam/tools.js`:

| # | Service | Model / Endpoint | Role in Munim |
| --- | --- | --- | --- |
| 1 | **Dictate** | `dictate-v1` (`POST /v2/dictate`) | Clean voice-to-brief intake with punctuation, digit formatting, and `codemix` Hinglish support. Falls back to Saaras v4 if unavailable. |
| 2 | **Saaras** | `saaras:v4` (`POST /speech-to-text`) | 23-language speech-to-text for voice replies and intake fallback. |
| 3 | **Sarvam 105B** | `sarvam-105b` (`POST /v2/chat/completions`) | Structured brief extraction, multilingual vendor reply parsing, and post-call quote audit (retries truncated responses with `sarvam-105b-conversations`). |
| 4 | **Sarvam Prism** | `sarvam-prism` (`POST /v2/systemone`) | Decisions API scoring `will_budge`, `hidden_fee_risk`, and vendor `stance` to probe hidden fees early and stop pushing at hard floors. |
| 5 | **Mayura / Translate** | `mayura:v1`, `sarvam-translate:v1`, `/text-lid`, `/transliterate` | Language detection, live regional subtitles, and optional Romanized transliteration. |
| 6 | **Bulbul** | `bulbul:v3` (`POST /text-to-speech`) | Built-in Indian-language agent speech (`Shubh`, `Priya`) across 11 languages at 24 kHz WAV. |
| 7 | **Document AI + Clef** | `sarvam-vision-v1` (`/doc-ai/v1/job/*`) + `clef` (`/v2/systemone`) | Extracts vendor name, totals, fees, and line items from PDF/image bills and checks image legibility/rupee totals for price anchoring. |
| 8 | **Token Factory** | `gemma4`, `deepseekv4.1-flash-1017`, `qwen38-27b`, `glm5.3-flash` | Selectable open-weight Deal Advisor LLMs (alongside `sarvam-105b`) comparing eligible quotes, hidden fees, Prism signals, and bill anchors. |
| 9 | **Content Studio** | `/voices`, `/voices/create`, `/voices/clone`, `/voices/delete/:id` | Instant voice cloning from a 10–15 s audio sample (up to 5 MB) with background noise removal, plus preview and management in **Settings → Voice Studio**. |
| 10 | **Voice Agents** | Outbound APIs + Analytics + HTTPS tools | Parallel outbound calls, authenticated live tool callbacks (`record_quote`, `get_lowest_live_quote`), attempt polling, and transcript/trace recovery. |

The active session desk also includes a one-click **Copy Cowork brief** clipboard export for supplier follow-ups.

## How It Works

```mermaid
flowchart LR
    U["Browser / PWA"] -->|"Brief, practice rooms & reports"| S["Munim Node Server (src/server.js)"]
    S -->|"Dictate, Saaras, 105B, Prism, Mayura, Bulbul, Doc AI, Token Factory, Cloning"| M["Sarvam AI APIs"]
    S -->|"Direct outbounds or campaign cohorts"| V["Sarvam Voice Agents"]
    V <-->|"Outbound phone call"| P["Consenting vendors (up to 5)"]
    V -->|"POST /voice/record_quote & /voice/get_lowest_live_quote"| S
    S -->|"Polling & on-demand transcript/trace review"| V
    S -->|"Reports (no recordings/transcripts)"| H[("Supabase Postgres or .munim-history/")]
```

### Negotiation & Safety Guardrails

- **Private budget isolation:** `target` and `ceiling` stay server-side and are never included in the vendor-facing `job_scope`.
- **Bounded bargaining:** Maximum 2 counter-offer rounds in whole-order INR. Stops immediately on firm prices, refusals, opt-outs (`opt_out`), withdrawals (`void`), or Prism hard-floor detection.
- **Anonymous cross-vendor leverage:** Another vendor's quote is cited only when it is confirmed, unexpired, matches the requested slot, and the vendor explicitly allowed `share_price`.
- **Verified vs. unverified pricing:** An explicit all-inclusive vendor statement can verify the price when the amounts match supporting evidence. Agreement and savings require a transcript audit matching the confirmed callback. Unverified or trace-only prices are labeled clearly and excluded from savings totals.
- **Outbound safety gates:**
  - On Render (`RENDER=true` or `RENDER_EXTERNAL_HOSTNAME`), outbound calling is **disabled by default** until `VOICE_ENABLE_CALLS=true` is explicitly set.
  - Pre-dial checks verify both public callback routes without placing a call, require explicit consent confirmation, and write the initial campaign report before submitting calls.
  - Both `/voice/*` endpoints require either `Bearer <VOICE_TOOL_SECRET>` (32+ chars) or HMAC-signed relay headers (`X-Munim-Time`, `X-Munim-Signature`).
- **Public demo access** Anyone can browse campaign reports, CSV exports, available transcripts and voice names. Indian mobile numbers in campaign data show only the last four subscriber digits. Check free text for other private details before sharing. On Render, open `/signin` directly and sign in as munim with MUNIM_ADMIN_PASSWORD for calls, paid features and voice management.
- **Minimal stored history:** Campaign reports persist recipient numbers, request details, limits, outcomes, and prices. Audio recordings, transcripts, and credentials are never stored in campaign history; conversations are fetched on demand from Sarvam Analytics.

## Quick Start

### Prerequisites

- **Node.js `>=18.18`** (zero runtime npm dependencies; Docker uses `node:22-alpine`).
- Optional: **Sarvam AI API key** for speech, LLM, Document AI, translation, voice cloning, and Voice Agents features.
- Optional: **Python 3.12 + Playwright** for the automated Chromium browser suite.

### Run Locally

```bash
cp .env.example .env
# PowerShell: Copy-Item .env.example .env
# Edit .env and add SARVAM_API_KEY (optional for typed practice mode)
npm start
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). Use `npm run dev` for file-watching restarts during development.

Without `SARVAM_API_KEY`, the server still starts cleanly for typed practice sessions. Without Supabase variables, local campaign history writes to the gitignored `.munim-history/` folder.

> **Git secret-check hooks:** `package.json` defines `"prepare": "git config --local core.hooksPath .githooks || true"`, which enables `.githooks/pre-commit` (`--staged`) and `.githooks/pre-push` (`--push`) scans against committed `.env` files and leaked credentials.

## Environment Variables

Copy [`.env.example`](.env.example) to `.env` for local runs, or set values directly in your host's environment settings.

| Variable | Scope | Purpose |
| --- | --- | --- |
| `SARVAM_API_KEY` | Core | Sarvam workspace API key for model APIs, transcript audit, and default Voice Agents auth. |
| `MUNIM_ADMIN_PASSWORD` | Security | Enables private dashboard auth (username `munim`; minimum 20 characters; required on Render). |
| `HOST`, `PORT` | Server | Bind address and port (defaults: `127.0.0.1` / `4173` locally, `0.0.0.0` / `4173` in Docker). |
| `PUBLIC_HOST` | Security | Optional allowed `Host` header for non-Render public deployments. |
| `SUPABASE_URL` | History | Supabase project URL (`https://<project>.supabase.co`) for persistent phone history. |
| `SUPABASE_SECRET_KEY` | History | Server-side Supabase secret key (`sb_secret_...`). Never expose to the browser. |
| `MUNIM_HISTORY_DIR` | History | Optional override for local file-backed history (default: `.munim-history`). |
| `VOICE_ENABLE_CALLS` | Safety | `true` enables outbound calling; defaults to `false` on Render and `true` locally unless set to `false`. |
| `MUNIM_PUBLIC_CALLS` | Access | The Blueprint sets this to `true` for public voice input, AI review, practice, document processing, voice cloning and previews, translation and deal analysis. Anyone can place paid calls when `VOICE_ENABLE_CALLS=true` too. Set it to `false` for read-only guests on Render. Voice deletion requires owner access. |
| `VOICE_DIAL_MODE` | Voice | `single` (direct outbound calls per recipient; Render default) or `campaign` (cohort streaming). |
| `VOICE_KEY` | Voice | Optional Voice Agents API key override if different from `SARVAM_API_KEY`. |
| `VOICE_ORG`, `VOICE_WORKSPACE` | Voice | Sarvam organization and workspace IDs. |
| `VOICE_AGENT`, `VOICE_AGENT_VERSION` | Voice | Committed Voice Agents app ID and positive integer revision. |
| `VOICE_TOOL_SECRET` | Voice | Random secret (32+ chars) shared as the Bearer credential on both HTTPS tools. |
| `VOICE_CAMPAIGN` | Voice | Required in `campaign` mode: active Sarvam outbound campaign ID. |
| `VOICE_CONNECTION_ID`, `VOICE_CALLER_NUMBER` | Voice | Required in `single` mode: outbound connection ID and rented caller ID (`+...`). (`VOICE_CONNECTION` and `VOICE_CALLER_ID` are also accepted.) |
| `VOICE_TEST_NUMBERS` | Voice | Optional comma-separated list of up to 5 Indian mobiles shown as masked shortcuts in the UI. |
| `VOICE_CALLBACK_PORT` | Local tunnel | Separate loopback port (e.g. `4175`) exposing only `/voice/*` routes for local tunneling. |
| `VOICE_CALLBACK_ORIGIN` | Local tunnel | Public HTTPS origin matching published tool URLs (left unset on Render). |

## Scripts & Testing

| Command | Description |
| --- | --- |
| `npm start` | Start the Munim HTTP server (`node src/server.js`). |
| `npm run dev` | Start with `node --watch`. |
| `npm run lint:syntax` | Syntax-check every JS file in `src/`, `public/`, `scripts/`, and `tests/`. |
| `npm test` | Run the Node test suite (`node --test tests/*.test.js`). |
| `npm run test:ci` | Run `lint:syntax` followed by `npm test`. |
| `npm run test:browser` | Run Playwright Chromium tests (`tests/browser_test.py`) against a stubbed local server with simulated audio. |
| `npm run check:secrets` | Scan Git history for `.env` files and credential patterns (`scripts/check-secrets.js --all`). |
| `npm run check:sarvam` | Live smoke test for Bulbul, Saaras, Sarvam 105B, Prism, and Mayura (requires `SARVAM_API_KEY`, metered). |
| `npm run check:rooms` | Live Hindi, Tamil, and Malayalam browser-room tests without placing phone calls (metered). |
| `npm run check:render -- <url>` | Verify `/health`, public guest routes, protected routes, and signed `/voice/*` callbacks on a Render deployment. |
| `npm run voice:ids` | Read-only listing of Sarvam Voice Agents campaigns in your workspace. |
| `npm run voice:connect` | Windows helper (`scripts/connect-voice.ps1`) to expose `VOICE_CALLBACK_PORT` via Cloudflare Tunnel and update `munim-voice-hooks`. |

Browser test setup:

```bash
python -m pip install playwright==1.58.0
python -m playwright install chromium
npm run test:browser
```

## Project Structure

```text
.
├── src/
│   ├── server.js              # HTTP server, auth, static PWA serving, API & /voice/* routes
│   ├── history.js             # Campaign report builder + Supabase / local JSON store
│   ├── quotes/
│   │   ├── policy.js          # Brief validation, negotiation state machine, booking & eligibility
│   │   └── receipt.js         # Transcript reconciliation and quote receipt generation
│   └── sarvam/
│       ├── models.js          # Dictate, Saaras, 105B, Prism, Mayura, Bulbul, Doc AI, Clef, Token Factory, Cloning
│       ├── campaign.js        # Voice Agents outbounds/cohorts, analytics sync & trace price recovery
│       └── tools.js           # Authenticated record_quote & get_lowest_live_quote state handlers
├── public/                    # Vanilla HTML/CSS/JS PWA, 13-language locales, manifest, sw.js & icons
├── scripts/                   # Syntax, secret, Sarvam, Render, and local tunnel helpers
├── tests/                     # Node unit/integration/E2E tests + Playwright browser suite
├── munim-voice-hooks/         # Optional Vercel HMAC relay for local Cloudflare tunnel setups (not in Docker image)
├── docs/                      # Architecture, Render guide, SQL migration, agent prompts & OpenAPI contract
├── .github/workflows/         # CI (test + browser + Docker), deploy (GHCR + Render hook), secret check
├── .githooks/                 # Local pre-commit and pre-push secret scan hooks
├── Dockerfile                 # Production node:22-alpine non-root image
├── render.yaml                # Render Blueprint (free Docker web service, Singapore)
└── .env.example               # Documented environment variable template
```

## Deployment & CI/CD

### Docker

The image runs as the unprivileged `node` user on `node:22-alpine` with a `/health` check, and `.dockerignore` uses a strict allowlist (`Dockerfile`, `package.json`, `src/`, `public/`) with defensive secret/artifact exclusions.

```bash
docker build -t munim .
docker run --rm -p 4173:4173 --env-file .env munim
```

### Render

[`render.yaml`](render.yaml) configures a single **Free** Docker web service in Singapore with `healthCheckPath: /health`, `VOICE_DIAL_MODE: single`, and outbound calling disabled by default. Follow [`docs/RENDER.md`](docs/RENDER.md) for deployment, Supabase setup (`docs/campaign-history.sql`), and Sarvam HTTPS tool binding.

> **Operating notes:** Render Free sleeps after 15 minutes of inactivity. Saved campaign reports persist in Supabase, while active negotiation sessions and in-flight callback references live in memory on a single instance—avoid redeploying during an active call.

### GitHub Actions

- **CI (`.github/workflows/ci.yml`):** Secret scan, syntax & unit/E2E tests on Node 20 & 22, Chromium Playwright browser tests on Node 22, and a Docker `/health` smoke test on pushes to `main` and pull requests.
- **Deploy (`.github/workflows/deploy.yml`):** Runs verification, pushes container images to `ghcr.io`, and optionally triggers `RENDER_DEPLOY_HOOK_URL` on `main` pushes, `v*` tags, or manual dispatch.
- **Credential check (`.github/workflows/secret-check.yml`):** Runs `npm run check:secrets` on pushes and pull requests.

## Documentation

- [Render publishing & Supabase guide](docs/RENDER.md)
- [Campaign history schema (`munim_campaigns`)](docs/campaign-history.sql)
- [System architecture & money/evidence model](docs/architecture.md)
- [Voice Agents prompts & state guardrails](docs/voice/AGENT.md)
- [Voice Agents OpenAPI tool contract](docs/voice/tools.openapi.json)
- [First phone test & local tunnel checklist](docs/voice/FIRST-CALL.md)
- [Demo plan](docs/munim-demo-plan.md) · [Website audit](docs/website-audit.md)
