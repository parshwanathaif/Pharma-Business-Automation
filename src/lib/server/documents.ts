import "server-only";
import { Prisma, type DocumentSource } from "@prisma/client";
import { db } from "./db";
import { audit } from "./audit";
import { AppError } from "./errors";
import { sha256 } from "./crypto";
import { storage, storageKeyFor } from "./storage";
import { sanitizeFileName, scanForMalware, validateFile, type FileKind } from "./files";
import { extractText } from "./text-extract";
import { ai, aiConfigured } from "./ai";
import { invalidateApprovals } from "./approvals";
import { notifyRoles, notifyUsers } from "./notify";
import { recomputeStatus } from "./transactions";
import { buildSnapshot } from "./snapshot";
import { FIELD_MAP, HEADER_FIELDS, LINE_FIELDS, DOC_TYPE_LABEL } from "../domain/fields";
import { normExact, parseNumber } from "../recon/normalize";
import { reconcile } from "../recon/engine";
import type { ExtractedValueT } from "./ai/schema";

export const LOW_CONFIDENCE = 0.8;
type Tx = Prisma.TransactionClient | typeof db;

export class DocumentError extends AppError {}

/** Mark reconciliation stale and invalidate approvals after any document change. */
export async function onTransactionChanged(transactionId: string, reason: string, actorId: string | null, tx: Tx = db) {
  await tx.reconciliationRun.updateMany({ where: { transactionId, isCurrent: true, staleReason: null }, data: { staleReason: reason } });
  await invalidateApprovals(transactionId, reason, actorId, tx);
}

// ---------------------------------------------------------------------------
// ingestion
// ---------------------------------------------------------------------------

export interface IngestInput {
  transactionId: string;
  typeCode: string;
  /** add a revision to this logical document */
  documentId?: string | null;
  docNumber?: string | null;
  source: DocumentSource;
  file?: { name: string; data: Buffer } | null;
  /** manual / email-body text */
  text?: string | null;
  emailMessageId?: string | null;
  actorId: string | null;
}

