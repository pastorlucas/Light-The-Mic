# Light The Mic: Artist Competition Platform

A reusable, multi-event system for Light The Mic artist competitions. It handles:

- recruitment and registration
- human review
- Messenger-first communication with participants
- public artist pages
- verified daily voting
- finalist selection
- promotional graphics

**CDO 2027** is the first event: Friday, January 29, 2027, 6:00 PM PHT, at Misamis Oriental General Comprehensive High School, Cagayan de Oro.

The platform runs on **Cloudflare Workers + D1 + R2** at `vote.lightthemic.com`. The static site (GitHub Pages) stays as it is. The repo-root `_config.yml` keeps this folder off the website.

## Events in any city or country

Everything an event offers is stored with that event and edited in Admin, then Settings. No code change or deployment is needed for a new city.

| Per event | Notes |
|---|---|
| Name, city, country, venue, registration prefix | The prefix must be different for every event, and is fixed after the first registration |
| Time zone (`Region/City` name) and all dates | Times are entered and shown on the event's own clock, including daylight saving time. The voting day resets at the event's own midnight |
| Currency and prizes | Up to five prizes, whole amounts |
| Ages, age date, other requirement, group size, video length, categories | |
| Finalist numbers (public and judges) | |
| Rules | Shown at `/<event>/rules` and linked from the registration form |
| Promotional text, recruitment link, Facebook and Messenger links | |
| Listed on the home page or not | Leave off for private tests |

**Creating an event:** Admin, then Create a new event. It starts as a draft with empty dates, prizes, currency, ages, finalist numbers and rules. Only general settings can be copied from another event (`COPYABLE_SETTINGS` in `src/lib/config.ts`).

**Opening an event:** choosing `active` in Settings saves and then shows a review page with everything the public will see. The event opens only after an administrator confirms there, and only when nothing is missing (`setupProblems()` in `src/lib/setup.ts`). An incomplete event takes no registrations, whatever its status.

**Outdated tabs:** every save changes the event's `settings_version`. A form opened before the latest save is refused and nothing is stored, but what was typed stays on screen.

**For developers:** use `e.zone` for local times and `money(amount, currency)` for amounts. `DEFAULT_CONFIG` must never hold one city's details: a test checks this.

## Schedule (CDO 2027, Philippine time; all values editable in admin Settings)

| When | What happens automatically |
|---|---|
| When an admin sets the event to `active` (needs authorization; it is created as `draft`) | Registration opens |
| Mon Jan 11, 12:00 noon | Registration and video links close |
| Mon Jan 11, 4:00 PM | Artist corrections close |
| Mon Jan 11, 6:00 PM | Voting opens; no new contestants after this |
| Fri Jan 22, 6:00 PM | Voting closes |
| Jan 22–23 | Lock results → judges → propose → confirm → publish finalists |
| Fri Jan 29, 6:00 PM | Live finals |

## Run locally

Requires Node 23.6+ (22.18+ also works). No Cloudflare account is needed locally.

```bash
cd platform
npm install                 # wrangler, typescript, QR libraries, Anton font
npm test                    # unit + full end-to-end tests (Node built-in test runner + node:sqlite)
npm run typecheck
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run db:seed:local       # CDO 2027 event + dev admins (admin@example.org, cdo-admin@, judge1@, judge2@)
npm run dev                 # http://localhost:8787
```

Useful local URLs:

- `http://localhost:8787/cdo-2027/register`: the registration form
- `http://localhost:8787/admin/dev`: **dev switcher**. Pick which admin you are, and set a **test clock** to jump to the review window, voting days or after voting closes.
- `http://localhost:8787/admin`: the admin dashboard
- Emails are not sent without `RESEND_API_KEY`. The console prints them, and they are logged as `skipped`. In development the email voting code is also returned to the page.

To test on a phone over your Wi-Fi, run `npx wrangler dev --ip 0.0.0.0` and open `http://<your-PC-IP>:8787`.

## What the tests cover (`test/`)

- `unit.test.ts`:
  - schedule boundaries to the second
  - Manila calendar days
  - YouTube and Facebook link formats
  - ages 16–35 on Jan 29
  - guardians for minors
  - groups of up to 10 performers
  - registration ID format
  - finalist ranking, the tie-at-cut-off logic and judge aggregation
  - duplicate prevention
  - Gmail alias normalisation
  - message templates
- `integration.test.ts` runs the real Worker against an in-memory database:
  - registrations (adult, minor, group) with sequential `LTM-CDO-000N` IDs
  - confirmation page
  - private photos
  - role- and event-scoped admin access
  - Facebook/Messenger URL settings
  - guardian verification blocking approval
  - request correction → resubmit → approve
  - the correction deadline
  - Messenger template logging and contact status
  - "no new contestants after voting begins"
  - public pages without private data
  - the broken-video replacement flow
  - email-verified voting with one vote per day
  - Gmail-alias double votes
  - held suspicious votes
  - lock rules
  - judges' picks
  - duplicate and incorrect finalist selections
  - confirm-before-publish
  - the judging-panel tie-break
  - CSV export and audit log

