# Deployment and configuration

## 1. Hosting choice

Free option: see [FREE-HOSTING.md](FREE-HOSTING.md) (Docker on an always-free server or PC).


The app is a standard Next.js server plus PostgreSQL. Two things drive the hosting choice:

* **Document storage** – only the `local` storage driver exists today (private directory on disk,
  `STORAGE_LOCAL_DIR`). It needs a **persistent disk**, so deploy on a VM / container host with a volume
  (e.g. a cloud VM, Render/Railway/Fly with a volume, or on-premises). Serverless platforms such as Vercel
  have no persistent disk: before using Vercel, add an S3 / Supabase Storage driver in
  `src/lib/server/storage.ts` (interface already defined).
* **Long AI calls** – reading a multi-page PDF can take 1–3 minutes; the host must allow long requests
  (Vercel Hobby limits would cut them off).

Recommended: one VM/container running `npm start` behind HTTPS (Nginx/Caddy), a managed PostgreSQL
(e.g. Supabase Postgres, RDS) with automated backups, and `npm run worker:email` as a second process.

```bash
npm ci
npx prisma migrate deploy
npm run db:seed          # creates roles, document types, verifier slots, initial super admin
npm run build
npm start                # set PORT if needed
npm run worker:email     # separate process: polls connected mailboxes every 5 min
```

### One-click option: Render (free) + Neon

See [WEB-HOSTING.md](WEB-HOSTING.md). `render.yaml` runs the app on Render's free plan with
`STORAGE_DRIVER=database` (documents stored in PostgreSQL, no disk needed). Tables and the first administrator
are created on every start if missing; the public address comes from Render (`RENDER_EXTERNAL_URL`).

## 2. Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `APP_ENCRYPTION_KEY` | yes | 32-byte base64 key; encrypts OAuth tokens (AES-256-GCM). Keep safe – losing it disconnects mailboxes |
| `APP_BASE_URL` | yes | Public HTTPS URL, used for OAuth redirect URIs |
| `SESSION_TTL_HOURS` | no | Session lifetime (default 12) |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | first run | Initial Super Administrator (forced password change in production) |
| `SEED_SAMPLE_DATA` | no | `true` only for test environments |
| `STORAGE_DRIVER`, `STORAGE_LOCAL_DIR` | no | `local` (private folder, needs a persistent disk; `STORAGE_LOCAL_DIR`, default `./storage`) or `database` (inside PostgreSQL) |
| `MAX_UPLOAD_MB` | no | default 25 |
| `ANTHROPIC_API_KEY` | for AI | Claude API key. Without it, documents are stored and text-extracted but values must be entered manually (status *NOT CONFIGURED* is shown – nothing is faked) |
| `AI_MODEL` | no | default `claude-opus-5-5` |
| `ALLOWED_MAILBOXES` | recommended | Comma-separated company mailboxes that may be connected; any other account is refused at OAuth. Mail sent from these addresses (e.g. PLS's own purchase orders to suppliers) is treated as internal |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | for Gmail | Google OAuth client |
| `GMAIL_PUBSUB_TOPIC` | no | Enables Gmail push notifications |
| `YAHOO_CLIENT_ID`, `YAHOO_CLIENT_SECRET` | for Yahoo | Yahoo OAuth app |
| `CRON_SECRET` | for scheduling | Protects `/api/cron/email-sync` and the Gmail push endpoint |
| `CLAMAV_HOST`, `CLAMAV_PORT` | recommended | ClamAV daemon for malware scanning of uploads |

## 3. Claude API (AI document reading)

1. Create an API key at console.anthropic.com, set `ANTHROPIC_API_KEY`.
2. Documents are sent as the original PDF/image (so scanned documents are OCR-read by the model) plus the
   deterministic text layer. Output is constrained to a JSON schema; each value carries page, location
   and confidence. Values below 80 % confidence are flagged and can never count as a match.
3. Document text is treated as untrusted data. The model has no tools; instruction-like text found in a
   document is reported on the document page and never acted on.

## 4. Gmail

1. Google Cloud Console → create a project → enable **Gmail API**.
2. OAuth consent screen (Internal for Google Workspace, or External + test users), scope
   `https://www.googleapis.com/auth/gmail.readonly`.
3. Credentials → OAuth client ID (Web application). Authorised redirect URI:
   `<APP_BASE_URL>/api/email/oauth/gmail/callback`.
4. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`; in the app, *Email Integration → Connect Gmail account*.
5. Optional push: create a Pub/Sub topic, grant `gmail-api-push@system.gserviceaccount.com` *Publisher*,
   set `GMAIL_PUBSUB_TOPIC=projects/<id>/topics/<name>`, and create a push subscription to
   `<APP_BASE_URL>/api/email/gmail/push?token=<CRON_SECRET>`. Gmail watches expire after 7 days; reconnecting
   or the next sync renews them. Polling continues to work without push.

## 5. Yahoo Mail

Yahoo does not provide a REST mail API; the supported route is IMAP with OAuth2 (XOAUTH2).

1. developer.yahoo.com → create an app with **OpenID Connect** (`email`) and **Mail read** (`mail-r`)
   permissions. Yahoo reviews access to mail scopes – the integration cannot work until approved.
2. Redirect URI: `<APP_BASE_URL>/api/email/oauth/yahoo/callback`.
3. Set `YAHOO_CLIENT_ID`, `YAHOO_CLIENT_SECRET`; *Email Integration → Connect Yahoo account*.
4. Yahoo has no push; the worker / cron polls the INBOX by UID.

App passwords are **not** supported by design: no mailbox passwords are ever stored.

## 6. Scheduling email sync

Either run `npm run worker:email` (interval `EMAIL_SYNC_INTERVAL_SECONDS`, default 300), or call
`GET /api/cron/email-sync` with header `Authorization: Bearer $CRON_SECRET` from any scheduler.

## 7. Backups

* Use the managed database's automated backups / point-in-time recovery where available.
* Additionally schedule `npm run backup` (`scripts/backup.sh`: `pg_dump` custom-format dump + archive of the
  private document storage, 30-day retention) and copy `BACKUP_DIR` off-site.
* Test a restore periodically: `pg_restore --clean -d <db> pls-db-<stamp>.dump`.

## 8. Security checklist for go-live

- [ ] HTTPS only; `NODE_ENV=production` (secure cookies)
- [ ] Strong `APP_ENCRYPTION_KEY`, `CRON_SECRET`; secrets in the host's secret manager, never in git
- [ ] Super Administrator password changed; sample data not loaded
- [ ] ClamAV configured (`CLAMAV_HOST`)
- [ ] Database not publicly reachable; backups verified
- [ ] Storage directory not web-served and backed up
- [ ] Verifier positions assigned to three different people
