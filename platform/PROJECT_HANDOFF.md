# Project handoff: Light The Mic competition platform

Checkpoint written **2026-12-10 (evening)**. Read this first when resuming. `DEPLOYMENT.md` holds the full production checklist and its progress table.

**`vote.lightthemic.com` is live (deployed 2026-12-10). The event is in draft: registration and voting are closed, and Facebook voting is off.** Opening any of them needs Darren's explicit approval. The data deletion page, the email and privacy fixes and the new email sender are deployed. Event settings for any city are deployed too (section 5, item 00). **Priority now: open CDO 2027 registration.** Order: full live test with `test-r7k2m9`, return it to draft, build the data deletion tool, publish the CDO rules and recruitment page, then open CDO with Darren's final approval.

**Postponed, not abandoned (Darren, 2026-12-10). Keep all existing code for these:**
- Facebook Login voting. **Must be ready before voting opens on January 11, 2027.**
- Facebook sharing previews (Meta refuses `vote.lightthemic.com`; section 5, item 0).
- Personalized artist posters.
- Automated artist recruitment.

**Guardian consent (Darren, 2026-12-10):** keep the existing system for artists under 18. Do not redesign it now.

**Launch focus (Darren, 2026-12-10):** no further development before CDO registration opens, unless a launch-blocking problem is found.

**Live test with `test-r7k2m9` (reported by Darren, 2026-12-10):** adult and under-18 registration, guardian verification, approval, all emails and the first email vote passed. The live database (11:19 PM) held exactly one vote, counted, for `LTM-TEST-0002`. Only one voting code had been sent by then, so the refused second vote did not go through a new email verification: confirm that case live before voting opens on January 11 (automated tests cover it). The live website and the 500 Peso Challenge have not been changed.

---

## 1. Where everything is

| What | Where |
|---|---|
| Git repository | `C:\Users\user\Projects\Light-The-Mic` (GitHub: `pastorlucas/Light-The-Mic`) |
| Live website (GitHub Pages, branch `main`) | repo root: `index.html`, `CDO/`, `CDO/500-challenge/` |
| Competition platform (Cloudflare Worker) | `platform/`. Kept out of the public site by `_config.yml` (`exclude: platform`) |
| Backup branch | `platform-dev` on GitHub (see section 7). Never merge it into `main` without review: merging publishes the site changes listed in section 5 |
| Production checklist | `platform/DEPLOYMENT.md` |
| Developer notes | `platform/README.md` |
| Production setup script | `platform/scripts/production-setup.ps1` (run through `npm run setup:production`) |

## 2. The competition (CDO 2027, the platform's first event)

- **Event:** Jan 29, 2027, 6:00 PM PHT, at MOGCHS (Misamis Oriental General Comprehensive High School), Cagayan de Oro.
- **Prizes:** PHP 25,000, 8,000 and 2,000.
- **Eligibility:** ages 16 to 35 on the event date.
  - Solo artists, and groups of up to 10. Every group member must be eligible.
  - Minors need guardian consent, and an admin must verify the guardian before approval.
  - A solo artist may also take part in groups.
- **Schedule (Philippine time):**
  - Registration closes Jan 11, 12:00 PM.
  - Corrections close Jan 11, 4:00 PM.
  - Voting runs Jan 11, 6:00 PM to **Jan 22, 6:00 PM** (confirmed by Darren 2026-12-10; the code, seed and tests already used 6:00 PM).
- **Finalists:** 2 by public vote and 3 by the judges. Ties at the cut-off go to the judging panel.
- **Voting:** verified by an email code.
  - **Facebook Login voting is disabled** until Meta approves the app and it passes production testing.
  - SMS voting is disabled.

## 3. What is complete

**Platform code** (Cloudflare Workers + D1 + R2, TypeScript):
- Registration:
  - Turnstile, a hidden bot trap and a limit of 100 per hour per IP.
  - Duplicate protection enforced in the database (migration `0002`) that still allows legitimate groups and shared contact details.
  - Photo upload.
  - Guardian consent for minors.
- Private status page for each artist, with corrections and withdrawal.
- Admin area behind Cloudflare Access:
  - review, approve, reject or request corrections; guardian verification; contact log
  - copy-ready Messenger templates
  - settings, users and roles
  - CSV export and audit log
