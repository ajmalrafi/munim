# Munim website audit

## Phase 1 verification

All six findings below were addressed. The original observations remain for regression testing. Booking receipts now show the agreed appointment in IST and omit the action timestamp. The Render step checks its environment variable in Bash. The new syntax check runs once per JavaScript file.

Both `npm run test:ci` (36 tests) and `npm run test:browser` passed locally and in a temporary copy of Git-listed working files. Chromium tested navigation, reconnection, all 13 interface languages at mobile width, three vendor rooms, booking decisions, clipboard output and simulated voice input. The browser suite runs in the CI and deployment workflows. Both Render hook branches passed locally with a stubbed curl command. Hosted workflows, Docker and live provider calls remain unverified.

## Original assessment

This review covers the working tree based on 8ebee39, including untracked web assets and workflows. I ran the Node server locally with the Sarvam key disabled for browser testing. No real calls, external messages or deployments were made.

## Fix before publishing

1. **Service links open an expired session.** Type a draft and click the scroll cue at public/index.html line 197 or chapter 04 at line 216. Both hide setup and show “Session expired. Start a new request.” The app reads every hash as a room ID at public/app.js line 13 and reloads on every hash change at line 767. Restrict room routing to the UUID format the server generates. Verify all ten links, direct chapter URLs, Back and Forward, draft preservation and real room links.
2. **The service counter stays on 01 / 10.** Scroll to chapter 06 without clicking any links. Chromium reports a TypeError at public/app.js line 827 on setup, customer and vendor pages. The browser interprets the immediately invoked function as a call on the preceding event registration's return value. Separate the statements or use a named initializer. Verify the counter, active dot and progress bar, including reduced motion, with zero uncaught errors.
3. **The deployment workflow uses an unsupported condition.** At .github/workflows/deploy.yml line 49 the optional Render step references secrets directly in its condition. Use a job environment variable in the condition and quote the shell variable in the command. Validate the workflow with the hook absent and present before publishing. This finding comes from static review against [GitHub Actions documentation](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets#using-secrets-in-a-workflow). The hosted workflow was not run.

## Correct the information shown to users

4. **Availability exports omit the answer.** Select availability, submit “12 units in stock” as an available vendor, then copy the Cowork brief. The dashboard shows the answer. The clipboard contains “Vendor A: — (Opening: —, Stage: answered)” and requests a winner confirmation. Branch by goal in public/app.js line 702. Include stock status and details, distinguish unanswered vendors and omit confirmation instructions for information-only requests.
5. **The booking receipt can be mistaken for the appointment time.** A 10:30 IST appointment showed the evening acceptance timestamp beside the price under “Booking confirmed.” The correct slot appears separately on the quote card. In public/app.js line 378 show the date and agreed slot in the receipt and label the action timestamp separately. Test pending, confirmed and declined receipts with different action and appointment times.
6. **Offline status persists after reconnection.** Load setup, go offline, then reconnect without reloading. Chromium reported online and /health succeeded while the badge still said Offline. Restore the current mode's status in public/app.js line 819 even when setup is visible or the room snapshot is unchanged. Preserve unsent input.

## Test coverage and release checks

- Node 26.12.1 passed all 36 tests via npm run test:ci. The repository secret scan passed. I also checked all 21 JavaScript files individually. The package.json syntax command passes multiple paths to one node --check invocation. A nonexistent second path still returned success. Run one check per file.
- Chromium passed scheduled bargaining from ₹1,800 to ₹1,500, vendor acceptance, unscheduled ₹1,700 quote comparison, text proof, room deletion and availability display. All 13 interface languages loaded at 360 px without document-level horizontal overflow. This does not establish translation quality or real-device behavior.
- Restore browser coverage for these flows in CI. The working tree deletes tests/browser_test.py. Fail on uncaught page errors and assert visible results after navigation and reconnection.
- Include the new language modules, locales, icons, service worker and manifest in the release. They are untracked and src/server.js loads static assets on startup. Verify a clean checkout starts before deployment.
- Live speech, invoice extraction, voice cloning, outbound calling, hosted CI and Docker remain unverified. Test with designated non-production data and consenting contacts separately.
