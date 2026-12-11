# Production deployment: vote.lightthemic.com

**Status: live since 2026-12-10, with the event in draft (registration, voting and Facebook voting closed). Every further deployment, and opening the event, needs approval.**

## Progress record

| Step | Status | Details |
|---|---|---|
| 1. Zone added to Cloudflare | Done (reported 2026-12-10) | `lightthemic.com` |
| 2. GoDaddy nameservers changed to Cloudflare | Done. **Zone Active** (confirmed in the dashboard) | `rodney.ns.cloudflare.com` and `tiffany.ns.cloudflare.com`, confirmed through Cloudflare and Google public DNS. `-SiteCheck`: all seven checks passed, including the ₱500 Challenge |
| 3. R2 enabled | Done (reported 2026-12-10) | Bucket `ltm-media` created in Phase 1 |
| 4. Zero Trust Access application | Done (reported 2026-12-10) | Name: **Light The Mic Admin**. Protected URL: `https://vote.lightthemic.com/admin`. Policy: **Light The Mic Administrators** |
| 4a. Access team domain | Done (2026-12-10) | `rough-cake-5de6.cloudflareaccess.com`, saved in `wrangler.toml` |
| 4b. Access AUD tag | Done (2026-12-10) | 64 hex characters, saved in `wrangler.toml` |
| 5. Turnstile widget | Done (reported 2026-12-11) | The site key (public) is saved in `wrangler.toml`. The secret key is entered only at the hidden Phase 2 prompt |
| Off-site backup | Done (2026-12-10) | Branch `platform-dev` on GitHub. The first deployment was built from `0b16b05`. `main` unchanged at `fae5af7` |
| 6. `npx wrangler login` | Done (reported 2026-12-10) | |
| Setup script fix | Done (2026-12-10) | First run failed with a ParserError. A `→` character read as Windows-1252 turned into a quote mark. The script is now plain ASCII. `npm run setup:production -- -SiteCheck` checks the existing site read-only |
| Draft fix | Done (2026-12-10). 45 tests passed, 0 failed; type check passed; parser 0 errors (run by Darren) | The event is now created as `draft` in one step, and Phases 1 and 2 stop if it isn't `draft` |
| Hidden output fix | Done (2026-12-10). Phase 1 ran with it | Wrangler's questions were hidden and some failures could be reported as success. Every Wrangler step now shows its output and stops on failure |
| 7. Phase 1 (prepare, no deploy) | **Done** (run by Darren, 2026-12-10) | D1 and R2 created, `database_id` saved, both migrations applied, event confirmed `draft`, super admin added, all site checks passed. Wrangler's `DEV_ADMIN_EMAIL` warning is intended: never add it to production |
| Secret overwrite guard | Done (2026-12-10) | Phase 2 stops rather than regenerating `HASH_SALT` and `STATUS_SECRET` if the secret list can't be read and registrations or voters exist |
| 8. Phase 2 (secrets + deploy) | **Done** (approved and run by Darren, 2026-12-10) | `vote.lightthemic.com` is live, event in draft |
| 9. Phase 3 (verify) | **Done** (2026-12-10) | All live checks passed. Access one-time PIN sign-in and the admin dashboard work |
| 10. Meta URLs | **Partly done** | Privacy Policy URL and category saved. Meta refuses `https://vote.lightthemic.com/data-deletion` while its crawler gets 403 (step 12) |
| 11. Facebook page and Messenger links | **Done** (2026-12-10) | `https://www.facebook.com/lightthemic/` and `https://m.me/lightthemic`, saved in Admin, then Settings |
| 12. Email and Facebook fixes, and the `/data-deletion` page | **Deployed** from commit `b0f6c2d` (approved and run by Darren). 47 tests and all live checks passed | Meta's crawler gets 403 from `/data-deletion`: see `PROJECT_HANDOFF.md`, section 5, item 0 |
| 13. Outgoing email (Resend) | **In progress** (2026-12-10) | `mail.lightthemic.com` verified, key tested and stored, and the sender `noreply@mail.lightthemic.com` deployed (reported by Darren; all live checks passed). The temporary event `test-r7k2m9` was made active, but showed CDO dates and prizes. It is back in draft (reported by Darren, 2026-12-10), and the full test is **paused** until step 15 is deployed |
| 14. Sharing address test | Written (2026-12-10). **Not run, not deployed. Needs approval** | See "Sharing address test" below |
| 15. Event settings for any city (six fixes) | Committed as `af718e7`; 63 tests and the type check passed (2026-12-10). **Deployed** from `b6e3409`, all live checks passed (approved, run and reported by Darren) | No database migration. Next: correct the dates, prizes and rules of `test-r7k2m9`, and paste `content/cdo-2027-rules.txt` into the CDO 2027 rules field (Darren's approval needed; the event stays in draft). See `PROJECT_HANDOFF.md`, section 5, item 00 |

### Sharing address test

Meta's preview system refuses `vote.lightthemic.com` (`PROJECT_HANDOFF.md`, section 5, item 0). `share-test/` is a separate, temporary Worker that checks whether it accepts `artists.lightthemic.com`. It has no database, secrets or personal data, and does not touch the platform. Run from `platform/`:

1. Check locally (no deployment): `npx wrangler dev --config share-test/wrangler.toml --port 8790`, then open `http://localhost:8790/test/sample-artist` and `http://localhost:8790/test/sample-artist.png`.
2. **Only with Darren's approval** (creates a DNS record): `npx wrangler deploy --config share-test/wrangler.toml`
3. Check `https://artists.lightthemic.com/test/sample-artist` in Meta's Sharing Debugger.
4. Remove it afterwards: `npx wrangler delete --config share-test/wrangler.toml`. Confirm that it names `ltm-share-test`, never `ltm-platform`.

## Initial state after deployment

| Path | Who can see it |
|---|---|
| `/privacy` (with `#facebook-data-deletion`) | Public |
| `/data-deletion` | Public |
| `/health` | Public |
| `/cdo-2027`, `/cdo-2027/register`, artist pages, `/api/events/cdo-2027/*` | Hidden (404) while the event is **draft** |
| Registration API and voting API | Refuse all submissions (draft; Turnstile also fails closed until configured) |
| Facebook voting | Disabled (`facebook_voting_enabled: false`). Turned on only after Meta approval and production testing |
| `/admin` | Cloudflare Access sign-in, then the Worker verifies the Access token and the admin's role |
| Existing site (`lightthemic.com`, `/CDO/`, `/CDO/500-challenge/`) | Unchanged. It stays on GitHub Pages |

## Cloudflare resources (all free tier; nothing purchased)

| Resource | Name | Created by | Free allowance |
|---|---|---|---|
| Zone (DNS) | `lightthemic.com` | Darren | Free plan |
| Worker + custom domain | `ltm-platform` at `vote.lightthemic.com` | script (Phase 2) | 100,000 requests/day; static files free |
| D1 database | `ltm-platform` | script (Phase 1) | 5 GB, 5M reads and 100k writes/day, 7-day Time Travel backups |
| R2 bucket | `ltm-media` (photos, preview cards) | script (Phase 1) | 10 GB storage |
| Cloudflare Access application | `vote.lightthemic.com/admin` | Darren | Zero Trust Free: up to 50 users |
| Turnstile widget | `vote.lightthemic.com` | Darren | Free |
| Cron trigger | hourly | script (Phase 2, from `wrangler.toml`) | Included |

**Payment method:**
- **R2** must be enabled in the dashboard, which asks for a payment method even on the free tier.
- **Zero Trust** may ask for one when you choose the Free plan.
- Neither charges anything within the free allowances.

## Configuration

| Setting | Type | Where it lives | Source |
|---|---|---|---|
| D1 `database_id` | config | `wrangler.toml` | script |
| `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` | config | `wrangler.toml` | Darren gives them to the script |
| `TURNSTILE_SITE_KEY` | config (public) | `wrangler.toml` | Darren gives it to the script |
| `FACEBOOK_APP_ID` | config (public) | `wrangler.toml` | Darren gives it to the script (optional) |
| `HASH_SALT`, `STATUS_SECRET` | **secret** | Cloudflare only | **generated by the script.** Never shown and never stored on disk. **Never change them after launch.** Changing them breaks voter records, duplicate protection and every artist's status link |
| `TURNSTILE_SECRET` | **secret** | Cloudflare only | Darren pastes it at a hidden prompt |
| `RESEND_API_KEY` | **secret** | Cloudflare only | Darren pastes it at a hidden prompt (can be added later) |
| `FACEBOOK_APP_SECRET` | **secret** | Cloudflare only | Darren pastes it at a hidden prompt (optional) |

The script refuses to overwrite `HASH_SALT` or `STATUS_SECRET` once they exist.

**Database migrations** (applied by the script, in order):
- `0001_init.sql`: all tables
- `0002_registration_keys.sql`: duplicate-registration protection
- `0003_coordinator_role.sql`: the coordinator role

Then the CDO 2027 event and its prizes are seeded **as draft**, plus one super admin.

## Steps for Darren (need his account or authorization)

1. **Cloudflare account and zone.** Sign up or sign in at dash.cloudflare.com, then **Add a domain**: `lightthemic.com`, Free plan.
   - Cloudflare imports the current GoDaddy records. Check every record against GoDaddy before continuing:
     - the four `A` records: `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
     - `www` (GitHub Pages)
     - any `TXT` records
   - Set the GitHub Pages records to **DNS only** (grey cloud), so GitHub keeps serving and renewing HTTPS for the main site.
2. **Nameserver change. This is the DNS change that needs explicit authorization.**
   - In GoDaddy, turn off DNSSEC if it's on, then replace the nameservers with the two that Cloudflare shows.
   - Wait for Cloudflare to show the zone as **Active** (usually under an hour, up to 24 hours).
   - Then confirm that `https://lightthemic.com`, `/CDO/` and `/CDO/500-challenge/` still load, and that a test ₱500 application still submits.
   - **Rollback:** put the GoDaddy nameservers back. The GoDaddy records are left untouched.
3. **R2:** dashboard, then R2 Object Storage, then enable it (payment method prompt, $0).
4. **Zero Trust:**
   - Pick a team name, giving `<team>.cloudflareaccess.com`, and choose the Free plan.
   - Go to Access, then Applications, then Add an application, then **Self-hosted**:
     - Domain: `vote.lightthemic.com`, path: `admin` (this also covers everything under `/admin/`, which is where every admin page and action lives)
     - Policy: **Allow**, Include: **Emails**, listing the admin and judge addresses
     - Login method: One-time PIN (default)
   - Copy the **Application Audience (AUD) tag**.
5. **Turnstile:** dashboard, then Turnstile, then Add widget.
   - Hostname: `vote.lightthemic.com`, mode: Managed.
   - Keep the site key and the secret key ready.
6. **Sign in once from this PC:** in the `platform` folder, run `npx wrangler login` and approve in the browser.
7. **Run Phase 1** (prepare; does not deploy): `npm run setup:production`
   - It prompts for the Access team domain, the AUD tag, the Turnstile site key, optionally the Facebook App ID, and the super admin email.
8. **After this plan is approved and the zone is Active, run Phase 2** (secrets and deploy): `npm run setup:production -- -Deploy`
   - It prompts, with hidden input, for the Turnstile secret, the Resend key (optional) and the Facebook App Secret (optional).
   - You must type `DEPLOY` to continue.
   - On the very first run, Wrangler may ask whether to create the `ltm-platform` Worker for the secrets: answer **yes**. It creates an empty Worker with no route, which the deploy then replaces.
   - Deploying creates the `vote` DNS record and certificate automatically.
9. **Run Phase 3** (live checks; read-only): `npm run setup:production -- -Verify`
10. **Meta settings:**
    - Data Deletion Instructions URL: `https://vote.lightthemic.com/data-deletion`
    - Privacy Policy URL: `https://vote.lightthemic.com/privacy`
    - Then save. Meta checks that the URL is reachable, so it works only after step 9.

## What the script automates

- Checks Node, the Cloudflare login, `npm test` and `npm run typecheck`, and stops on any failure.
- Creates or reuses the D1 database and R2 bucket, and writes the database id into `wrangler.toml`.
- Validates and saves the Access, Turnstile and Facebook App ID settings.
- Applies the migrations, seeds the event as **draft** and adds the super admin. It never opens an event, and both Phase 1 and Phase 2 stop if the event is not `draft`. (After opening is authorized, code updates therefore use `npm run deploy:production`, which has no draft check.)
- Generates the hashing and status-link secrets. Each secret is uploaded through a temporary file outside the project, which is overwritten and deleted immediately.
- Deploys: vendor files, tests, type check, then `wrangler deploy --env production`. Production only: `workers_dev = false`, and the development Worker now has a different name, so an accidental plain `wrangler deploy` can't replace the live site.
- Live checks:
  - `/privacy` and the Facebook deletion section are public
  - event pages, registration, public data and voting are closed
  - `/admin` requires Access
  - no development switcher
  - Facebook voting is off

## Later steps (each needs separate approval)

| Step | Needs |
|---|---|
| Email (Resend) | Account. Domain verification records added in Cloudflare DNS. `RESEND_API_KEY`. Free tier is 100 emails/day; see the README about the voting period |
| Open registration | **Darren's explicit authorization, separate from deployment approval.** Then Admin, then Settings, then Status: `active`, then confirm on the review page (the event's rules must be filled in first). First run a full test registration in production, then set it back to draft and delete it |
| Facebook voting | Meta approval. `FACEBOOK_APP_ID` and secret set. Production test on Android and iPhone inside the Facebook and Messenger apps. Then Admin, then Settings, then enable Facebook voting |
| Publish site changes | `CDO/artists/`, the date fixes in `index.html` and `CDO/index.html`, and `_config.yml`. These are still uncommitted and need a git push |
| Voting-period capacity | Free Workers allow 100,000 requests/day. If promotion is very successful, Workers Paid ($5/month) may be needed for Jan 11–22. That decision needs approval |

## Backups and rollback

- **Before opening registration:** `npx wrangler d1 export ltm-platform --remote --env production --output backup-YYYYMMDD.sql`. Keep the file private: it contains personal data.
- **Undo a bad deploy:** `npx wrangler rollback --env production`
- **Close everything immediately:** Admin, then Settings, then Status: `draft`. Or run `npx wrangler d1 execute ltm-platform --remote --env production --file=./scripts/production-draft.sql`.
- **Restore the database to a point in time:** `npx wrangler d1 time-travel restore ltm-platform --env production --timestamp <ISO time>` (last 7 days on the free plan).
