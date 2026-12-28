# Publish Munim on Render Free

Use one Docker web service for the website, Node backend and both Sarvam tools. The free HTTPS address works independently of your PC. Leave the Vercel project and Cloudflare tunnel out of this setup. A new address does not change Sarvam's credential policy.

## Updating the existing service

The public demo uses **MUNIM_PUBLIC_CALLS=true** and **VOICE_ENABLE_CALLS=true**. Verify both in the service environment. With these settings anyone can use your AI credits and place real calls to numbers they enter. The form asks for permission and confirmation but does not verify number ownership. Campaign details and available conversations are public. Keep private information out of requests.

Public visitors can process documents, create and preview voices, translate conversations and analyse deals. All saved voices are available to other visitors for speech generation. Confirm permission before sharing a voice. The hosted Sarvam agent controls the voice heard on real calls.

Set **VOICE_ENABLE_CALLS=false** to stop calls while keeping other public AI features active. Set **MUNIM_PUBLIC_CALLS=false** to restore read-only guests. Keep the admin password for voice deletion and owner access.

Push the reviewed commit to `render-ready`. In the existing **munim-sarvam** service, confirm the branch and choose **Manual Deploy → Deploy latest commit**. Keep the existing environment variables. The Blueprint leaves auto-deploy off.

After Render reports the service is live, run this from the same checkout with the matching local `VOICE_TOOL_SECRET`.

~~~powershell
npm run check:render -- https://munim-sarvam.onrender.com
~~~

The check compares the deployed home page, scripts, stylesheet and service worker with local files. It also verifies guest access and sends signed test callbacks with disposable references. It does not dial or request AI inference.

## 1. Push the local changes

From the project root in PowerShell, review the changes before committing. These commands include the existing app edits in the working tree and leave the main branch untouched.

~~~powershell
git switch render-ready
git add .env.example README.md docs/RENDER.md public/app.js render.yaml scripts/check-render.js src/server.js tests/e2e-server.test.js tests/phone-flow.test.js tests/render.test.js tests/public-demo.test.js
git diff --cached --stat
git diff --cached --check
node scripts/check-secrets.js --staged
npm run test:ci
~~~

Check that the staged list excludes `.env`, `.vercel`, logs and local test data. Stop if a check fails. The separate webhook folder is used by existing tests and is excluded from the Docker image.

~~~powershell
git commit -m "Enable public Munim demo features and protect voice deletion"
git push -u origin render-ready
~~~

## 2. Launch one free service