- `events.test.ts` runs several events side by side (Kenya in KES, the United States in USD with daylight saving time, and CDO 2027):
  - CDO 2027's stored dates, prizes and draft status are unchanged
  - a new event inherits no dates, prizes or rules, and its public pages show no CDO details
  - an incomplete event can't open or take registrations; opening needs the review page
  - saves from outdated tabs are refused, also when two arrive at the same moment
  - a refused save keeps everything that was typed
  - voting days follow each event's own midnight, also when the clocks change
  - registration prefixes are unique
  - the home page never shows unlisted events
- `promo.test.ts` runs the recruitment graphics generator with two different events: only the event's own details appear, everything fits, the real QR checker reads every QR code, and the ZIP file is valid
- `security-check.test.ts` runs the registration form's browser script with single-use security check tokens: applicants can correct mistakes and resubmit, and a used token is never accepted

## Credentials and accounts still needed (all free tiers; nothing purchased)

| Item | Needed for | Where it goes |
|---|---|---|
| Cloudflare account | Hosting, D1, R2, Turnstile, Access | n/a |
| DNS for `lightthemic.com` on Cloudflare (**requires your authorization**) | `vote.lightthemic.com` | GoDaddy nameserver change |
| D1 database id, R2 bucket | Production data | `wrangler.toml` `[env.production]` |
| Cloudflare Access app + team domain/AUD | Admin login | `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` |
| Turnstile site key + secret | Bot protection | `TURNSTILE_SITE_KEY` var, `TURNSTILE_SECRET` secret |
| Resend API key + verified `mail.lightthemic.com` sending domain | Emails and vote codes | `RESEND_API_KEY` secret |
| Random secrets | Hashing, status links | `HASH_SALT`, `STATUS_SECRET` secrets (`openssl rand -hex 32`) |
| Meta app (optional, later) | "Verify with Facebook" voting | `FACEBOOK_APP_ID` var, `FACEBOOK_APP_SECRET` secret; enable in Settings |
| Facebook page URL and Messenger link | Follow and Messenger buttons | Admin → Settings (no deploy needed) |
| Admin and judge emails | Access | Copy `scripts/seed-production-admin.sql.example` |

**Email volume:** the Resend free tier allows 100 emails/day and 3,000/month. Email-verified voting sends one code per voter per new device or session, so a busy voting period may need a paid plan (about US$20/month) for Jan 11–22. That needs your decision first. Facebook verification, once Meta approves it, sends no email.

## Production deploy (only with authorization)

Follow **[DEPLOYMENT.md](DEPLOYMENT.md)**. Setup is automated by `npm run setup:production`, in three phases: prepare, then `-Deploy`, then `-Verify`. The event starts as **draft**, so registration and voting stay closed while `/privacy` is public.

Test every QR code with a phone **after** the production URL is live, before printing or posting.

## Development shortcuts cannot run in production

The dev sign-in switcher, `X-Dev-Admin` header and cookie, `DEV_ADMIN_EMAIL`, the test clock (`X-Dev-Now` / `ltm_dev_now`), on-screen vote codes, the Turnstile bypass and non-Secure cookies are **all** turned on in one place: `effectiveEnvironment()` in `src/lib/http.ts`. Two conditions must both hold:

1. `ENVIRONMENT = "development"`.
2. The request is addressed to `localhost`, `127.0.0.1` or a private LAN address.

In every other case the Worker runs as production, including a deploy that forgot `--env production`. Production requires Cloudflare Access, and it rejects registrations and votes when Turnstile is not configured. `npm test` checks this.

## Privacy and safety design

- Private details are kept in `artists` and `guardians`. The public tables are separate: `artist_profiles`, with `published=1` and approved artists only.
- Minors:
  - Approval needs guardian consent, verified by an admin, with method and note recorded.
  - Messages include the guardian.
  - The city can be hidden.
- Photos are served only for published artists or through the artist's private status link.
- Only a hash of each status link is stored, and admins can regenerate links.
- Voting:
  - Turnstile, rate limits, one vote per verified voter per local day of the event (enforced by a database constraint).
  - Suspicious votes are held for human review.
  - Results cannot be locked while held votes remain.
- Registration protection:
  - Turnstile and a honeypot field stop bots.
  - A limit of 100 registrations per hour per connection, enough for a whole youth group on one church Wi-Fi.
  - One entry per artist or group. An entry is refused when:
    - its stage name is already registered (ignoring case, accents and punctuation), or
    - the same person already has a solo entry (same full name, date of birth and mobile or email).
  - Withdrawn entries don't count, and corrections can't rename an entry to another artist's name.
  - **Allowed:** a solo artist may also enter or perform in groups; one leader may manage several groups; family members may share a phone or email.
  - **Database-level protection** (`migrations/0002_registration_keys.sql`): each entry claims unique keys in the same atomic batch that creates or edits it. Contact details are stored in those keys only as salted hashes. If two identical forms arrive at the same moment, only one is stored. The other gets a friendly message, and its photo is deleted. It still uses up a registration number, so the numbers can have a gap.
- Every admin action is written to the audit log. CSV exports are protected against spreadsheet formula injection.
