"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertPermission, clientIp } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { createTransaction, recomputeStatus } from "@/lib/server/transactions";
import { DocumentError, ingestDocument, markVersionVerified, removeLine, runExtraction, setBasisVersion, setFieldValue } from "@/lib/server/documents";
import { reconcileTransaction, resolveDiscrepancy } from "@/lib/server/reconciliation";
import { recordDecision } from "@/lib/server/approvals";
import { FIELD_MAP, HEADER_FIELDS, LINE_FIELDS } from "@/lib/domain/fields";
import { STAGE_LABEL } from "@/lib/format";
import { act, optNum, str } from "./util";
import type { ActionResult } from "@/components/action-form";

const txnPath = (id: string) => `/transactions/${id}`;

async function txnOfVersion(versionId: string) {
  const v = await db.documentVersion.findUniqueOrThrow({ where: { id: versionId }, include: { document: true } });
  return v.document.transactionId;
}

export async function createTransactionAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  let id = "";
  const r = await act(async () => {
    const u = await assertPermission("transactions.create");
    if (!str(f, "title")) throw new DocumentError("Title is required.");
    const t = await createTransaction({ title: str(f, "title"), customerId: str(f, "customerId") || null, assignedToId: str(f, "assignedToId") || null, dueDate: str(f, "dueDate") ? new Date(str(f, "dueDate")) : null, notes: str(f, "notes") || null }, u.id);
    id = t.id;
  });
  if (id) redirect(txnPath(id));
  return r;
}

export async function updateTransactionAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("transactions.edit");
    const id = str(f, "id");
    const before = await db.transaction.findUniqueOrThrow({ where: { id } });
    const data = { title: str(f, "title") || before.title, customerId: str(f, "customerId") || null, assignedToId: str(f, "assignedToId") || null, dueDate: str(f, "dueDate") ? new Date(str(f, "dueDate")) : null, notes: str(f, "notes") || null };
    await db.transaction.update({ where: { id }, data });
    await audit({ actorId: u.id, action: "transaction.update", entityType: "Transaction", entityId: id, details: { before: { title: before.title, customerId: before.customerId, assignedToId: before.assignedToId, dueDate: before.dueDate }, after: data } });
    revalidatePath(txnPath(id));
    return "Transaction updated.";
  });
}

export async function setTransactionStatusAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("transactions.edit");
    const id = str(f, "id");
    const op = str(f, "op");
    const t = await db.transaction.findUniqueOrThrow({ where: { id } });
    if (op === "quotation_sent") {
      const q = await db.document.count({ where: { transactionId: id, typeCode: "QUOTATION" } });
      if (!q) throw new DocumentError("Upload or prepare the quotation first.");
      await db.transaction.update({ where: { id }, data: { status: "QUOTATION_SENT" } });
      await audit({ actorId: u.id, action: "transaction.quotation_approved_sent", entityType: "Transaction", entityId: id, details: { note: str(f, "note") } });
    } else if (op === "cancel") {
      if (!str(f, "note")) throw new DocumentError("A reason is required to cancel.");
      await db.transaction.update({ where: { id }, data: { status: "CANCELLED" } });
      await audit({ actorId: u.id, action: "transaction.cancel", entityType: "Transaction", entityId: id, details: { reason: str(f, "note"), previous: t.status } });
    } else if (op === "reopen") {
      await db.transaction.update({ where: { id }, data: { status: "RFQ_RECEIVED" } });
      await recomputeStatus(id, db, { force: true });
      await audit({ actorId: u.id, action: "transaction.reopen", entityType: "Transaction", entityId: id, details: { previous: t.status } });
    }
    revalidatePath(txnPath(id));
    return "Status updated.";
  });
}

