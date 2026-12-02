# Feature status

Status as of the current commit. "Verified" means exercised by automated tests (unit, DB integration or
browser E2E) in this repository.

## Completed and verified

| Area | Notes |
|---|---|
| Reconciliation engine | Exact matching by default; units (KG/G/MT/QTL, LTR/ML/KL, packages), no silent currency conversion, product vs packaging quantity, payment terms, delivery/credit periods, freight/insurance/loading terms, grades (IP/BP/USP/EP…), CAS check digits, party names, addresses (PIN code), Incoterms, quotation validity vs PO date, multi-product line matching (CAS / name / product-master synonyms), configurable tolerances, financial impact, risk, suggested action. All six specification examples covered. 35 unit tests |
| Four-stage matrix | RFQ / Quotation / PO / SO values side by side with worst status per parameter |
| Statuses & colours | MATCH, MISMATCH, CRITICAL MISMATCH, MISSING INFORMATION, ADDITIONAL CONDITION, SEMANTICALLY EQUIVALENT, NEEDS HUMAN REVIEW, NOT APPLICABLE; green/red/orange/yellow/blue |
| Discrepancy control | Every non-match becomes a discrepancy; only a human can confirm equivalence or accept a documented exception (with note); mismatches cannot be "confirmed equivalent" |
| Document versioning | Original / Revision N retained; change summary between revisions; basis version linked by reference number or chosen by a user; latest quotation never assumed; stale reconciliation flagged |
| Extraction traceability | Value, verbatim text, page, location, confidence per field; low confidence flagged and never matched; corrections supersede (history kept); manual entry; raw AI output retained per extraction run |
| Three-person verification | Admin-assigned positions, one person per position, own login, sequential First/Second/Final check, approval blocked by open discrepancies / stale reconciliation / unverified low-confidence fields / missing PO or SO, snapshot hash (documents, runs, field state), stale-view protection, rejection needs comment, automatic invalidation on any change with notifications |
| Access control | 5 roles, per-user grant/deny overrides, server-side checks on every page, action and API route, admin cannot manage super admins, last super admin protected |
| Authentication | bcrypt, hashed session tokens, HttpOnly cookies, lockout after 5 failures, forced password change, session revocation on reset/deactivation |
| Uploads | Magic-byte validation (PDF, images, XLSX, DOCX, TXT/CSV), size limit, SHA-256 de-duplication, private storage, optional ClamAV |
| Email pipeline | Dedupe by provider id / Message-ID / content hash, attachments stored, classification (AI or capped keyword rules → human review), matching by thread / reference number / customer domain, auto-creation of RFQ transactions, triage UI |
| Dashboard, lists, filters | All tiles and filters in the specification |
| Reports | PDF discrepancy report and Excel export (summary, detail, matrix, approvals) |
| Notifications | All listed events, per-user preferences |
| Audit trail | Logins, uploads, extraction, corrections, basis changes, reconciliation, resolutions, approvals, invalidations, downloads, admin changes |

## Validated on real mailbox data (read-only, nothing stored in the repository)

* The keyword classifier was run over 50 real recent threads. Initial issues found and fixed: "PO - <product> - <qty>"
  mails were missed; procurement-portal notifications (validity changes, "quotation sent", negotiations), replies about
  payment / dispatch / delivery and internal RFQ summary reports were taken as new RFQs/POs; a PO attached in a reply to
  a "Quotation require" thread was missed. Anonymised regression cases are in `tests/classify-rules.test.ts`.
* PLS also issues purchase orders to its own suppliers; mail sent from PLS mailboxes is now internal, never a customer PO.
* The same customer PO is often addressed to both company mailboxes; cross-account Message-ID de-duplication processes it once.
* A real 5-page customer PO PDF passes file validation and has a full text layer containing all commercial sections.

## Built but NOT yet verified against live services (credentials not available in development)

| Item | What is needed |
|---|---|
| Claude extraction on real PLS documents | Set `ANTHROPIC_API_KEY`, run a sample of real RFQs/POs (incl. scanned and poor-quality), review extraction accuracy and confidence calibration before relying on it. Tested here with a test double only |
| Gmail connection, sync and push | Google OAuth client; connect a mailbox and send test RFQ/PO emails |
| Yahoo connection and IMAP sync | Yahoo app approved for `mail-r` |
| ClamAV scanning | ClamAV daemon |

The UI shows these integrations as *not configured* until credentials exist; nothing is simulated.

## Pending / recommended next steps

1. Cloud storage driver (Supabase Storage / S3) – required for serverless hosting.
2. Background job queue for AI extraction (currently runs within the upload request; fine on a VM, slow uploads block the request for up to a few minutes).
3. Two-factor authentication and IP-based login rate limiting.
4. Legacy `.xls` / `.doc` parsing (currently rejected with a clear message: re-save as .xlsx/.docx).
5. Quotation / Sales Order preparation templates and PDF generation inside the app (today they are uploaded or entered manually); sending remains a deliberate human action outside the system.
6. Purchase side (PLS buying from suppliers: own RFQs, supplier quotations, PLS POs) is out of the current scope; mail of that kind is kept as internal correspondence.
7. Production monitoring (error tracking, uptime) and a restore drill of the backup procedure.