- Public gallery and artist pages, plus promotion tools: posters, Story images, preview cards and QR codes, with every QR checked before download.
- Voting by email code, plus Facebook Login code that is present but switched off.
- Finalist selection and the judges' panel.
- Hourly scheduled job.
- `/privacy` page, including the Facebook data deletion instructions at `#facebook-data-deletion`.
- `/data-deletion` page: dedicated deletion instructions for artists, guardians and voters (live).
- **Development safety:** the development shortcuts (admin bypass, visible verification codes, clock override) only work on localhost or private-network addresses, never on the production host. Tests cover this.

**Verification (run and reported by Darren, 2026-12-10, after the draft fix):**
- `npm test`: 45 passed, 0 failed.
- `npm run typecheck`: passed.
- PowerShell parser check of the setup script: 0 errors, and Phase 1 then ran to completion. **The Phase 2 part changed again afterwards (section 5, item 1), so repeat this check before Phase 2.**
- `-SiteCheck`: all seven checks passed (main site, `www`, `/CDO/`, 500 Peso Challenge page and form, nameservers, GitHub Pages records).

**Phase 1 (run and reported by Darren, 2026-12-10):**
- D1 database and R2 bucket created, both migrations applied, Turnstile site key saved, super admin added. Facebook App ID skipped.
- Event confirmed as `draft`: registration and voting are closed.
- All existing website, 500 Peso Challenge and nameserver checks passed.
- Script result: "Phase 1 complete. Nothing has been deployed."

**Phases 2 and 3, deployment and live checks (run and reported by Darren, 2026-12-10):**
- Deployed from commit `0b16b05`. All live verification checks passed.
- Cloudflare Access sign-in by emailed one-time PIN works, and the admin dashboard opens.
- The event is still `draft` and Facebook Login voting is off. The only settings changed since deployment are the Facebook page and Messenger links (section 4).

**Development sign-in cannot be used in production (code review, 2026-12-10):**
- Wrangler warned that `DEV_ADMIN_EMAIL` is set at the top level of `wrangler.toml` but not in `env.production.vars`. **This is intended. Do not add it to production.** Wrangler does not pass top-level `vars` to a named environment.
- Even if it were set, the Worker ignores it unless `ENVIRONMENT` is `development` **and** the address is local (`effectiveEnvironment()` in `src/lib/http.ts`). Production sets `ENVIRONMENT = "production"`.
- In production, `/admin` accepts only a Cloudflare Access token with a valid signature, audience, issuer and expiry, for an email that is an active admin in the database.
- The tests cover the dev header, cookie, `DEV_ADMIN_EMAIL`, test clock, on-screen codes and Turnstile bypass.

**Static site work (uncommitted on `main`; backed up on `platform-dev` only):**
- `CDO/artists/index.html`: a new recruitment page.
- `index.html`: the event date corrected to Jan 29, 2027, 6 PM at MOGCHS, and the dead "Event Details" button now links to `CDO/artists/`.
- `CDO/index.html`: a link to the competition.
- `_config.yml`: keeps `platform/` off the public website.

**These go live only when merged to `main`. That requires approval.**

## 4. Cloudflare: what is set up (no secrets here)

| Item | State | Value |
|---|---|---|
| Account | Signed in. Wrangler authenticated on Alfred (`npx wrangler login`) | |
| Zone `lightthemic.com` | Added. GoDaddy nameservers changed to Cloudflare (2026-12-10) | **Active** (confirmed in the dashboard). Nameservers `rodney.ns.cloudflare.com` and `tiffany.ns.cloudflare.com`, confirmed through Cloudflare and Google public DNS |
| Main site DNS | Points to GitHub Pages: `A` records `185.199.108.153`, `.109.153`, `.110.153`, `.111.153`, plus `www`. Keep **DNS only** (grey cloud) | `-SiteCheck` passed |
| R2 | Enabled | Bucket `ltm-media` **created** (Phase 1) |
| Zero Trust team domain | Created | `rough-cake-5de6.cloudflareaccess.com` (saved in `wrangler.toml`) |
| Access application | **Light The Mic Admin**, protecting `https://vote.lightthemic.com/admin` | Policy **Light The Mic Administrators** |
| Access AUD tag | Saved in `wrangler.toml` | `77acffcd65c53e2d477812fd99b08e9d4114e377212a2a1838d9acfd1f989326` |
| D1 database `ltm-platform` | **Created** (Phase 1), migrations `0001` and `0002` applied | ID saved in `wrangler.toml` (not a secret) |
| Worker `ltm-platform` at `vote.lightthemic.com` | **Deployed** 2026-12-10 | Live checks passed. Event in draft |
| Turnstile widget | **Created** (reported 2026-12-11) | Site key (public) saved in `wrangler.toml`. Secret key only at the Phase 2 hidden prompt |
| Meta app | Facebook OAuth settings configured | Privacy Policy URL and category (Community & Government) saved. Meta refuses the data deletion URL on `/privacy`, with and without the `#` part, although its Sharing Debugger gets HTTP 200 from that page. The cause is not confirmed. Retry with `/data-deletion` after it is deployed |

