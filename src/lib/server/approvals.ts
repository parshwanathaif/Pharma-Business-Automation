import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { audit } from "./audit";
import { AppError } from "./errors";
import { sha256 } from "./crypto";
import { notifyUsers } from "./notify";
import { currentVersionOfType } from "./transactions";
import type { CurrentUser } from "./auth";

type Tx = Prisma.TransactionClient | typeof db;

export const POSITIONS = [1, 2, 3] as const;

export interface ApprovalSnapshot {
  documents: Record<string, { versionId: string; label: string } | null>;
  reconRuns: Record<string, string | null>;
  staleRuns: string[];
  openDiscrepancies: number;
  fieldRevision: string;
}

/** Exactly what a verifier is looking at: document versions, reconciliation runs and field state. */
export async function computeSnapshot(transactionId: string, tx: Tx = db): Promise<{ snapshot: ApprovalSnapshot; hash: string }> {
  const documents: ApprovalSnapshot["documents"] = {};
  const versionIds: string[] = [];
  for (const t of ["RFQ", "QUOTATION", "PO", "SO"]) {
    const v = await currentVersionOfType(transactionId, t, tx);
    documents[t] = v ? { versionId: v.id, label: `${v.document.docNumber ?? t} ${v.revisionLabel}` } : null;
    if (v) versionIds.push(v.id);
  }
  // include the accepted basis versions, which may not be the latest of their type
  const basis = await tx.documentVersion.findMany({ where: { id: { in: versionIds } }, select: { basisVersionId: true } });
  for (const b of basis) if (b.basisVersionId && !versionIds.includes(b.basisVersionId)) versionIds.push(b.basisVersionId);

  const runs = await tx.reconciliationRun.findMany({ where: { transactionId, isCurrent: true }, select: { id: true, stage: true, staleReason: true } });
  const reconRuns: Record<string, string | null> = { RFQ_VS_QUOTATION: null, QUOTATION_VS_PO: null, PO_VS_SO: null };
  for (const r of runs) reconRuns[r.stage] = r.id;
  const openDiscrepancies = await tx.discrepancy.count({ where: { status: "OPEN", result: { run: { transactionId, isCurrent: true } } } });
  // latest field id per version changes whenever a value is corrected
  const lastField = await tx.extractedField.findFirst({ where: { versionId: { in: versionIds } }, orderBy: { createdAt: "desc" }, select: { id: true } });
  const snapshot: ApprovalSnapshot = {
    documents,
    reconRuns,
    staleRuns: runs.filter((r) => r.staleReason).map((r) => r.stage),
    openDiscrepancies,
    fieldRevision: `${versionIds.sort().join(",")}#${lastField?.id ?? ""}`,
  };
  const hash = sha256(JSON.stringify({ d: documents, r: reconRuns, f: snapshot.fieldRevision }));
  return { snapshot, hash };
}

/** Any change to documents / values / reconciliation invalidates all live approvals. */
export async function invalidateApprovals(transactionId: string, reason: string, actorId: string | null, tx: Tx = db) {
  const live = await tx.approvalRecord.findMany({ where: { transactionId, invalidatedAt: null } });
  if (!live.length) return 0;
  await tx.approvalRecord.updateMany({ where: { id: { in: live.map((a) => a.id) } }, data: { invalidatedAt: new Date(), invalidatedReason: reason } });
  const t = await tx.transaction.findUniqueOrThrow({ where: { id: transactionId } });
  if (t.status === "FINAL_APPROVED" || t.status === "REJECTED" || t.status === "UNDER_VERIFICATION") {
    await tx.transaction.update({ where: { id: transactionId }, data: { status: "UNDER_VERIFICATION", finalApprovedAt: null } });
  }
  await audit({ actorId, action: "approval.invalidated", entityType: "Transaction", entityId: transactionId, details: { reason, count: live.length } }, tx);
  await notifyUsers(live.map((a) => a.userId), {
    type: "APPROVAL_INVALIDATED",
    title: `${t.txnNumber}: your verification was invalidated`,
    body: reason,
    link: `/transactions/${transactionId}`,
  }, tx);
  return live.length;
}

export interface VerificationState {
  slots: Array<{ position: number; label: string; userId: string | null; userName: string | null; record: { id: string; decision: string; decidedAt: Date; comments: string | null; verifierName: string } | null }>;
  approvedCount: number;
  isFinal: boolean;
}

export async function verificationState(transactionId: string): Promise<VerificationState> {
  const [slots, records] = await Promise.all([
    db.verifierSlot.findMany({ orderBy: { position: "asc" }, include: { user: true } }),
    db.approvalRecord.findMany({ where: { transactionId, invalidatedAt: null }, orderBy: { decidedAt: "desc" } }),
  ]);
  const out = slots.map((s) => {
    const r = records.find((x) => x.position === s.position) ?? null;
    return {
      position: s.position,
      label: s.label,
      userId: s.userId,
      userName: s.user?.name ?? null,
      record: r ? { id: r.id, decision: r.decision, decidedAt: r.decidedAt, comments: r.comments, verifierName: r.verifierName } : null,
    };
  });
  const approvedCount = out.filter((s) => s.record?.decision === "APPROVED").length;
  return { slots: out, approvedCount, isFinal: approvedCount === 3 };
}

export class ApprovalError extends AppError {}

/**
 * Record a verifier's own decision. The verifier position comes from the
 * authenticated user's slot assignment - it cannot be chosen by the client,
 * so nobody can approve on behalf of another person.
 */
