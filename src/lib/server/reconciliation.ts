import "server-only";
import { Prisma, type ReconStage } from "@prisma/client";
import { db } from "./db";
import { audit } from "./audit";
import { AppError } from "./errors";
import { buildSnapshot } from "./snapshot";
import { currentVersionOfType } from "./transactions";
import { ENGINE_VERSION, isIssue, reconcile, summarise } from "../recon/engine";
import type { ResultRow, Tolerance } from "../recon/types";
import { FIELD_MAP } from "../domain/fields";
import { ai, aiConfigured } from "./ai";
import { invalidateApprovals } from "./approvals";
import { autoLinkBasis } from "./documents";
import { notifyRoles, notifyUsers } from "./notify";

const STAGES: Array<{ stage: ReconStage; left: string; right: string }> = [
  { stage: "RFQ_VS_QUOTATION", left: "RFQ", right: "QUOTATION" },
  { stage: "QUOTATION_VS_PO", left: "QUOTATION", right: "PO" },
  { stage: "PO_VS_SO", left: "PO", right: "SO" },
];

export interface StageOutcome {
  stage: ReconStage;
  status: "RUN" | "SKIPPED";
  reason?: string;
  runId?: string;
  overall?: string;
}

const MAX_AI_JUDGEMENTS = 15;

/** Optional advisory AI pass on free-text differences. Never produces MATCH. */
async function semanticPass(rows: ResultRow[], leftLabel: string, rightLabel: string) {
  if (!aiConfigured()) return;
  const candidates = rows.filter((r) => r.status === "NEEDS_HUMAN_REVIEW" && r.leftValue && r.rightValue && ["text", "condition", "address"].includes(FIELD_MAP[r.parameter]?.kind ?? ""));
  for (const r of candidates.slice(0, MAX_AI_JUDGEMENTS)) {
    try {
      const j = await ai().judgeEquivalence({ parameter: r.parameterLabel, left: r.leftValue!, right: r.rightValue!, leftDoc: leftLabel, rightDoc: rightLabel });
      if (j.data.equivalent && j.data.confidence >= 0.85) {
        r.status = "SEMANTICALLY_EQUIVALENT";
        r.method = "AI_SEMANTIC";
        r.risk = "LOW";
        r.explanation = `AI assessment (advisory): ${j.data.rationale}`;
        r.suggestedAction = "AI considers the wording equivalent; a verifier must confirm.";
      } else {
        r.explanation = `AI assessment (advisory): ${j.data.materialDifference ?? j.data.rationale}`;
      }
    } catch (e) {
      r.explanation = `${r.explanation ?? ""} (AI semantic check unavailable: ${(e as Error).message.slice(0, 120)})`.trim();
    }
  }
}

async function resolveStagePair(transactionId: string, left: string, right: string) {
  const r = await currentVersionOfType(transactionId, right);
  if (!r) return { skip: `No ${right} uploaded yet.` } as const;
  if (!["EXTRACTED", "NEEDS_REVIEW", "VERIFIED"].includes(r.extractionStatus)) return { skip: `${right} ${r.revisionLabel} has no extracted data (${r.extractionStatus}).` } as const;
  let leftId = r.basisVersionId;
  if (!leftId) {
    await autoLinkBasis(r.id, null); // reference-number match or single version only
    leftId = (await db.documentVersion.findUniqueOrThrow({ where: { id: r.id } })).basisVersionId;
  }
  if (!leftId) {
    const versions = await db.documentVersion.findMany({ where: { document: { transactionId, typeCode: left } }, orderBy: { createdAt: "desc" } });
    if (!versions.length) return { skip: `No ${left} uploaded yet.` } as const;
    if (versions.length > 1) return { skip: `Select which ${left} version this ${right} responds to (multiple versions exist; the latest is never assumed).` } as const;
    leftId = versions[0].id;
  }
  const l = await db.documentVersion.findUniqueOrThrow({ where: { id: leftId } });
  if (!["EXTRACTED", "NEEDS_REVIEW", "VERIFIED"].includes(l.extractionStatus)) return { skip: `${left} ${l.revisionLabel} has no extracted data (${l.extractionStatus}).` } as const;
  return { leftId, rightId: r.id } as const;
}