The AUD tag and team domain identify the admin sign-in application. They are not secrets.

**Secrets:** none are stored anywhere in the repository. They are set only in Cloudflare by `-Deploy`, using hidden prompts.

| Secret | Status |
|---|---|
| `HASH_SALT`, `STATUS_SECRET` | Set during Phase 2 (generated by `-Deploy`). **Never change after launch** |
| `TURNSTILE_SECRET` | Phase 2 prompt. Confirm with `npx wrangler secret list --env production` (shows names only) |
| `RESEND_API_KEY` | **Set** (2026-12-10). Domain-restricted key with Sending access, for the verified domain `mail.lightthemic.com`. A direct test email arrived. The matching sender, `noreply@mail.lightthemic.com`, is deployed (reported by Darren, 2026-12-10). The platform's own emails are not tested yet |
| `FACEBOOK_APP_SECRET` | Not set. Leave it unset until Facebook voting is approved |

**Official Facebook links (saved in Admin, then Settings, and verified by Darren, 2026-12-10):**
- Facebook page: `https://www.facebook.com/lightthemic/`
- Messenger: `https://m.me/lightthemic`

**Facebook settings for Meta (exact values):**
- Valid OAuth Redirect URI: `https://vote.lightthemic.com/auth/facebook/callback`
- Permission: `public_profile` only. No email permission, no JavaScript SDK, no embedded browser login.
- Data Deletion Instructions URL: `https://vote.lightthemic.com/data-deletion` (after deployment)
- Privacy Policy URL: `https://vote.lightthemic.com/privacy` (saved)

## 5. Outstanding issues

**MUST BE RESOLVED BEFORE CDO VOTING OPENS (January 11, 2027, 6:00 PM PHT). Voting opens by itself at that time once the event is active.**
   - **What happened (live test, 2026-12-10):** Darren reports voting first for Test Adult One (`LTM-TEST-0001`), and a second vote being refused. The live database (read 11:19 PM and 11:35 PM Central) holds one counted vote, for Test Youth One (`LTM-TEST-0002`, slug `test-youth-one`), and none for Test Adult One.
   - **Also:** only one voting code was ever sent, so the second vote was probably refused by the page remembering the first, not by a new email verification. That case is covered by automated tests but has not been seen live.
   - **Code review:** the page, the vote request, the stored vote and the thank-you message all use the same artist address. No way for a vote to reach another artist was found. The likely explanation is that Test Youth One's page was open, but this is **not proven**.
   - **To resolve:** in the test event, with voting open, vote on `/test-r7k2m9/test-adult-one` in a new private window and note the name in the thank-you message. Then, in another new private window, vote on `/test-r7k2m9/test-youth-one` with the same email and a new code: it must be refused. Read the live `votes` table and confirm the new vote is for `LTM-TEST-0001`. If it is not, do not let voting open: fix the cause first.

00000. **Coordinator role (requested by Darren for the CDO ministry coordinator, 2026-12-11).** A coordinator works on one event only: applications, guardian consent, approval, communication, promotional materials and the audit page. Settings, opening or closing, votes, results, export, users and other events are refused. `test/events.test.ts` tries each of them.
   - Needs migration `0003_coordinator_role.sql` before deployment. Each person also needs their email in the Cloudflare Access policy **Light The Mic Administrators**. Personal emails are not written in this repository.
   - Do not give a coordinator the **Event admin** role: it can change settings, open the event, remove votes and choose finalists.