export async function ingestDocument(input: IngestInput): Promise<{ versionId: string; duplicate: boolean; warnings: string[] }> {
  const type = await db.documentType.findUnique({ where: { code: input.typeCode } });
  if (!type || !type.isActive) throw new DocumentError(`Unknown document type ${input.typeCode}`);
  const txn = await db.transaction.findUnique({ where: { id: input.transactionId } });
  if (!txn) throw new DocumentError("Transaction not found");
  if (txn.status === "CANCELLED") throw new DocumentError("Transaction is cancelled");

  const warnings: string[] = [];
  let fileMeta: { name: string; mime: string; size: number; key: string; sha: string; kind: FileKind } | null = null;
  let text = input.text ?? null;
  let pageCount: number | null = null;
  let extractionStatus: "PENDING" | "TEXT_EXTRACTED" | "FAILED" = text ? "TEXT_EXTRACTED" : "PENDING";
  let extractionError: string | null = null;

  if (input.file) {
    const check = validateFile(input.file.name, input.file.data);
    if (!check.ok) throw new DocumentError(check.error!);
    const scan = await scanForMalware(input.file.data);
    if (scan.status === "infected") {
      await audit({ actorId: input.actorId, action: "document.malware_blocked", entityType: "Transaction", entityId: input.transactionId, details: { file: input.file.name, detail: scan.detail } });
      throw new DocumentError("File rejected: malware detected.");
    }
    if (scan.status === "not_configured") warnings.push("Malware scanning not configured (set CLAMAV_HOST).");
    if (scan.status === "error") warnings.push(`Malware scan error: ${scan.detail}`);
    const sha = sha256(input.file.data);
    const dup = await db.documentVersion.findFirst({ where: { sha256: sha, document: { transactionId: input.transactionId } } });
    if (dup) return { versionId: dup.id, duplicate: true, warnings: ["Identical file already exists in this transaction; not re-imported."] };
    const key = storageKeyFor(sha, check.ext!);
    if (!(await storage().exists(key))) await storage().put(key, input.file.data);
    fileMeta = { name: sanitizeFileName(input.file.name), mime: check.mimeType!, size: input.file.data.length, key, sha, kind: check.kind! };
    try {
      const ex = await extractText(check.kind!, input.file.data);
      text = [ex.text, text].filter(Boolean).join("\n\n") || null;
      pageCount = ex.pageCount;
      warnings.push(...ex.warnings);
      if (check.kind === "xls" || check.kind === "doc") {
        extractionStatus = "FAILED";
        extractionError = ex.warnings[0];
      } else extractionStatus = "TEXT_EXTRACTED";
    } catch (e) {
      // parser failure is not fatal for PDFs/images: AI can still read the original file
      warnings.push(`Text extraction failed: ${(e as Error).message}`);
      extractionStatus = check.kind === "pdf" || check.kind === "image" ? "TEXT_EXTRACTED" : "FAILED";
      if (extractionStatus === "FAILED") extractionError = (e as Error).message;
    }
  } else if (!text?.trim() && input.source !== "MANUAL_ENTRY") {
    throw new DocumentError("Provide a file or document text.");
  }

  const result = await db.$transaction(async (tx) => {
    let doc = input.documentId ? await tx.document.findUnique({ where: { id: input.documentId } }) : null;
    if (input.documentId && (!doc || doc.transactionId !== input.transactionId)) throw new DocumentError("Document not found in this transaction");
    if (!doc && input.docNumber) {
      doc = await tx.document.findFirst({ where: { transactionId: input.transactionId, typeCode: input.typeCode, docNumber: input.docNumber } });
    }
    let revisionNo = 0;
    if (doc) {
      const last = await tx.documentVersion.findFirst({ where: { documentId: doc.id }, orderBy: { revisionNo: "desc" } });
      revisionNo = (last?.revisionNo ?? -1) + 1;
    } else {
      doc = await tx.document.create({ data: { transactionId: input.transactionId, typeCode: input.typeCode, docNumber: input.docNumber || null } });
    }
    const version = await tx.documentVersion.create({
      data: {
        documentId: doc.id,
        revisionNo,
        revisionLabel: revisionNo === 0 ? "Original" : `Revision ${revisionNo}`,
        source: input.source,
        fileName: fileMeta?.name ?? null,
        mimeType: fileMeta?.mime ?? null,
        fileSize: fileMeta?.size ?? null,
        storageKey: fileMeta?.key ?? null,
        sha256: fileMeta?.sha ?? null,
        rawText: text,
        pageCount,
        extractionStatus,
        extractionError,
        emailMessageId: input.emailMessageId ?? null,
        uploadedById: input.actorId,
      },
    });
    await audit({
      actorId: input.actorId,
      action: revisionNo === 0 ? "document.create" : "document.revise",
      entityType: "DocumentVersion",
      entityId: version.id,
      details: { transactionId: input.transactionId, type: input.typeCode, docNumber: doc.docNumber, revision: version.revisionLabel, file: fileMeta?.name, sha256: fileMeta?.sha, source: input.source, warnings },
    }, tx);
    await onTransactionChanged(input.transactionId, `${DOC_TYPE_LABEL[input.typeCode] ?? input.typeCode} ${version.revisionLabel} added`, input.actorId, tx);
    await recomputeStatus(input.transactionId, tx);
    return { version, doc, revisionNo };
  });

  // notifications
  const link = `/transactions/${input.transactionId}`;
  if (result.revisionNo > 0) {
    await notifyRoles(["ADMIN", "SUPER_ADMIN"], { type: "REVISION_RECEIVED", title: `${txn.txnNumber}: ${DOC_TYPE_LABEL[input.typeCode]} ${result.version.revisionLabel} received`, link });
  }
  if (input.typeCode === "QUOTATION") await notifyRoles(["ADMIN", "SUPER_ADMIN"], { type: "QUOTATION_AWAITING_APPROVAL", title: `${txn.txnNumber}: quotation awaiting approval`, link });
  if (input.typeCode === "SO") await notifyRoles(["ADMIN", "SUPER_ADMIN"], { type: "SO_AWAITING_APPROVAL", title: `${txn.txnNumber}: Sales Order awaiting approval`, link });

  return { versionId: result.version.id, duplicate: false, warnings };
}

