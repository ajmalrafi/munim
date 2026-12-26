# Munim · Voice-First Money-Saving Negotiation Agent (Sarvam AI)

Munim is a zero-dependency Node.js + vanilla web app that speaks Indian languages, calls or rooms with multiple vendors in parallel, guards against hidden fees and hard price floors, and compares verified quotes to save you money.

## Sarvam AI Stack
- **Dictate (`dictate-v1`)** — Clean voice-to-brief intake with punctuation, Indian digit formatting, and `codemix` Hinglish support.
- **Saaras (`saaras:v4`)** — 23-language speech-to-text for live vendor rooms and fallback intake.
- **Sarvam 105B (`sarvam-105b`)** — Structured brief extraction, multilingual vendor reply parsing, and post-call quote audit.
- **Sarvam Prism (`sarvam-prism`)** — Real-time floor detector (`will_budge` probability) and hidden-fee risk scorer that stops Munim from pushing past a vendor's hard floor.
- **Mayura / Sarvam-Translate + Text-LID + Transliterate** — Live regional subtitles on the dashboard plus Romanized transliteration.
- **Document AI (`sarvam-vision-v1`) + Clef** — Extracts line items and totals from uploaded invoices/bills to arm Munim with concrete price proof.
- **Token Factory (`gemma4`, `deepseekv4.1-flash-1017`, `qwen38-27b`, `glm5.3-flash`)** — Selectable open-weight Deal Advisor across all vendor quotes.
- **Bulbul (`bulbul:v3`) & Content Studio Instant Voice Cloning** — Natural Indian-language agent speech or your own cloned voice.
- **Voice Agents** — Parallel outbound phone campaigns with live cross-call leverage (`record_quote`, `get_lowest_live_quote`).
- **Cowork handoff** — One-click formatted brief export for recurring supplier follow-ups in Sarvam Cowork.

## Quick Start
```bash
cp .env.example .env
# Add SARVAM_API_KEY (and optional Voice Agents variables) to .env
npm start
# Open http://127.0.0.1:4173
```

## Testing Pipeline
```bash
npm run test:ci       # Syntax check + all unit, P0, P1, and HTTP E2E tests
python -m pip install playwright==1.58.0
python -m playwright install chromium
npm run test:browser  # Temporary local server, simulated microphone and stubbed Sarvam
npm run check:secrets # Verify no credentials or .env files are committed
npm run check:sarvam  # Live smoke test against Sarvam APIs (requires SARVAM_API_KEY)
npm run check:rooms   # Metered Hindi, Tamil and Malayalam browser-room APIs, no phone calls
```

## Deployment Pipeline
- **CI**: `.github/workflows/ci.yml` runs secret scanning, syntax linting, full tests on Node 20 & 22, and a live Docker `/health` smoke test on every push and PR.
- **CD**: `.github/workflows/deploy.yml` verifies tests, pushes container images to `ghcr.io`, and optionally triggers `RENDER_DEPLOY_HOOK_URL`.
- **Docker**:
  ```bash
  docker build -t munim .
  docker run -p 4173:4173 --env-file .env munim
  ```
- **Render Free** — Follow the [publishing and Sarvam credential guide](docs/RENDER.md). The dashboard, backend and callback tools run on one HTTPS service. Outbound dialing starts disabled.