export async function uploadDocumentAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("documents.upload");
    const transactionId = str(f, "transactionId");
    const file = f.get("file");
    const text = str(f, "text");
    if (!(file instanceof File && file.size > 0) && !text) throw new DocumentError("Choose a file or paste the document text.");
    const r = await ingestDocument({
      transactionId,
      typeCode: str(f, "typeCode"),
      documentId: str(f, "documentId") || null,
      docNumber: str(f, "docNumber") || null,
      source: file instanceof File && file.size > 0 ? "UPLOAD" : "EMAIL_BODY",
      file: file instanceof File && file.size > 0 ? { name: file.name, data: Buffer.from(await file.arrayBuffer()) } : null,
      text: text || null,
      actorId: u.id,
    });
    if (r.duplicate) return `Duplicate: ${r.warnings.join(" ")}`;
    const ex = await runExtraction(r.versionId, u.id);
    revalidatePath(txnPath(transactionId));
    const extra = ex.status === "NOT_CONFIGURED" ? " AI extraction is not configured - enter values manually on the document page." : ex.status === "FAILED" ? ` Extraction failed: ${ex.error}` : " AI extraction complete - review low-confidence values.";
    return `Document stored.${extra}${r.warnings.length ? " Notes: " + r.warnings.join(" ") : ""}`;
  });
}

export async function rerunExtractionAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("documents.upload");
    const versionId = str(f, "versionId");
    const r = await runExtraction(versionId, u.id);
    revalidatePath(txnPath(await txnOfVersion(versionId)));
    revalidatePath(`/documents/v/${versionId}`);
    if (r.status === "FAILED") throw new DocumentError(`Extraction failed: ${r.error}`);
    if (r.status === "NOT_CONFIGURED") throw new DocumentError("AI provider not configured (ANTHROPIC_API_KEY).");
    return "Extraction complete.";
  });
}

export async function createManualDocumentAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  let versionId = "";
  const r = await act(async () => {
    const u = await assertPermission("documents.upload");
    const res = await ingestDocument({ transactionId: str(f, "transactionId"), typeCode: str(f, "typeCode"), documentId: str(f, "documentId") || null, docNumber: str(f, "docNumber") || null, source: "MANUAL_ENTRY", text: null, actorId: u.id });
    versionId = res.versionId;
    if (str(f, "docNumber")) await setFieldValue({ versionId, fieldKey: "documentNumber", lineNo: null, value: { text: str(f, "docNumber") }, note: "Manual entry", actorId: u.id });
  });
  if (versionId) redirect(`/documents/v/${versionId}?edit=1`);
  return r;
}

export async function setFieldAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("documents.correct");
    const versionId = str(f, "versionId");
    const lineNo = str(f, "lineNo") ? Number(str(f, "lineNo")) : null;
    const fieldKey = str(f, "fieldKey");
    if (!FIELD_MAP[fieldKey]) throw new DocumentError("Unknown field.");
    const confirmOnly = str(f, "confirm") === "1";
    if (!confirmOnly && !str(f, "note") && str(f, "requireNote") === "1") throw new DocumentError("Enter a correction note.");
    await setFieldValue({ versionId, fieldKey, lineNo, value: { text: str(f, "text") || null, number: optNum(f, "number"), unit: str(f, "unit") || null, currency: str(f, "currency") || null }, note: str(f, "note") || (confirmOnly ? "Confirmed against original document" : null), actorId: u.id, confirmOnly });
    revalidatePath(`/documents/v/${versionId}`);
    revalidatePath(txnPath(await txnOfVersion(versionId)));
    return confirmOnly ? "Value confirmed." : "Value saved (previous value kept in history).";
  });
}

