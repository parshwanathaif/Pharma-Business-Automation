# PLS Smart Commercial Control

**PARSHWANATH LIFE SCIENCE** — commercial document management and reconciliation platform.

The application collects RFQs, quotations, purchase orders and sales orders (uploads, email, manual entry),
reads them with AI into structured, traceable data, reconciles every stage
(RFQ ↔ Quotation ↔ PO ↔ Sales Order), shows every discrepancy, and requires three independent,
authenticated verifiers before a transaction becomes **FINAL APPROVED**.

> The reconciliation engine is the heart of the system: deterministic, unit-tested, exact by default,
> and it never lets AI approve a mismatch.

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
