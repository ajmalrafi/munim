# Munim · First Sarvam phone test

**Deploying on Render?** Follow the [Render guide](../RENDER.md) for direct HTTPS callbacks. Skip the local tunnel and Vercel steps.

## Stable callback hostname on this development machine

The dedicated Vercel project serves `https://munim-voice-hooks.vercel.app/voice/record_quote` and `https://munim-voice-hooks.vercel.app/voice/get_lowest_live_quote`. Keep `VOICE_CALLBACK_ORIGIN=https://munim-voice-hooks.vercel.app` and `VOICE_CALLBACK_PORT=4175` on the local server. Only the callback handlers and a landing page deploy to Vercel. They sign each event with the incoming Bearer credential and send the signed event to the running Munim instance. Vercel does not need a saved copy of the key.

On Windows after a reboot, run `npm start` and then `npm run voice:connect` in a second terminal. The second command uses the linked Vercel project and Cloudflare CLI. It starts a tunnel if needed and updates the free deployment when the tunnel changes. Keep the PC and server running throughout a negotiation. The stable hostname alone does not keep the backend online. Before publishing any Sarvam version, verify both tool URLs and the Bearer credential in the hosted draft.

**First milestone:** one authorised tester answers an outbound call, agrees to a quote and sees the same rupees and time on the dashboard. Run `node --test tests/phone-flow.test.js` to check the flow locally with simulated speech, dialing and tool responses.

## Immediate direct calls

Set `VOICE_DIAL_MODE=single`, `VOICE_CONNECTION_ID` and the rented `VOICE_CALLER_NUMBER` in international format. Skip campaign creation and scheduling. Use a committed product-neutral agent with both HTTPS tools. The original AC test agent v1 has a fixed AC greeting and is blocked.

Use Munim’s `POST /phone/check` for a no-dial reachability check. It verifies both paths reach this process. It cannot inspect the published agent’s tool URLs, credentials or prompt. Verify those separately. Only after explicit approval, use Munim’s `POST /start` for up to five consenting recipients. Each number receives a separate direct call with its own callback reference. For the first test, select one number. Munim registers the private target and ceiling before dialing immediately. A standalone provider request with a fresh UUID bypasses that registration. A negotiation for 100 samosas with a desired ₹1,000–₹2,000 total uses bargain mode, target ₹1,000 and private ceiling ₹2,000.

## Which credential does what?

| Direction | Credential | Where to put it |
|---|---|---|
| Munim → Sarvam | Workspace API key | The server reads SARVAM_API_KEY and sends X-API-Key for Voice Agents. VOICE_KEY overrides it only for voice management. |
| Sarvam → Munim | Your own tool credential | VOICE_TOOL_SECRET, duplicated into a masked Bearer secret in the agent editor. |
| Caller number → your mobile | Outbound connection | The rented number is selected in the campaign. Enter the recipient in the dashboard. |

