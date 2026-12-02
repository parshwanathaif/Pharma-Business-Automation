# PLS Smart Commercial Control — Architecture

PARSHWANATH LIFE SCIENCE commercial document management and reconciliation platform.

## Stack

| Layer | Choice | Notes |
|---|---|---|
| Web / API | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS 4 | Server components + route handlers; all permission checks run server-side |
| Database | PostgreSQL 16 via Prisma 6 | Works with any Postgres incl. Supabase Postgres (`DATABASE_URL`) |
| Auth | Own session auth: bcrypt password hashes, random session tokens stored as SHA-256 hashes, HttpOnly/SameSite cookies, lockout | Every user authenticates individually; no shared links |
| Storage | `StorageDriver` interface; `local` driver (private directory, never served statically) | Swap for Supabase Storage / S3 by adding a driver |
| AI | Claude API (`@anthropic-ai/sdk`, model `claude-opus-5-5`) with structured JSON outputs | Behind `AiProvider` interface; document text is wrapped as untrusted data |
| Text extraction | `unpdf` (PDF text), `exceljs` (XLSX), `mammoth` (DOCX), Claude vision/PDF for scanned PDFs & images | Deterministic parsers first; AI receives the original file when text is unusable |
| Email | Gmail API (OAuth 2.0, `@googleapis/gmail`), Yahoo IMAP with XOAUTH2 (`imapflow`) | Tokens AES-256-GCM encrypted; never passwords |
| Reports | `pdfkit` (PDF), `exceljs` (Excel) | |
| Tests | Vitest | Reconciliation engine fully unit tested |

## Module layout

```
prisma/schema.prisma        relational schema (see below)
src/lib/domain/fields.ts    canonical field catalogue (what is extracted / compared)
src/lib/recon/              reconciliation engine (pure, deterministic, tested)
  normalize.ts              units, currency, payment terms, durations, freight, grades, CAS
  engine.ts                 pairwise comparison -> ResultRow[]
  matrix.ts                 4-stage transaction matrix (RFQ/Quotation/PO/SO)
src/lib/server/             server-only services (db, auth, rbac, audit, storage, ai, email, workflow)
src/app/                    Next.js pages + API route handlers
tests/                      Vitest suites
```

## Key design decisions

1. **Reconciliation is rule-based first.** The engine never calls AI. AI is only used to *read* documents.
   An optional AI semantic pass may turn a `NEEDS_HUMAN_REVIEW` text difference into
   `SEMANTICALLY_EQUIVALENT` (with rationale) — it can never produce `MATCH`, and every non-MATCH result
   becomes a `Discrepancy` that only an authorised human can close.
2. **Exact matching by default.** Tolerances exist only as `ToleranceRule` rows created by an administrator
   (with reason and approver recorded).
3. **No silent conversions.** Units are normalised within a dimension (KG/G/MT, LTR/ML/KL) while original
   values are retained; mass↔volume and product↔packaging conversions are escalated to human review;
   currencies are never converted.
4. **Low confidence is never a match.** Any value with confidence < 0.8 or flagged for review turns an
   otherwise-matching comparison into `NEEDS_HUMAN_REVIEW`.
5. **Versioned, append-only commercial records.**
   - `Document` (logical doc, e.g. Quotation Q-001) → `DocumentVersion` (Original, Rev 1, Rev 2...)
   - `ExtractedField` corrections create a new row and set `supersededById` on the old row.
   - `ApprovalRecord`s are invalidated (timestamp + reason), never deleted.
6. **Correct basis version.** Each version records `basisVersionId` — the counter-party document version it
   responds to (PO → the quotation revision it accepts). It is set from the reference number found in the
   document or chosen by a user; the latest quotation is never assumed.
7. **Approval snapshot.** Each verifier approval stores the exact document versions and reconciliation runs
   reviewed plus a hash. Any new revision, correction or re-run changes the hash and invalidates affected
   approvals automatically.
8. **Prompt-injection defence.** Document/email content is passed to the model only as quoted data inside
   `<document>` tags with an explicit system instruction to ignore instructions inside it; model output is
   schema-validated; the model has no tools and cannot send email or change records.

## Data model (summary)

Users / Roles / UserPermission / Session / VerifierSlot · Customer / Product / MasterData / DocumentType /
ToleranceRule · Transaction / Document / DocumentVersion / ExtractionRun / ExtractedField / LineItem ·
EmailAccount / EmailMessage / EmailAttachment · ReconciliationRun / ReconciliationResult / Discrepancy ·
ApprovalRecord · AuditLog / Notification / NotificationPreference · Counter.

De-duplication: `DocumentVersion.sha256`, `EmailAttachment(messageId, sha256)`,
`EmailMessage(accountId, providerMessageId)` unique + RFC822 `Message-ID` + content hash.

## Reconciliation statuses and colours

| Status | Colour |
|---|---|
| MATCH | Green |
| CRITICAL_MISMATCH | Red |
| MISMATCH | Orange |
| MISSING_INFORMATION, NEEDS_HUMAN_REVIEW | Yellow |
| ADDITIONAL_CONDITION, SEMANTICALLY_EQUIVALENT | Blue |
| NOT_APPLICABLE | Grey |