export async function reconcileTransaction(transactionId: string, actorId: string | null): Promise<StageOutcome[]> {
  const txn = await db.transaction.findUniqueOrThrow({ where: { id: transactionId } });
  const tolerances: Tolerance[] = (await db.toleranceRule.findMany({ where: { isActive: true, OR: [{ customerId: null }, { customerId: txn.customerId ?? undefined }] } }))
    .map((t) => ({ parameter: t.parameter, kind: t.kind, value: Number(t.value), reason: t.reason }));
  const products = await db.product.findMany({ where: { isActive: true }, select: { name: true, synonyms: true } });
  const productSynonyms = products.filter((p) => p.synonyms.length).map((p) => [p.name, ...p.synonyms]);

  const outcomes: StageOutcome[] = [];
  let criticalTotal = 0;
  for (const s of STAGES) {
    const pair = await resolveStagePair(transactionId, s.left, s.right);
    if ("skip" in pair) {
      outcomes.push({ stage: s.stage, status: "SKIPPED", reason: pair.skip });
      continue;
    }
    const [L, R] = await Promise.all([buildSnapshot(pair.leftId!), buildSnapshot(pair.rightId!)]);
    const rows = reconcile(L, R, s.stage, { tolerances, productSynonyms });
    await semanticPass(rows, L.label, R.label);
    const summary = summarise(rows);
    criticalTotal += summary.critical;

    const runId = await db.$transaction(async (tx) => {
      const previous = await tx.reconciliationRun.findFirst({
        where: { transactionId, stage: s.stage, isCurrent: true },
        include: { results: { include: { discrepancy: true } } },
      });
      await tx.reconciliationRun.updateMany({ where: { transactionId, stage: s.stage, isCurrent: true }, data: { isCurrent: false } });
      const run = await tx.reconciliationRun.create({
        data: {
          transactionId, stage: s.stage, leftVersionId: pair.leftId!, rightVersionId: pair.rightId!, engineVersion: ENGINE_VERSION,
          summary: summary as unknown as Prisma.InputJsonValue, createdById: actorId,
        },
      });
      for (const r of rows) {
        const res = await tx.reconciliationResult.create({
          data: {
            runId: run.id, parameter: r.parameter, parameterLabel: r.parameterLabel, section: r.section, lineNo: r.lineNo,
            leftValue: r.leftValue, rightValue: r.rightValue, status: r.status, difference: r.difference,
            financialImpact: r.financialImpact === null ? null : new Prisma.Decimal(r.financialImpact), impactCurrency: r.impactCurrency,
            risk: r.risk, leftSource: r.leftSource, rightSource: r.rightSource, suggestedAction: r.suggestedAction, explanation: r.explanation, method: r.method,
          },
        });
        // our own terms appearing in the quotation but not in the RFQ are informational only
        const informational = s.stage === "RFQ_VS_QUOTATION" && r.status === "ADDITIONAL_CONDITION" && r.risk === "LOW";
        if (isIssue(r.status) && !informational) {
          // a human decision on the *identical* issue (same values) carries over; anything else re-opens
          const same = previous?.results.find((p) => p.parameter === r.parameter && p.lineNo === r.lineNo && p.leftValue === r.leftValue && p.rightValue === r.rightValue && p.status === r.status && p.discrepancy && p.discrepancy.status !== "OPEN");
          await tx.discrepancy.create({
            data: same?.discrepancy
              ? { resultId: res.id, status: same.discrepancy.status, resolvedById: same.discrepancy.resolvedById, resolvedAt: same.discrepancy.resolvedAt, resolutionNote: `${same.discrepancy.resolutionNote ?? ""} [carried over from previous run]` }
              : { resultId: res.id },
          });
        }
      }
      // issues from the previous run that disappeared were resolved by the new document version
      await audit({ actorId, action: "reconciliation.run", entityType: "Transaction", entityId: transactionId, details: { stage: s.stage, runId: run.id, left: L.label, right: R.label, summary } }, tx);
      return run.id;
    });
    outcomes.push({ stage: s.stage, status: "RUN", runId, overall: summary.overall });
  }

  // runs whose right-hand document disappeared from the stage are no longer current
  await invalidateApprovals(transactionId, "Reconciliation re-run", actorId);
  if (criticalTotal > 0) {
    const n = { type: "CRITICAL_DISCREPANCY" as const, title: `${txn.txnNumber}: ${criticalTotal} critical discrepancy(ies)`, link: `/transactions/${transactionId}` };
    await notifyRoles(["ADMIN", "SUPER_ADMIN"], n);
    if (txn.assignedToId) await notifyUsers([txn.assignedToId], n);
  }
  return outcomes;
}

export async function resolveDiscrepancy(params: { discrepancyId: string; status: "EXCEPTION_ACCEPTED" | "CONFIRMED_EQUIVALENT" | "OPEN"; note: string; actorId: string }) {
  if (!params.note.trim()) throw new AppError("A justification note is required.");
  const d = await db.discrepancy.findUniqueOrThrow({ where: { id: params.discrepancyId }, include: { result: { include: { run: true } } } });
  if (!d.result.run.isCurrent) throw new AppError("This discrepancy belongs to an outdated reconciliation run.");
  if (params.status === "CONFIRMED_EQUIVALENT" && !["SEMANTICALLY_EQUIVALENT", "NEEDS_HUMAN_REVIEW", "ADDITIONAL_CONDITION"].includes(d.result.status)) {
    throw new AppError("Only equivalence / review items can be confirmed as equivalent. Mismatches must be corrected or accepted as an exception.");
  }
  await db.$transaction(async (tx) => {
    await tx.discrepancy.update({
      where: { id: d.id },
      data: params.status === "OPEN"
        ? { status: "OPEN", resolvedById: null, resolvedAt: null, resolutionNote: params.note }
        : { status: params.status, resolvedById: params.actorId, resolvedAt: new Date(), resolutionNote: params.note },
    });
    await audit({ actorId: params.actorId, action: `discrepancy.${params.status.toLowerCase()}`, entityType: "Discrepancy", entityId: d.id, details: { transactionId: d.result.run.transactionId, parameter: d.result.parameterLabel, lineNo: d.result.lineNo, resultStatus: d.result.status, note: params.note } }, tx);
    await invalidateApprovals(d.result.run.transactionId, `Discrepancy "${d.result.parameterLabel}" ${params.status === "OPEN" ? "re-opened" : "resolved"}`, params.actorId, tx);
  });
}