// ---------------------------------------------------------------------------
// AI extraction
// ---------------------------------------------------------------------------

function fieldRow(versionId: string, runId: string | null, key: string, lineNo: number | null, v: ExtractedValueT | null | undefined, origin: "AI" | "MANUAL") {
  const def = FIELD_MAP[key];
  const present = !!v && ((v.value !== null && v.value.trim() !== "" && !/^not specified$/i.test(v.value.trim())) || v.number !== null);
  const conf = present ? Math.max(0, Math.min(1, v!.confidence)) : null;
  let number: number | null = present ? v!.number : null;
  if (present && number === null && ["quantity", "rate", "money", "percent", "packageCount"].includes(def.kind)) number = parseNumber(v!.value);
  return {
    versionId,
    lineNo,
    section: def.section,
    fieldKey: key,
    valueText: present ? v!.value : null,
    valueNumber: number === null || !Number.isFinite(number) ? null : new Prisma.Decimal(number),
    unit: present ? v!.unit : null,
    currency: present ? v!.currency : null,
    isMissing: !present,
    originalText: present ? v!.value : null,
    pageNumber: present && v!.page ? Math.round(v!.page) : null,
    sourceLocation: present ? v!.location : null,
    confidence: conf,
    needsReview: present && conf !== null && conf < LOW_CONFIDENCE,
    origin,
    extractionRunId: runId,
  };
}

export async function rebuildLineItems(versionId: string, tx: Tx = db) {
  const fields = await tx.extractedField.findMany({ where: { versionId, supersededById: null, lineNo: { not: null } } });
  const byLine = new Map<number, Record<string, (typeof fields)[number]>>();
  for (const f of fields) {
    if (!byLine.has(f.lineNo!)) byLine.set(f.lineNo!, {});
    byLine.get(f.lineNo!)![f.fieldKey] = f;
  }
  await tx.lineItem.deleteMany({ where: { versionId } });
  const t = (f?: (typeof fields)[number]) => (f && !f.isMissing ? f.valueText : null);
  const n = (f?: (typeof fields)[number]) => (f && !f.isMissing ? f.valueNumber : null);
  for (const [lineNo, f] of byLine) {
    if (Object.values(f).every((x) => x.isMissing)) continue; // removed line
    await tx.lineItem.create({
      data: {
        versionId, lineNo,
        productName: t(f.productName), description: t(f.description), grade: t(f.grade), casNumber: t(f.casNumber),
        quantity: n(f.quantity), unit: f.quantity?.unit ?? null,
        rate: n(f.rate), rateUnit: f.rate?.unit ?? null, currency: f.rate?.currency ?? null,
        amount: n(f.lineAmount), packing: t(f.packing), packageCount: n(f.packageCount), packageType: f.packageCount?.unit ?? null,
      },
    });
  }
}