/** Bulk manual entry: every field_<key>[_<line>] input in the form. Only changed values are written. */
export async function saveManualFieldsAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("documents.correct");
    const versionId = str(f, "versionId");
    const current = await db.extractedField.findMany({ where: { versionId, supersededById: null } });
    const lines = Math.min(50, Number(str(f, "lineCount")) || 0);
    let changed = 0;
    const handle = async (key: string, lineNo: number | null) => {
      const suffix = lineNo === null ? "" : `_${lineNo}`;
      const text = str(f, `v_${key}${suffix}`);
      const unit = str(f, `u_${key}${suffix}`);
      const currency = str(f, `c_${key}${suffix}`);
      const cur = current.find((c) => c.fieldKey === key && c.lineNo === lineNo);
      const same = (cur?.valueText ?? "") === text && (cur?.unit ?? "") === unit && (cur?.currency ?? "") === currency;
      if (same || (!cur && !text)) return;
      await setFieldValue({ versionId, fieldKey: key, lineNo, value: { text: text || null, unit: unit || null, currency: currency || null }, note: str(f, "note") || "Manual entry", actorId: u.id });
      changed++;
    };
    for (const d of HEADER_FIELDS) await handle(d.key, null);
    for (let l = 1; l <= lines; l++) for (const d of LINE_FIELDS) await handle(d.key, l);
    const v = await db.documentVersion.findUniqueOrThrow({ where: { id: versionId } });
    if (v.source === "MANUAL_ENTRY" && ["PENDING", "TEXT_EXTRACTED"].includes(v.extractionStatus)) await db.documentVersion.update({ where: { id: versionId }, data: { extractionStatus: "EXTRACTED" } });
    revalidatePath(`/documents/v/${versionId}`);
    revalidatePath(txnPath(await txnOfVersion(versionId)));
    return `${changed} value(s) saved.`;
  });
}

export async function removeLineAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("documents.correct");
    const versionId = str(f, "versionId");
    if (!str(f, "note")) throw new DocumentError("Enter the reason for removing this line.");
    await removeLine(versionId, Number(str(f, "lineNo")), u.id, str(f, "note"));
    revalidatePath(`/documents/v/${versionId}`);
    return "Line removed (history retained).";
  });
}

export async function verifyVersionAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("documents.correct");
    const versionId = str(f, "versionId");
    await markVersionVerified(versionId, u.id);
    revalidatePath(`/documents/v/${versionId}`);
    revalidatePath(txnPath(await txnOfVersion(versionId)));
    return "Extraction marked as verified.";
  });
}

export async function setBasisAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("documents.basis");
    const versionId = str(f, "versionId");
    await setBasisVersion(versionId, str(f, "basisVersionId"), u.id);
    revalidatePath(txnPath(await txnOfVersion(versionId)));
    return "Basis version set. Re-run reconciliation.";
  });
}

export async function reconcileAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("recon.run");
    const id = str(f, "transactionId");
    const out = await reconcileTransaction(id, u.id);
    revalidatePath(txnPath(id));
    return out.map((o) => `${STAGE_LABEL[o.stage]}: ${o.status === "RUN" ? o.overall : "skipped – " + o.reason}`).join(" · ");
  });
}

export async function resolveDiscrepancyAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("discrepancies.resolve");
    const status = str(f, "status") as "EXCEPTION_ACCEPTED" | "CONFIRMED_EQUIVALENT" | "OPEN";
    if (!["EXCEPTION_ACCEPTED", "CONFIRMED_EQUIVALENT", "OPEN"].includes(status)) throw new DocumentError("Invalid resolution.");
    await resolveDiscrepancy({ discrepancyId: str(f, "discrepancyId"), status, note: str(f, "note"), actorId: u.id });
    revalidatePath(txnPath(str(f, "transactionId")));
    return "Recorded.";
  });
}

export async function decisionAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("approvals.verify");
    const decision = str(f, "decision") === "APPROVED" ? "APPROVED" : "REJECTED";
    const transactionId = str(f, "transactionId");
    if (str(f, "attest") !== "1" && decision === "APPROVED") throw new DocumentError("Confirm that you personally reviewed the original documents and reconciliation.");
    await recordDecision({ transactionId, user: u, decision, comments: str(f, "comments") || null, viewedSnapshotHash: str(f, "snapshotHash"), ip: await clientIp() });
    revalidatePath(txnPath(transactionId));
    revalidatePath("/approvals");
    return decision === "APPROVED" ? "Your approval was recorded." : "Your rejection was recorded.";
  });
}
