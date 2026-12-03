# PLS Smart Commercial Control

**PARSHWANATH LIFE SCIENCE** — commercial document management and reconciliation platform.

The application collects RFQs, quotations, purchase orders and sales orders (uploads, email, manual entry),
reads them with AI into structured, traceable data, reconciles every stage
(RFQ ↔ Quotation ↔ PO ↔ Sales Order), shows every discrepancy, and requires three independent,
authenticated verifiers before a transaction becomes **FINAL APPROVED**.

> The reconciliation engine is the heart of the system: deterministic, unit-tested, exact by default,
> and it never lets AI approve a mismatch.

## Get your own live link (hosting)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/parshwanathaif/Pharma-Business-Automation)

The button creates the database, the web app (with a private disk for documents) and the 5-minute email-sync
job from [`render.yaml`](render.yaml). Fill in the requested values (see docs/DEPLOYMENT.md), then in the web
service's **Shell** run `npm run db:seed` once. Your link will be `https://<service-name>.onrender.com`
(a custom domain such as `app.yourcompany.com` can be added in Render). Note: the blueprint has not yet been
run against a real Render account; report any error it shows and it can be adjusted.

### Try it right now on GitHub (free)

On the repository page click **Code → Codespaces → Create codespace on main**. After a few minutes the app opens
in your browser with sample data. If it does not, type `npm run codespace` in the terminal: it sets everything up, starts the app and prints the sign-in details (also saved in the file `LOGIN.txt`). Free personal accounts include
60 hours a month. It is a test copy for looking around, not for real work (everything is deleted when you delete
the codespace).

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