/** Link a version to the counter-party version it responds to using its reference number. */
export async function autoLinkBasis(versionId: string, actorId: string | null) {
  const v = await db.documentVersion.findUniqueOrThrow({ where: { id: versionId }, include: { document: { include: { type: true } } } });
  if (v.basisVersionId || !v.document.type.basisTypeCode) return;
  const basisType = v.document.type.basisTypeCode;
  const candidates = await db.documentVersion.findMany({
    where: { document: { transactionId: v.document.transactionId, typeCode: basisType } },
    include: { document: true },
    orderBy: { createdAt: "asc" },
  });
  if (!candidates.length) return;
  let chosen: (typeof candidates)[number] | null = null;
  let how = "";
  if (candidates.length === 1) {
    chosen = candidates[0];
    how = "AUTO_SINGLE_VERSION";
  } else {
    const ref = await db.extractedField.findFirst({ where: { versionId, fieldKey: "referenceNumber", supersededById: null, isMissing: false } });
    if (ref?.valueText) {
      const r = normExact(ref.valueText);
      // version-specific document numbers (e.g. Q-101-R1) identify the revision exactly
      const numbered = await db.extractedField.findMany({ where: { versionId: { in: candidates.map((c) => c.id) }, fieldKey: "documentNumber", supersededById: null, isMissing: false } });
      const exact = numbered.filter((f) => f.valueText && r.includes(normExact(f.valueText)));
      const longest = exact.sort((a, b) => normExact(b.valueText).length - normExact(a.valueText).length);
      const top = longest.filter((f) => normExact(f.valueText) === normExact(longest[0]?.valueText));
      if (top.length === 1) {
        chosen = candidates.find((c) => c.id === top[0].versionId) ?? null;
        how = "AUTO_REFERENCE_MATCH";
      }
    }
  }
  if (!chosen) return; // ambiguous: a user must choose - never assume the latest
  await db.documentVersion.update({ where: { id: versionId }, data: { basisVersionId: chosen.id, basisSetBy: how } });
  if (v.document.typeCode === "PO") {
    await db.documentVersion.updateMany({ where: { document: { transactionId: v.document.transactionId, typeCode: "QUOTATION" } }, data: { isAccepted: false } });
    await db.documentVersion.update({ where: { id: chosen.id }, data: { isAccepted: true } });
  }
  await audit({ actorId, action: "document.basis_linked", entityType: "DocumentVersion", entityId: versionId, details: { basisVersionId: chosen.id, method: how } });
}

/** Compare a revision against its predecessor and store what changed. */
async function computeRevisionDiff(versionId: string) {
  const v = await db.documentVersion.findUniqueOrThrow({ where: { id: versionId } });
  if (v.revisionNo === 0) return;
  const prev = await db.documentVersion.findFirst({ where: { documentId: v.documentId, revisionNo: { lt: v.revisionNo }, extractionStatus: { in: ["EXTRACTED", "NEEDS_REVIEW", "VERIFIED"] } }, orderBy: { revisionNo: "desc" } });
  if (!prev) return;
  const rows = reconcile(await buildSnapshot(prev.id), await buildSnapshot(versionId), "REVISION_DIFF").filter((r) => r.status !== "MATCH" && r.status !== "NOT_APPLICABLE");
  await db.documentVersion.update({
    where: { id: versionId },
    data: {
      changeSummary: {
        comparedWith: prev.id,
        comparedWithLabel: prev.revisionLabel,
        changes: rows.map((r) => ({ parameter: r.parameterLabel, lineNo: r.lineNo, from: r.leftValue, to: r.rightValue, difference: r.difference })),
      } as Prisma.InputJsonValue,
    },
  });
}