0000. **Promotional graphics upgrade (design approved by Darren; DEPLOYED from `4867735`, 2026-12-11; all live checks passed).** The promo page (`/admin/e/<event>/promo`) has live previews, single downloads and **Generate All Materials (ZIP)**: Facebook post, Story, website banner, A4 flyer at 300 dpi and a plain QR code.
   - Code: `public/static/js/promo-recruit.js`. Official artwork: `public/static/promo/logo.webp` and `default-background.png`. Every event detail comes from the event settings. Artist posters (`promo.js`) keep their old design.
   - Every QR code is decoded before download. It must be drawn in whole pixels: fractions left pale lines in the A4 code, and the check refused it. `test/promo.test.ts` covers this with the real QR libraries.
   - The background is 1672 x 941 pixels, so the photo is soft on the A4 flyer. Replace it with one at least 4000 pixels wide when available, keeping the same composition.

000. **Registration security check fix (2026-12-10). DEPLOYED from `dd57133`; 69 tests and the live checks passed, and the under-18 registration then worked (reported by Darren).** In the live test, resubmitting the form always failed with "Please complete the security check and try again", although Turnstile showed "Success!".
   - **Cause:** a Turnstile token works once, and the server uses it up even when it then refuses the form. The page never asked for a new token, so every later attempt sent the used one.
   - **Fix** (`public/static/js/common.js`, shared by every event): each attempt waits for an unused token, and the check is renewed after every attempt. Entries and the photo stay in the form. A double tap sends once. The server check is unchanged and still required. In `vote.js`, a lost connection no longer leaves the voting button stuck.
   - **Tests:** `test/security-check.test.ts` runs the real script against the real Worker with single-use tokens. It does not test Cloudflare's own widget.
   - **Adult approval email:** resolved. All emails arrived (reported by Darren). Yahoo put one in spam; Gmail delivered to the inbox. Tell artists and voters to check spam.