[Open the Voice Agents dashboard](https://indus.sarvam.ai/samvaad) and select the same workspace at every step. You can perform the read-only check below before creating an agent or buying a number.

## 1. Configure the workspace

1. Open [Sarvam](https://apps.sarvam.ai/) and select the organisation and workspace for Munim. Check credits and Voice Agents access. Use a fresh key from **API Keys** after revoking any previously exposed key. Keep it in the root `.env` on your computer. No secret belongs in a chat, screenshot, commit, frontend variable or job brief.
2. Copy the organisation ID and workspace ID from **Settings → Organisation → General** and **Settings → Workspace → General**. Create a dedicated **Munim test** agent. From its ⋯ menu copy the agent ID. [Workspace FAQ](https://docs.sarvam.ai/api/platform/faq)

   **Find an existing campaign:** open Deploy → Campaigns → select your test campaign → View details. Copy Campaign ID to VOICE_CAMPAIGN and App ID to VOICE_AGENT. Confirm it uses the intended committed version. [Campaign details](https://docs.sarvam.ai/voice-agents/deploy/campaigns/campaign-details) · [Agent menu](https://docs.sarvam.ai/voice-agents/build/navigating-workspace)

   **Read-only alternative:** after saving the workspace API key, VOICE_ORG and VOICE_WORKSPACE in the private file described below, run `npm run voice:ids`. Match the exact campaign name. Copy the two values from the same active row. This command lists campaigns via GET, including subsequent pages. It never uploads phone numbers, activates campaigns, or dials. A successful empty list means the workspace contains no campaigns. [List campaigns](https://docs.sarvam.ai/api-reference/campaigns/list)

3. In **Voice Agents → Deploy → Phone Numbers**, choose **Add Connection → Rent from Sarvam**. Complete KYC and rent an outbound-capable number. Assign it to an outbound group. This is your caller ID. The destination is a different phone, initially your own. [Rent a number](https://docs.sarvam.ai/voice-agents/deploy/telephony/rent-from-sarvam)
4. Create a private, consented test campaign using the agent and that group. Set concurrency and attempt rate to one for this test, retries to zero, a 120-second call cap and an IST window that covers the test. Review the recording setting. Choose only enrolled testers who already agreed to the AI call and recording. Check that the dashboard supports adding contacts to this campaign. Keep unrelated lists out of it. Copy its campaign ID. [Campaign creation](https://docs.sarvam.ai/voice-agents/deploy/campaigns/create-campaign) · [Streaming contacts](https://docs.sarvam.ai/api-reference/campaigns/cohorts/stream)
5. If the campaign wizard requires a seed cohort, keep that campaign paused during setup. Review all queued recipients in Sarvam before activation. Activation can trigger calls independently of Munim. Use a dedicated test campaign without pending work. Check that the test number can be added again if contact deduplication is enabled.

## 2. Set the private server config

In the project directory run `git check-ignore .env`. Verify it prints `.env`. If the clone lacks ignore rules, add `.env` and `.env.*` to its local `.git/info/exclude` first. Munim reads each setting from the process environment, then the local `.env` next to `package.json`, then the parent directory's `.env`. An explicitly empty value overrides the fallback. Use the exact names below. Leave optional overrides unset unless needed.

| Name | Value |
|---|---|
| SARVAM_API_KEY | Fresh workspace key for the model APIs and transcript review. Munim uses it as the default Voice Agents key. |
| VOICE_KEY | Optional override for the Voice Agents workspace when its credential differs. Campaign and analytics use X-API-Key. |
| VOICE_ORG | Organisation ID |
| VOICE_WORKSPACE | Workspace ID |
| VOICE_AGENT | Agent ID, separate from the published version number |
| VOICE_AGENT_VERSION | Required positive integer version. Campaigns must match it. |
| VOICE_CAMPAIGN | Active outbound campaign ID in campaign mode |
| VOICE_TEST_NUMBERS | Optional saved shortcuts for up to five Indian mobiles, comma separated. Enter numbers directly in the dashboard without setting this variable. |
| VOICE_TOOL_SECRET | Generate a new private random string of at least 32 characters. Use this same string in the two Sarvam tools as a Bearer credential. |
| VOICE_CALLBACK_ORIGIN | Stable public HTTPS origin matching both published tool URLs, without a path. Restart after changing it. |
| VOICE_CALLBACK_PORT | Set to 4175 for a separate loopback port that serves the two voice tools only. |

Use a password manager to generate the tool secret. The server uses this credential to authenticate incoming Sarvam requests. It is independent of the Sarvam workspace key used for outbound requests. Restart Munim after changing settings.

## 3. Connect the tools

1. Run `npm start`. Open [Munim](http://127.0.0.1:4173). Keep the process running. Phone sessions and callback references live in this process.
2. Forward **only port 4175** using a public HTTPS tunnel. For example, with the Cloudflare CLI installed, run `cloudflared tunnel --url http://127.0.0.1:4175` in a second terminal. Save the generated HTTPS origin in VOICE_CALLBACK_ORIGIN and restart Munim. The dashboard on 4173 stays local. A new temporary URL requires updating both tools.
3. Configure the [four states and instructions](AGENT.md). Map `job_scope` and `dial_ref` as string inputs, including their cohort variable mappings. Keep the dial reference hidden from the language model. Initialize the numeric `quote_revision` to 0. Choose the platform Interaction ID in the tool editor.
4. Add the two [JSON tools](tools.openapi.json) with Bearer authentication, pointing at the public origin plus `/voice/record_quote` and `/voice/get_lowest_live_quote`. Save the returned revision from each successful record_quote. Use JSON integers for revision and rupees, and booleans for flags. [Sarvam API tools](https://docs.sarvam.ai/voice-agents/build/tools/https-tool)
5. Test the ingress in the agent editor with a synthetic dial reference. A valid credential plus an unknown dial reference should return HTTP 200 with action stop. A 401 indicates a credential problem. A 404 suggests the port or path is wrong. This check verifies reachability only. The live actions require a Munim-generated dial reference. Publish the new agent version and pin it in the campaign. Confirm zero retries and no queued recipients before enabling outbound dialing.

## 4. Build the dedicated outbound test campaign

In Deploy → Campaigns → Create Campaign, select the committed agent version and the rented source number under By number. Use the platform sample CSV for the initial cohort if the wizard requires one. Enter only your own mobile. Map the phone column to Phone Number. Use fictitious job_scope and a synthetic dial_ref for an editor test. Pick the outbound time window carefully and switch retries off. Review the dial schedule before launching.

**Choose a single first dial.** Review & Launch → Test dial uses a preview row. Pressing Place test calls dials the selected phone immediately. This checks audio, consent and interruptions. A synthetic dial reference will stop at the first money tool. Launching the campaign can dial the uploaded row again. For the complete Munim flow, use a dedicated active campaign with no pending seed rows. If you need a fresh campaign without an initial list, use Sarvam's [Create campaign API](https://docs.sarvam.ai/api-reference/campaigns/create) with a dedicated version and schedule, then wait for Active. Keep the campaign active while Munim streams one fresh contact with its own dial_ref. Do not press Sarvam's Test dial and Munim's start button together.

## 5. Rehearse, then place one call

- For a free local walkthrough run `python tests/phone_test.py` with Python Playwright and desktop Edge. It starts an isolated process and mocks every external fetch.
- For the live test, choose **Phone** in the negotiation mode selector. Read any missing settings and restart after editing them. Click **Check campaign**. This performs a GET for campaign status, agent ID and retry settings. It does not submit contacts or verify the rented line, balance or actual call delivery.
- Review the request, quantity, goal, target and private limit. Enter your mobile number or choose a saved contact. Tick the permission checkbox. Click **Place 1 call** and verify the contact and scope in the paid-call dialog. Cancel preserves the draft. Accepting the dialog can queue a real call.
- As the vendor, accept disclosure and say “बारह सौ रुपये।” When asked, say “सब included है, साढ़े दस बजे आ सकता हूँ।” Try a fixed ₹1,000 total, listen to the readback and confirm the full terms. Answer any permission-to-share question separately. End normally.
- Check for the submitted cohort, call progress, transcript, matching verified amount, slot and evidence. The server polls approximately every ten seconds. The first call has no competing vendor. An explicit refusal, transcript conflict or missing tool evidence must stay out of the ranking.
- On timeout, check the Sarvam campaign and call logs before resubmission. A submission can succeed even if the response is lost. The local process applies a ten-minute cooldown. Manage queued calls and cancellations in the provider dashboard. Keep repeat attempts off while testing.

## Common problems

| Symptom | Where to check |
|---|---|
| Workspace key needed, HTTP 401 or 403 on Check campaign | Verify the key belongs to the selected workspace. Check Voice Agents permission. Use VOICE_KEY for a distinct workspace credential if needed. |
| HTTP 404, agent mismatch or inactive | Recheck all IDs, agent version, campaign schedule and active status. Use IDs rather than display names. |
| Submitted but no ring | Check cohort validation, available outbound lines, time window, permitted destination, credits and telephony logs. |
| Voice tool returns stop | Inspect the bound dial reference, interaction ID and integer revision. Restarting the server clears active bindings. |
| Transcript conflict or review unavailable | Inspect the interaction, final readback, matching amount/slot, transcript access and SARVAM_API_KEY. |
| Playback unavailable | Check recording permission and provider availability. The phone button plays the full recording. |

[Read-only campaign lookup](https://docs.sarvam.ai/api-reference/campaigns/get) · [Voice Agents analytics](https://docs.sarvam.ai/api-reference/analytics/overview)