export async function runExtraction(versionId: string, actorId: string | null): Promise<{ status: string; error?: string }> {
  const v = await db.documentVersion.findUniqueOrThrow({ where: { id: versionId }, include: { document: { include: { transaction: true } } } });
  if (v.source === "MANUAL_ENTRY" && !v.rawText) return { status: v.extractionStatus };
  if (!aiConfigured()) {
    await db.documentVersion.update({ where: { id: versionId }, data: { extractionStatus: "NOT_CONFIGURED", extractionError: "AI provider not configured (ANTHROPIC_API_KEY). Enter values manually or configure the key and retry." } });
    return { status: "NOT_CONFIGURED", error: "AI provider not configured" };
  }
  await db.documentVersion.update({ where: { id: versionId }, data: { extractionStatus: "AI_PROCESSING", extractionError: null } });
  const run = await db.extractionRun.create({ data: { versionId, provider: ai().name, model: ai().model, status: "RUNNING" } });
  try {
    const file = v.storageKey && (v.mimeType === "application/pdf" || v.mimeType?.startsWith("image/")) ? await storage().get(v.storageKey) : null;
    const res = await ai().extractDocument({ fileName: v.fileName, mimeType: v.mimeType, file, text: v.rawText, expectedType: v.document.typeCode });
    const x = res.data;
    const issues = [...x.readabilityIssues];
    if (x.detectedDocumentType !== v.document.typeCode && !(x.detectedDocumentType === "AMENDMENT" && v.revisionNo > 0)) {
      issues.push(`Document looks like ${x.detectedDocumentType} but was filed as ${v.document.typeCode}.`);
    }
    if (x.suspiciousInstructions.length) issues.push(`Document contains instruction-like text that was ignored: ${x.suspiciousInstructions.slice(0, 3).join(" | ")}`);

    await db.$transaction(async (tx) => {
      // retain earlier AI rows as history: supersede them by the new ones
      const old = await tx.extractedField.findMany({ where: { versionId, supersededById: null, origin: { in: ["AI", "PARSER"] } } });
      const rows = [
        ...HEADER_FIELDS.map((f) => fieldRow(versionId, run.id, f.key, null, (x.header as Record<string, ExtractedValueT | null>)[f.key], "AI")),
        ...x.lineItems.flatMap((li, i) => LINE_FIELDS.map((f) => fieldRow(versionId, run.id, f.key, i + 1, (li as Record<string, ExtractedValueT | null>)[f.key], "AI"))),
      ];
      for (const r of rows) {
        const created = await tx.extractedField.create({ data: r });
        const prev = old.find((o) => o.fieldKey === r.fieldKey && o.lineNo === r.lineNo);
        if (prev) await tx.extractedField.update({ where: { id: prev.id }, data: { supersededById: created.id } });
      }
      // old AI rows with no counterpart (e.g. fewer lines now) are superseded by a "missing" marker
      for (const o of old) {
        if (!rows.some((r) => r.fieldKey === o.fieldKey && r.lineNo === o.lineNo)) {
          const marker = await tx.extractedField.create({ data: { ...fieldRow(versionId, run.id, o.fieldKey, o.lineNo, null, "AI") } });
          await tx.extractedField.update({ where: { id: o.id }, data: { supersededById: marker.id } });
        }
      }
      await rebuildLineItems(versionId, tx);
      const docNo = x.header.documentNumber?.value;
      if (docNo && !v.document.docNumber) await tx.document.update({ where: { id: v.documentId }, data: { docNumber: docNo.slice(0, 120) } });
      const lowConf = rows.some((r) => r.needsReview);
      await tx.documentVersion.update({
        where: { id: versionId },
        data: { extractionStatus: lowConf || issues.length ? "NEEDS_REVIEW" : "EXTRACTED", extractionError: issues.length ? issues.join("\n") : null },
      });
      await tx.extractionRun.update({
        where: { id: run.id },
        data: { status: "SUCCEEDED", rawOutput: { output: x, content: res.raw } as unknown as Prisma.InputJsonValue, inputTokens: res.inputTokens, outputTokens: res.outputTokens, finishedAt: new Date(), model: res.model },
      });
      await audit({ actorId, action: "document.ai_extracted", entityType: "DocumentVersion", entityId: versionId, details: { runId: run.id, lines: x.lineItems.length, lowConfidence: rows.filter((r) => r.needsReview).length, issues } }, tx);
      await onTransactionChanged(v.document.transactionId, `AI extraction updated ${v.document.typeCode} ${v.revisionLabel}`, actorId, tx);
    });
    await autoLinkBasis(versionId, actorId);
    for (const dep of await db.documentVersion.findMany({ where: { document: { transactionId: v.document.transactionId }, basisVersionId: null }, select: { id: true } })) {
      await autoLinkBasis(dep.id, actorId);
    }
    await computeRevisionDiff(versionId);
    return { status: "OK" };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 1000);
    await db.extractionRun.update({ where: { id: run.id }, data: { status: "FAILED", error: msg, finishedAt: new Date() } });
    await db.documentVersion.update({ where: { id: versionId }, data: { extractionStatus: "FAILED", extractionError: msg } });
    await audit({ actorId, action: "document.extraction_failed", entityType: "DocumentVersion", entityId: versionId, details: { error: msg } });
    const t = v.document.transaction;
    await notifyUsers([t.assignedToId, t.createdById].filter(Boolean) as string[], { type: "PROCESSING_FAILED", title: `${t.txnNumber}: document processing failed`, body: msg, link: `/transactions/${t.id}` });
    await notifyRoles(["ADMIN", "SUPER_ADMIN"], { type: "PROCESSING_FAILED", title: `${t.txnNumber}: document processing failed`, body: msg, link: `/transactions/${t.id}` });
    return { status: "FAILED", error: msg };
  }
}