export async function recordDecision(params: {
  transactionId: string;
  user: CurrentUser;
  decision: "APPROVED" | "REJECTED";
  comments: string | null;
  viewedSnapshotHash: string;
  ip: string | null;
}) {
  const { transactionId, user, decision } = params;
  if (!user.perms.includes("approvals.verify")) throw new ApprovalError("You do not have verification permission.");
  return db.$transaction(async (tx) => {
    const slot = await tx.verifierSlot.findUnique({ where: { userId: user.id } });
    if (!slot) throw new ApprovalError("You are not assigned to a verifier position.");
    const txn = await tx.transaction.findUniqueOrThrow({ where: { id: transactionId } });
    if (txn.status === "CANCELLED") throw new ApprovalError("Transaction is cancelled.");

    const { snapshot, hash } = await computeSnapshot(transactionId, tx);
    if (hash !== params.viewedSnapshotHash) {
      throw new ApprovalError("The transaction changed while you were reviewing it. Reload and review the current documents before deciding.");
    }
    const live = await tx.approvalRecord.findMany({ where: { transactionId, invalidatedAt: null } });
    if (live.some((a) => a.position === slot.position)) throw new ApprovalError(`Position ${slot.position} (${slot.label}) has already recorded a decision for the current documents.`);
    if (live.some((a) => a.userId === user.id)) throw new ApprovalError("You have already recorded a decision on this transaction in another position.");

    if (decision === "APPROVED") {
      if (!snapshot.documents.SO) throw new ApprovalError("A Sales Order is required before verification.");
      if (!snapshot.documents.PO) throw new ApprovalError("A Purchase Order is required before verification.");
      if (!snapshot.reconRuns.PO_VS_SO || !snapshot.reconRuns.QUOTATION_VS_PO) throw new ApprovalError("Reconciliation has not been run for all stages.");
      if (snapshot.staleRuns.length) throw new ApprovalError(`Reconciliation is out of date (${snapshot.staleRuns.join(", ")}). Re-run before approving.`);
      if (snapshot.openDiscrepancies > 0) {
        throw new ApprovalError(`${snapshot.openDiscrepancies} discrepancy(ies) are still open. Each must be resolved, confirmed or formally accepted as an exception before approval.`);
      }
      const pendingFields = await tx.extractedField.count({
        where: { supersededById: null, needsReview: true, version: { document: { transactionId } }, versionId: { in: Object.values(snapshot.documents).filter(Boolean).map((d) => d!.versionId) } },
      });
      if (pendingFields) throw new ApprovalError(`${pendingFields} low-confidence extracted value(s) have not been verified.`);
      for (let p = 1; p < slot.position; p++) {
        if (!live.some((a) => a.position === p && a.decision === "APPROVED")) {
          throw new ApprovalError(`Position ${p} must approve before position ${slot.position}.`);
        }
      }
    } else if (!params.comments?.trim()) {
      throw new ApprovalError("A comment explaining the rejection is required.");
    }

    const rec = await tx.approvalRecord.create({
      data: {
        transactionId,
        position: slot.position,
        userId: user.id,
        verifierName: user.name,
        decision,
        comments: params.comments,
        snapshot: snapshot as unknown as Prisma.InputJsonValue,
        snapshotHash: hash,
        ipAddress: params.ip,
      },
    });
    await audit({ actorId: user.id, action: `approval.${decision.toLowerCase()}`, entityType: "Transaction", entityId: transactionId, details: { position: slot.position, snapshotHash: hash, comments: params.comments }, ip: params.ip }, tx);

    const approvedNow = live.filter((a) => a.decision === "APPROVED").length + (decision === "APPROVED" ? 1 : 0);
    if (decision === "REJECTED") {
      await tx.transaction.update({ where: { id: transactionId }, data: { status: "REJECTED", finalApprovedAt: null } });
      const notify = [txn.assignedToId, txn.createdById].filter(Boolean) as string[];
      await notifyUsers(notify, { type: "VERIFICATION_PENDING", title: `${txn.txnNumber} rejected at ${slot.label}`, body: params.comments ?? undefined, link: `/transactions/${transactionId}` }, tx);
    } else if (approvedNow >= 3) {
      await tx.transaction.update({ where: { id: transactionId }, data: { status: "FINAL_APPROVED", finalApprovedAt: new Date() } });
      await audit({ actorId: user.id, action: "transaction.final_approved", entityType: "Transaction", entityId: transactionId, details: { snapshotHash: hash } }, tx);
      const admins = await tx.user.findMany({ where: { roleCode: { in: ["SUPER_ADMIN", "ADMIN"] }, isActive: true }, select: { id: true } });
      await notifyUsers([...admins.map((a) => a.id), ...(txn.assignedToId ? [txn.assignedToId] : [])], {
        type: "VERIFICATION_COMPLETE",
        title: `${txn.txnNumber}: FINAL APPROVED`,
        body: "All three verifications completed.",
        link: `/transactions/${transactionId}`,
      }, tx);
    } else {
      await tx.transaction.update({ where: { id: transactionId }, data: { status: "UNDER_VERIFICATION" } });
      const next = await tx.verifierSlot.findUnique({ where: { position: slot.position + 1 } });
      if (next?.userId) {
        await notifyUsers([next.userId], { type: "VERIFICATION_PENDING", title: `${txn.txnNumber} awaits your ${next.label}`, link: `/transactions/${transactionId}` }, tx);
      }
    }
    return rec;
  });
}