00. **Event settings for any city (approved by Darren to build, 2026-12-10). DEPLOYED from `b6e3409`; all live checks passed (reported by Darren).** Committed and pushed as `af718e7`. All 63 tests and the type check passed (run by Darren, 2026-12-10).
   - **Why:** the temporary event `test-r7k2m9` was active but showed CDO's Jan 11, 2027 deadline and prizes.
   - **Cause, from the code:** nothing on the registration page was hardcoded. Creating an event copied every CDO setting, including dates and prizes. A save stores the status, dates and prizes together, so the save that opened the event contained CDO's values. The live audit records (read 2026-12-10) show four saves of `test-r7k2m9`, and every one contained CDO's dates and prizes. So different values were never stored: an outdated tab did **not** overwrite them, and they were not saved to CDO by mistake (CDO has one save, which only added the Facebook and Messenger links). Why they were missing from the saves is not known. Refused saves leave no record, and the old form then put the stored prizes and event date back, which is one possible reason.
   - **The six fixes:**
     1. New events start with empty dates, prizes, currency, ages, finalist numbers and rules. Only general settings can be copied.
     2. Opening needs a complete event and a confirmation on a review page (`/admin/e/<event>/open`). An incomplete event takes no registrations, even if its status is active.
     3. Rules belong to each event and are shown at `/<event>/rules`. The registration form links there, no longer to the unpublished recruitment page.
     4. A save from an outdated tab is refused. A refused save keeps everything typed.
     5. Country, time zone (with daylight saving time), currency, registration prefix, eligibility note, finalist wording, promotional text, phone format and home page now follow each event.
     6. `test/events.test.ts` runs events in Kenya and the United States next to CDO 2027.
   - **CDO 2027 is not changed by any of this.** It has no rules stored yet, so it cannot open until `content/cdo-2027-rules.txt` (copied from the recruitment page) is pasted into Settings. That needs Darren's approval.
   - Its rules say voters verify with an email code only (Darren's decision, 2026-12-10). Add Facebook to the rules only once Facebook voting is approved and working. The recruitment page `CDO/artists/index.html` (not published yet) says the same. Keep the two in step.
   - The privacy notice no longer speaks only of the Philippines. Before the first event in another country, check that country's privacy and child protection requirements. The guardian rule stays at under 18 everywhere.
   - After deployment `test-r7k2m9` stops taking registrations until its settings are corrected and rules are added.
0. **Email, Facebook and data deletion changes: DEPLOYED (approved and run by Darren) from commit `b0f6c2d`.** 47 tests and all live checks passed.
   - **Open problem: Meta's Sharing Debugger gets 403 from `/data-deletion`,** although the live checks get 200. `/privacy` returned 200 to Meta earlier. The code treats both pages the same and has no user-agent or bot rule, and the live `robots.txt` blocks only `/admin`, `/s/` and `/api/`.
   - Cloudflare checked by Darren: Bot Fight Mode is off, the Meta crawlers are allowed in AI Crawl Control, and Security Events shows no block matching Meta's attempts. Browser Integrity Check is on. No security settings were changed.
   - Tests run by Darren, 2026-12-10: Wrangler recorded genuine Meta requests answered with HTTP 200, while the debugger showed 403. It also shows 403 for `/health`, a CSS file and `/privacy` on `vote`, so page content is not the cause. `lightthemic.com/CDO/` returns 206 with a working preview. A Facebook post accepts a `vote` link without a warning, but shows no title, description or image.
   - **Conclusion:** Meta's preview system refuses the whole `vote.lightthemic.com` address. The reason is not confirmed, but is most likely on Meta's side.
   - **Proposed (not approved, not built):** a separate sharing address such as `artists.lightthemic.com`, for public artist pages of every event. First prove that Meta accepts it with a small test page that has no data. Also ask Meta to review `vote`.
   - **This does not block** Resend, the deletion tool, registration, admin or email voting. It does block Facebook Login setup and artist sharing. Do not print or share artist QR codes or posters until the sharing address is settled, because they contain the artist page address.
   - Until then, share the recruitment page on `lightthemic.com`, not `vote` links. It has a preview title and description, but no image yet.
   - **`/data-deletion` page:** public in every event status, linked from `/privacy`, and checked by `-Verify`. Parser check, all 47 tests and the type check passed (run by Darren). Backed up in commit `dbd537e`.
   - **Resend disclosure:** the privacy notice now names Resend as the email delivery service (approved by Darren; commit `b0f6c2d`).
   - **There is no deletion tool in the admin area.** Withdrawing an application hides it but does not delete it, and the 12-month deletion promised in the privacy notice is not automatic. Until a tool exists, each request must be completed by hand in D1 and R2 within the promised 30 days. Build and test one before opening registration.
   - Vote-code emails saved the voter's full address in the `notifications` table, against the privacy notice. Now only `*@domain` is saved. No voter was affected, because voting has never been open.
   - Without an email provider, voters were told a code was sent. In production they now get an error.
   - The Facebook sign-in callback did not check `facebook_voting_enabled`. It now does.
   - Emails to Resend now include a `User-Agent` header, because the API may refuse requests without one (not confirmed against their documentation).
   - A test covers the email and Facebook fixes, except the missing-provider case. **46 tests passed, 0 failed, and the type check passed** (run by Darren, 2026-12-10). Backed up in commit `44f3105`.
1. **Setup script: Phases 1 and 2 have both run.** Fixes made along the way:
   - **Parser error:** caused by a non-ASCII arrow that Windows PowerShell 5.1 read as a quote mark. The script is now plain ASCII.
   - **Draft fix (2026-12-10):** the seed used to create the event as `active` and set it to `draft` in a second step, so a failure in between could leave it open.
     - `seed-cdo-2027.sql` now creates it as `draft`. Only the development seed (`seed-dev-admins.sql`) opens it, for local use and tests.
     - Phase 1 and Phase 2 both stop if the production event is not `draft`.
     - A new test checks that a freshly seeded event refuses registration and voting.
   - **Hidden output fix (2026-12-10, after the checks in section 3):** `Invoke-WranglerVisible` was called inside `if (...)`, so PowerShell captured Wrangler's output. That hid its questions and could report a failed bucket, migration, seed or secret upload as successful. Each call now stands on its own line and is followed by a `$LASTEXITCODE` check.
   - **Secret overwrite guard (2026-12-10, after Phase 1):** if Cloudflare's secret list cannot be read, Phase 2 now stops when registrations or voters exist. Before, it would have generated new `HASH_SALT` and `STATUS_SECRET` values.
   - The tests do not cover this script. Repeat the parser check (section 6, step 1) whenever it changes.
2. Done: the zone is Active, and the main site and 500 Peso Challenge passed `-SiteCheck`.
3. Done: the Turnstile widget is created and its site key is saved.
4. **Before enabling Facebook voting (later):**
   - Consider a self-service "delete my voting data" button. Voter identities are stored only as hashes, so an emailed deletion request cannot be matched to a record without the person's help.
5. **Capacity (later decision):**
   - The free Workers plan allows 100,000 requests a day. Workers Paid ($5/month) may be needed during Jan 11 to 22.
   - Resend's free plan sends 100 emails a day (check their current pricing). Each new voter needs one code email, so this is likely too low for public voting. **Decide before Jan 11.**
   - The recruitment page `https://lightthemic.com/CDO/artists/` is linked from the settings but is not published until the site changes are merged to `main`. The registration form no longer depends on it once item 00 is deployed, but recruitment QR codes do: publish it, or clear the recruitment page URL in Settings.
6. When two identical registrations arrive at the same moment, one is refused. That can leave a gap in registration numbers. This is cosmetic and expected.

## 6. Exactly how to resume (run from `C:\Users\user\Projects\Light-The-Mic\platform`)

```powershell
cd C:\Users\user\Projects\Light-The-Mic\platform
git status                      # should be on branch platform-dev
npm install                     # only if node_modules is missing
```

**Step 1. Check the setup script parses** (must print `Parse errors: 0`):
```powershell
$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile("$PWD\scripts\production-setup.ps1",[ref]$null,[ref]$e); "Parse errors: $($e.Count)"; $e | % { "$($_.Extent.StartLineNumber): $($_.Message)" }
```

**Step 2. Run the tests and type check** (expect 63 passing, no errors):
```powershell
npm test; npm run typecheck
```

**Step 3. Check the existing website** (read-only; also checks nameservers and GitHub Pages records):
```powershell
npm run setup:production -- -SiteCheck
```
Also confirm in the Cloudflare dashboard that `lightthemic.com` shows **Active**.

**Step 4. Turnstile widget: already created.** In the Cloudflare dashboard, confirm hostname `vote.lightthemic.com` and Managed mode.
- Have the secret key ready for Phase 2.
- Do not paste the secret key into chat.

**Step 5. Phase 1: prepare. DONE 2026-12-10; no need to repeat.** For reference (it creates the database and bucket, applies migrations, creates the event as **draft**, adds the super admin; does **not** deploy):
```powershell
npm run setup:production
```
- Type `PREPARE`.
- If Wrangler asks to add the database or bucket to your config, answer **No**.
- Answer **Yes** to applying migrations, and to running the event SQL file if asked.
- Enter the Turnstile **site** key (optional), the Facebook App ID (optional) and the super admin email. The email must be in the Access policy.
- Send the output for review.

**Step 6. Phase 2: secrets and deploy. First deployment DONE 2026-12-10.** Use the same commands for later updates while the event is in draft. Each deployment needs Darren's explicit approval:
```powershell
npm run vendor; npx wrangler deploy --env production --dry-run     # builds only; nothing is uploaded
npm run setup:production -- -Deploy     # hidden prompts for secrets; type DEPLOY
npm run setup:production -- -Verify     # read-only live checks; wait a few minutes after deploying
```
- The dry run must list `ENVIRONMENT` as `production` and must not list `DEV_ADMIN_EMAIL`.
- Secrets that already exist are kept. `HASH_SALT` and `STATUS_SECRET` must say "already set". Paste the Resend key at its hidden prompt once the domain is verified. Leave the Facebook App Secret blank.
- If Wrangler asks to create the `ltm-platform` Worker, answer **Yes**.
- If it asks for `PREPARE` instead of `DEPLOY`, npm dropped the option: press Ctrl+C.

**Step 7.** Save the Meta URLs listed in section 4.

## 7. Backup branch

- Work is committed to the branch `platform-dev` and pushed to GitHub (`origin/platform-dev`).
- GitHub Pages builds only from `main`, and the repo has no GitHub Actions, so pushing this branch changes nothing live.
- To restore on another machine:
```powershell
git clone https://github.com/pastorlucas/Light-The-Mic.git
cd Light-The-Mic; git checkout platform-dev; cd platform; npm install
```
- Excluded from git, and recreated locally as needed:
  - `node_modules/` and `.wrangler/` (local database)
  - `.dev.vars`, `scripts/seed-production-admin.sql` and `*-results.txt`
  - vendored fonts and JS (`npm run vendor`)

## 8. Standing rules

- No deployment, DNS change, purchase or merge to `main` without explicit approval.
- Keep registration and voting closed in production (event status `draft`) until Darren explicitly authorizes opening them. Approval to deploy is not approval to open.
- Do not modify the existing website or the 500 Peso Challenge.
- Never weaken security checks, guardian consent, voting protections or competition rules, and never remove tests to make them pass.
- Keep Facebook voting disabled until Meta approves the app and it passes production testing.
- Secrets go only into Cloudflare, through hidden prompts. Never into files, chat or git.
- Keep `scripts/production-setup.ps1` plain ASCII.