// ---------------------------------------------------------------------------
// corrections and manual entry
// ---------------------------------------------------------------------------

export interface FieldInput {
  text: string | null;
  number?: number | null;
  unit?: string | null;
  currency?: string | null;
}

/**
 * Set / correct / confirm one value. The previous row is kept and marked as
 * superseded so the original extraction is never lost.
 */
export async function setFieldValue(params: { versionId: string; fieldKey: string; lineNo: number | null; value: FieldInput; note: string | null; actorId: string; confirmOnly?: boolean }) {
  const def = FIELD_MAP[params.fieldKey];
  if (!def) throw new DocumentError(`Unknown field ${params.fieldKey}`);
  if (!!def.line !== (params.lineNo !== null)) throw new DocumentError("Line number mismatch for field");
  const v = await db.documentVersion.findUniqueOrThrow({ where: { id: params.versionId }, include: { document: true } });
  return db.$transaction(async (tx) => {
    const prev = await tx.extractedField.findFirst({ where: { versionId: params.versionId, fieldKey: params.fieldKey, lineNo: params.lineNo, supersededById: null } });
    const text = params.value.text?.trim() || null;
    let number = params.value.number ?? null;
    if (number === null && text && ["quantity", "rate", "money", "percent", "packageCount"].includes(def.kind)) number = parseNumber(text);
    const created = await tx.extractedField.create({
      data: {
        versionId: params.versionId,
        lineNo: params.lineNo,
        section: def.section,
        fieldKey: params.fieldKey,
        valueText: text,
        valueNumber: number === null ? null : new Prisma.Decimal(number),
        unit: params.value.unit?.trim() || null,
        currency: params.value.currency?.trim().toUpperCase() || null,
        isMissing: !text && number === null,
        originalText: prev?.originalText ?? null,
        pageNumber: prev?.pageNumber ?? null,
        sourceLocation: prev?.sourceLocation ?? null,
        confidence: 1,
        needsReview: false,
        origin: v.source === "MANUAL_ENTRY" && !prev ? "MANUAL" : "CORRECTION",
        correctedById: params.actorId,
        correctionNote: params.note,
      },
    });
    if (prev) await tx.extractedField.update({ where: { id: prev.id }, data: { supersededById: created.id } });
    if (params.lineNo !== null) await rebuildLineItems(params.versionId, tx);
    await audit({
      actorId: params.actorId,
      action: params.confirmOnly ? "field.confirmed" : prev ? "field.corrected" : "field.entered",
      entityType: "DocumentVersion",
      entityId: params.versionId,
      details: { field: params.fieldKey, lineNo: params.lineNo, from: prev ? { text: prev.valueText, unit: prev.unit, confidence: prev.confidence, origin: prev.origin } : null, to: { text, number, unit: params.value.unit, currency: params.value.currency }, note: params.note },
    }, tx);
    // are any low-confidence values left?
    const pending = await tx.extractedField.count({ where: { versionId: params.versionId, supersededById: null, needsReview: true } });
    if (!pending && v.extractionStatus === "NEEDS_REVIEW") await tx.documentVersion.update({ where: { id: v.id }, data: { extractionStatus: "EXTRACTED" } });
    await onTransactionChanged(v.document.transactionId, `${def.label}${params.lineNo ? ` (line ${params.lineNo})` : ""} ${params.confirmOnly ? "confirmed" : "changed"} on ${v.document.typeCode} ${v.revisionLabel}`, params.actorId, tx);
    return created;
  });
}

