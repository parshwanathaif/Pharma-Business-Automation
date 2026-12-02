import "server-only";
import { db } from "./db";
import { buildSnapshot } from "./snapshot";
import { buildMatrix, type StageRows } from "../recon/matrix";
import type { DocSnapshot, ResultRow } from "../recon/types";
import { computeSnapshot, verificationState } from "./approvals";

export async function loadWorkspace(transactionId: string) {
  const txn = await db.transaction.findUnique({
    where: { id: transactionId },
    include: {
      customer: true,
      assignedTo: true,
      createdBy: true,
      documents: {
        orderBy: { createdAt: "asc" },
        include: {
          type: true,
          versions: {
            orderBy: { revisionNo: "asc" },
            include: {
              uploadedBy: { select: { name: true } },
              emailMessage: { select: { id: true, subject: true, fromAddress: true, receivedAt: true } },
              basisVersion: { include: { document: true } },
              _count: { select: { fields: { where: { supersededById: null, needsReview: true } } } },
            },
          },
        },
      },
      emailMessages: { orderBy: { receivedAt: "asc" }, select: { id: true, subject: true, fromAddress: true, receivedAt: true, classification: true } },
    },
  });
  if (!txn) return null;

  const runs = await db.reconciliationRun.findMany({
    where: { transactionId, isCurrent: true },
    include: { results: { include: { discrepancy: { include: { resolvedBy: { select: { name: true } } } } }, orderBy: [{ lineNo: "asc" }, { createdAt: "asc" }] } },
  });
  const stageOrder = ["RFQ_VS_QUOTATION", "QUOTATION_VS_PO", "PO_VS_SO"];
  runs.sort((a, b) => stageOrder.indexOf(a.stage) - stageOrder.indexOf(b.stage));

  // four-stage matrix
  const snaps = new Map<string, DocSnapshot>();
  const snap = async (id: string) => { if (!snaps.has(id)) snaps.set(id, await buildSnapshot(id)); return snaps.get(id)!; };
  const stages: StageRows[] = [];
  const docs: Partial<Record<"RFQ" | "QUOTATION" | "PO" | "SO", DocSnapshot>> = {};
  for (const r of runs) {
    const [L, R] = [await snap(r.leftVersionId), await snap(r.rightVersionId)];
    stages.push({
      stage: r.stage as StageRows["stage"],
      left: L,
      right: R,
      rows: r.results.map((x) => ({
        parameter: x.parameter, parameterLabel: x.parameterLabel, section: x.section, lineNo: x.lineNo,
        leftValue: x.leftValue, rightValue: x.rightValue, status: x.status, difference: x.difference,
        financialImpact: x.financialImpact === null ? null : Number(x.financialImpact), impactCurrency: x.impactCurrency,
        risk: x.risk, leftSource: x.leftSource, rightSource: x.rightSource, suggestedAction: x.suggestedAction, explanation: x.explanation,
        method: x.method as ResultRow["method"],
      })),
    });
    const lt = L.typeCode as keyof typeof docs;
    const rt = R.typeCode as keyof typeof docs;
    if (r.stage === "QUOTATION_VS_PO" || !docs[lt]) docs[lt] = L; // the accepted quotation wins
    if (!docs[rt]) docs[rt] = R;
  }
  const matrix = buildMatrix(docs, stages);
  const verification = await verificationState(transactionId);
  const { snapshot, hash } = await computeSnapshot(transactionId);
  const allApprovals = await db.approvalRecord.findMany({ where: { transactionId }, orderBy: { decidedAt: "asc" }, include: { user: { select: { name: true, email: true } } } });

  const versionIds = txn.documents.flatMap((d) => d.versions.map((v) => v.id));
  const discrepancyIds = runs.flatMap((r) => r.results.map((x) => x.discrepancy?.id).filter(Boolean) as string[]);
  const history = await db.auditLog.findMany({
    where: { OR: [{ entityType: "Transaction", entityId: transactionId }, { entityType: "DocumentVersion", entityId: { in: versionIds } }, { entityType: "Discrepancy", entityId: { in: discrepancyIds } }, { entityType: "EmailMessage", entityId: { in: txn.emailMessages.map((e) => e.id) } }] },
    orderBy: { createdAt: "asc" },
    include: { actor: { select: { name: true } } },
    take: 500,
  });

  return { txn, runs, matrix, matrixDocs: docs, verification, snapshot, snapshotHash: hash, allApprovals, history };
}