1. In the [Render Dashboard](https://dashboard.render.com), select **New → Blueprint** and connect GitHub repository **ajmalrafi/munim**.
2. Select branch **render-ready**, Blueprint path **render.yaml**, and name the Blueprint **Munim**. Review the preview for a single **Free** Docker web service in Singapore. No database, disk or worker is needed. If the service name is unavailable, change the name in the Blueprint and push the change before proceeding.
3. Provide the three secret values below directly in Render and deploy the Blueprint. Do not upload your entire local environment file.
4. Wait until the service is live. Copy the exact **onrender.com** address assigned by Render. The homepage, campaign reports, CSV exports, available conversations and voice names are public. Review the content before sharing. Open `/signin` directly with username **munim** and your dashboard password to delete saved voices.

| Render variable | Value |
| --- | --- |
| MUNIM_ADMIN_PASSWORD | A new, unique password of at least 20 characters from a password manager. Keep it separate from all API keys. |
| SARVAM_API_KEY | The existing model key in your private local environment file. |
| VOICE_TOOL_SECRET | The same raw secret used by the Sarvam Bearer credential, at least 32 characters. Omit the word Bearer. If the old secret is unavailable, use a fresh random value in Render, the local environment file and Sarvam. |

Render supplies the port and hostname. Leave **VOICE_CALLBACK_PORT**, **VOICE_CALLBACK_URL**, **VOICE_CALLBACK_ORIGIN** and **PUBLIC_HOST** unset. The Blueprint selects single-call mode. Leave **VOICE_ENABLE_CALLS** unset throughout setup.

## 3. Check Render without using Sarvam credits

Replace the example URL below with the actual service URL. Run from your local project folder with the matching VOICE_TOOL_SECRET in your private environment file.

~~~powershell
npm run check:render -- https://YOUR-SERVICE.onrender.com
~~~

This checks health, dashboard protection, rejection of anonymous callbacks and both signed callback routes. The script uses a random, unregistered reference. It sends no raw credential, model request or phone number. It cannot verify which credential Sarvam has saved.

## 4. Connect Sarvam and publish the agent

Sarvam blocked attaching a stored credential to the previous URLs through its management API. Only Sarvam controls that API allowlist. Its supported manual option is the masked credential selector in the agent editor. Use this once the final Render address exists.

1. In [Sarvam Voice Agents](https://apps.sarvam.ai/), open the corrected **Munim** draft. Verify the greeting asks for consent and recording permission without naming a product. Keep the negotiation instructions and existing tool bindings.
2. Edit each existing HTTPS tool. Replace YOUR-SERVICE with the actual host prefix assigned by Render.

| Method | Tool URL |
| --- | --- |
| POST | https://YOUR-SERVICE.onrender.com/voice/record_quote |
| POST | https://YOUR-SERVICE.onrender.com/voice/get_lowest_live_quote |

3. On **both** tools select **Bearer token** and the workspace secret matching VOICE_TOOL_SECRET. If necessary, create it via the masked secret input. Never put the secret in a URL, prompt, request body or source file. Preserve JSON request fields, the interaction ID, dial reference, numeric revision mapping and response templates. Keep the revision initially at zero and save the revision returned by record_quote. Set a five-second timeout if available.
4. Save and reopen both tools. Verify the exact URLs, POST method and masked Bearer selection. Keep the server's authentication enabled. If either binding fails, leave the draft unpublished and ask Sarvam support about the permitted credential binding for the exact host. Do not send support the key.
5. Once both bindings are confirmed, choose **Commit** for the corrected agent. Use **Munim** as the display name. Record the numeric revision assigned by Sarvam for the server setting below. Leave campaigns, test calls, previews, chats and evaluations inactive. Committing an agent and launching a call are separate actions.

## 5. Configure phone settings without dialing

In Render → service → Environment, add the following only after committing. Save and redeploy. These are separate from the three launch secrets.

| Setting | Source |
| --- | --- |
| VOICE_ORG, VOICE_WORKSPACE, VOICE_AGENT | Existing organization, workspace and agent IDs |
| VOICE_KEY | Existing Voice Agents key when different from the model key |
| VOICE_AGENT_VERSION | Numeric revision of the corrected committed agent |
| VOICE_CONNECTION_ID | Existing VOICE_CONNECTION value |
| VOICE_CALLER_NUMBER | Existing VOICE_CALLER_ID value for the rented outbound line |

Enter up to five Indian mobile numbers in **Call vendors** or select phone contacts on supported devices. With **VOICE_DIAL_MODE=single**, Munim submits one direct call per selected number and groups the results in one history report. Check every number before confirming. No recipient environment variable is required. Optionally set VOICE_TEST_NUMBERS to a comma-separated list of up to five Indian mobiles to show masked shortcuts. These shortcuts do not restrict which recipients the signed-in user can enter.

Run the Render check above to test both callback paths without placing calls. It does not inspect the hosted agent's saved credentials. Only set **VOICE_ENABLE_CALLS=true** after setting up storage and separately authorizing real calls. The server automatically checks the connection before dialing. Each submission still requires recipients, permission and final confirmation.

## 6. Connect campaign history before dialing

Munim checks Sarvam quote events for answered price enquiries when callback amounts are missing. It checks up to five times during monitoring, then schedules up to two more checks one minute apart for incomplete reports. On startup it scans older campaigns. Opening a report also checks for missing prices, with a 30-second cooldown per campaign. Background checks require a running server.

Recovery reads analytics without dialing or running model inference. Trace data alone is unverified. A clear, all-inclusive vendor statement corroborated by a matching amount or an opening price plus an explicit delivery fee can verify a price. It cannot establish agreement or savings. Only an explicit all-inclusive quote event supplies a last recorded amount from analytics. If Sarvam has no matching events, the fields remain blank. No new environment variables or database migration are needed.

The Munim project in Mumbai already has the private `munim_campaigns` table. For a different project, run [the database migration](campaign-history.sql) once. In the Render service, add these two environment variables and deploy the updated code.

| Variable | Value |
| --- | --- |
| SUPABASE_URL | https://oycfsfzpsrskgbupweut.supabase.co |
| SUPABASE_SECRET_KEY | In [Munim → Settings → API Keys](https://supabase.com/dashboard/project/oycfsfzpsrskgbupweut/settings/api-keys), copy a secret key starting with `sb_secret_` or create a dedicated one for Render. Store it only on the server. |

Open **Campaigns** to see summaries, then select a report in the same tab. An empty history is expected before the first phone submission. A configuration error means the database is unavailable. Each new single call or campaign batch starts a report before dialing. If the first write fails, no call is submitted. Subsequent failed writes are retried while the run is monitored. Local development without Supabase uses the ignored `.munim-history` folder.

Reports display the last four digits of Indian mobile numbers along with the request, price limits, offers, verification status and attempt metadata. Treat downloaded CSV files as private. History excludes recordings, transcripts and credentials. Earlier calls initiated outside Munim are not imported. Wrong numbers require an explicit provider indication or a recognized English, Hindi or Hinglish response. Generic failures stay separate from confirmed unreachable numbers.

For an answered call, select **View conversation and prices** in the campaign. Munim fetches the conversation from Sarvam on demand while the transcript is available. Older reports with missing prices can display the agent's recorded opening and all-inclusive amount for this view. New runs save recovered figures in the report. These amounts are unverified and do not count toward savings. Review later turns for counteroffers or changes to the order.

## Operating limits

[Render Free](https://render.com/docs/free) sleeps after 15 minutes of inactivity. Warm it with the health check and run setup checks before any future call. Saved reports survive restarts. Active monitoring and negotiation references live in memory. If a restart interrupts a run, its report shows the last saved results. Keep a single instance, avoid deployments during a negotiation and begin every call from Munim.

[Render Blueprints](https://render.com/docs/infrastructure-as-code) · [Render environment variables](https://render.com/docs/environment-variables) · [Sarvam HTTPS tool setup](https://docs.sarvam.ai/voice-agents/build/tools/https-tool)