export async function removeLine(versionId: string, lineNo: number, actorId: string, note: string) {
  const v = await db.documentVersion.findUniqueOrThrow({ where: { id: versionId }, include: { document: true } });
  await db.$transaction(async (tx) => {
    const cur = await tx.extractedField.findMany({ where: { versionId, lineNo, supersededById: null } });
    for (const c of cur) {
      const marker = await tx.extractedField.create({ data: { versionId, lineNo, section: c.section, fieldKey: c.fieldKey, isMissing: true, origin: "CORRECTION", correctedById: actorId, correctionNote: note, confidence: 1 } });
      await tx.extractedField.update({ where: { id: c.id }, data: { supersededById: marker.id } });
    }
    await rebuildLineItems(versionId, tx);
    await audit({ actorId, action: "line.removed", entityType: "DocumentVersion", entityId: versionId, details: { lineNo, note } }, tx);
    await onTransactionChanged(v.document.transactionId, `Line ${lineNo} removed on ${v.document.typeCode} ${v.revisionLabel}`, actorId, tx);
  });
}

export async function markVersionVerified(versionId: string, actorId: string) {
  const v = await db.documentVersion.findUniqueOrThrow({ where: { id: versionId }, include: { document: true } });
  const pending = await db.extractedField.count({ where: { versionId, supersededById: null, needsReview: true } });
  if (pending) throw new DocumentError(`${pending} low-confidence value(s) must be confirmed or corrected first.`);
  await db.documentVersion.update({ where: { id: versionId }, data: { extractionStatus: "VERIFIED" } });
  await audit({ actorId, action: "document.extraction_verified", entityType: "DocumentVersion", entityId: versionId, details: { transactionId: v.document.transactionId } });
}

export async function setBasisVersion(versionId: string, basisVersionId: string, actorId: string) {
  const [v, b] = await Promise.all([
    db.documentVersion.findUniqueOrThrow({ where: { id: versionId }, include: { document: { include: { type: true } } } }),
    db.documentVersion.findUniqueOrThrow({ where: { id: basisVersionId }, include: { document: true } }),
  ]);
  if (v.document.transactionId !== b.document.transactionId) throw new DocumentError("Basis must be in the same transaction.");
  if (v.document.type.basisTypeCode !== b.document.typeCode) throw new DocumentError(`A ${v.document.typeCode} must be based on a ${v.document.type.basisTypeCode}.`);
  await db.$transaction(async (tx) => {
    await tx.documentVersion.update({ where: { id: versionId }, data: { basisVersionId, basisSetBy: actorId } });
    if (v.document.typeCode === "PO") {
      await tx.documentVersion.updateMany({ where: { document: { transactionId: v.document.transactionId, typeCode: "QUOTATION" } }, data: { isAccepted: false } });
      await tx.documentVersion.update({ where: { id: basisVersionId }, data: { isAccepted: true } });
    }
    await audit({ actorId, action: "document.basis_selected", entityType: "DocumentVersion", entityId: versionId, details: { basisVersionId, basisLabel: `${b.document.docNumber ?? b.document.typeCode} ${b.revisionLabel}` } }, tx);
    await onTransactionChanged(v.document.transactionId, `Basis of ${v.document.typeCode} ${v.revisionLabel} changed`, actorId, tx);
  });
}

/** Original file for download (permission checked by caller). */
export async function getVersionFile(versionId: string) {
  const v = await db.documentVersion.findUniqueOrThrow({ where: { id: versionId } });
  if (!v.storageKey) return null;
  return { data: await storage().get(v.storageKey), name: v.fileName ?? "document", mime: v.mimeType ?? "application/octet-stream", transactionId: (await db.document.findUniqueOrThrow({ where: { id: v.documentId } })).transactionId };
}
