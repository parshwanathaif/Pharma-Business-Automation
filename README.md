# PLS Smart Commercial Control

**PARSHWANATH LIFE SCIENCE** — commercial document management and reconciliation platform.

The application collects RFQs, quotations, purchase orders and sales orders (uploads, email, manual entry),
reads them with AI into structured, traceable data, reconciles every stage
(RFQ ↔ Quotation ↔ PO ↔ Sales Order), shows every discrepancy, and requires three independent,
authenticated verifiers before a transaction becomes **FINAL APPROVED**.

> The reconciliation engine is the heart of the system: deterministic, unit-tested, exact by default,
> and it never lets AI approve a mismatch.

## Run it on your computer (free, no setup)

1. Install **Docker Desktop** once: https://www.docker.com/products/docker-desktop/ — open it and wait until it says
   *Engine running*. (Free for small businesses; see Docker's licence terms.)
2. Get this repository: on GitHub click **Code → Download ZIP** and unzip it, or use **GitHub Desktop → Clone**
   (easier for getting updates later).
3. **Windows:** double-click **`START-WINDOWS.bat`**. **Mac / Linux:** run `./start.sh`.
   The first start takes 5–10 minutes; later starts take seconds.
4. The app opens at **http://localhost:3000**. Your sign-in details are in **`local-data/LOGIN.txt`**
   (you will be asked to choose a new password the first time).

- Stop: double-click `STOP-WINDOWS.bat` (Mac/Linux: `docker compose stop`). Your data is kept.
- Update to the latest version: pull the repository (GitHub Desktop → *Fetch origin → Pull*) and double-click
  `START-WINDOWS.bat` again.
- Your documents and generated keys live in the `local-data` folder; the database lives in Docker. Back them up
  before deleting anything (see docs/FREE-HOSTING.md, Backups).
- Sample transactions marked `[SAMPLE]` are loaded on the first start so there is something to look at. To start
  with an empty system instead, create a file `.env` containing `SEED_SAMPLE_DATA=false` **before** the first start.
- Other people in the office can use it from their computers if you add `APP_BIND=0.0.0.0` and
  `APP_BASE_URL=http://<this-computer's-IP>:3000` to `.env` and start again; they open that address.
- Email accounts are not connected (optional, see docs/DEPLOYMENT.md). Upload RFQs, quotations, POs and sales
  orders as PDF / Excel / Word files, or enter them manually.

## Get your own live link (hosting)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/parshwanathaif/Pharma-Business-Automation)

The button creates the database, the web app (with a private disk for documents) and the 5-minute email-sync
job from [`render.yaml`](render.yaml). Fill in the requested values (see docs/DEPLOYMENT.md), then in the web
service's **Shell** run `npm run db:seed` once. Your link will be `https://<service-name>.onrender.com`
(a custom domain such as `app.yourcompany.com` can be added in Render). Note: the blueprint has not yet been
run against a real Render account; report any error it shows and it can be adjusted.

### Free option

No budget for hosting? Follow **[docs/FREE-HOSTING.md](docs/FREE-HOSTING.md)**: one `docker compose up` on an
Oracle Cloud *Always Free* server (or an always-on PC) gives you the database, private document storage, email
checking and a free HTTPS link. Note that the Docker setup could not be run in the environment where it was written, so the first
start on your server is its first real test.

## Quick start (local)

Requirements: Node 20+, PostgreSQL 14+.

```bash
npm install
cp .env.example .env          # then fill in DATABASE_URL, APP_ENCRYPTION_KEY, SEED_ADMIN_PASSWORD
npx prisma migrate deploy
npm run db:seed               # SEED_SAMPLE_DATA=true adds 3 labelled sample transactions + sample users
npm run build && npm start    # http://localhost:3000
```

Sign in with `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`. With sample data, the sample users
(`verifier1..3@pls.local`, `employee@pls.local`, `viewer@pls.local`, `admin2@pls.local`) use the same password.
**Do not load sample data in production.**

## Tests

```bash
npm test          # 54 tests: reconciliation engine + database-backed workflow tests (uses database pls_test)
npm run test:e2e  # browser E2E against a running server seeded with sample data (Playwright)
```

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) – stack, modules, design decisions, data model
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) – environment variables, Gmail / Yahoo / Claude / ClamAV setup, scheduling, backups
- [docs/STATUS.md](docs/STATUS.md) – completed and pending features, what has and has not been verified
