import "server-only";
import type { Prisma, TransactionStatus } from "@prisma/client";
import { db } from "./db";

export const OPEN_STATUSES: TransactionStatus[] = ["RFQ_RECEIVED", "QUOTATION_IN_PREPARATION", "QUOTATION_SENT", "PO_RECEIVED", "SO_IN_PREPARATION", "UNDER_VERIFICATION", "REJECTED"];

export interface TxnFilters {
  q?: string;
  customer?: string;
  product?: string;
  status?: string;
  assignee?: string;
  approval?: string;
  from?: string;
  to?: string;
}

export function txnWhere(f: TxnFilters): Prisma.TransactionWhereInput {
  const and: Prisma.TransactionWhereInput[] = [];
  if (f.q) and.push({ OR: [{ txnNumber: { contains: f.q, mode: "insensitive" } }, { title: { contains: f.q, mode: "insensitive" } }, { documents: { some: { docNumber: { contains: f.q, mode: "insensitive" } } } }] });
  if (f.customer) and.push({ OR: [{ customer: { name: { contains: f.customer, mode: "insensitive" } } }, { title: { contains: f.customer, mode: "insensitive" } }] });
  if (f.product) and.push({ documents: { some: { versions: { some: { lineItems: { some: { productName: { contains: f.product, mode: "insensitive" } } } } } } } });
  if (f.status) and.push({ status: f.status as TransactionStatus });
  if (f.assignee) and.push({ assignedToId: f.assignee });
  if (f.approval === "final") and.push({ status: "FINAL_APPROVED" });
  if (f.approval === "pending") and.push({ status: { in: ["SO_IN_PREPARATION", "UNDER_VERIFICATION"] } });
  if (f.approval === "rejected") and.push({ status: "REJECTED" });
  if (f.from) and.push({ createdAt: { gte: new Date(f.from) } });
  if (f.to) and.push({ createdAt: { lte: new Date(f.to + "T23:59:59Z") } });
  return and.length ? { AND: and } : {};
}

/** Open discrepancy counts per transaction (current runs only). */
export async function openIssueCounts(transactionIds: string[]) {
  if (!transactionIds.length) return new Map<string, { open: number; critical: number; stale: boolean; mismatch: number; review: number; additional: number }>();
  const rows = await db.discrepancy.findMany({
    where: { status: "OPEN", result: { run: { isCurrent: true, transactionId: { in: transactionIds } } } },
    select: { result: { select: { status: true, risk: true, run: { select: { transactionId: true } } } } },
  });
  const stale = await db.reconciliationRun.findMany({ where: { transactionId: { in: transactionIds }, isCurrent: true, staleReason: { not: null } }, select: { transactionId: true } });
  const m = new Map<string, { open: number; critical: number; stale: boolean; mismatch: number; review: number; additional: number }>();
  for (const id of transactionIds) m.set(id, { open: 0, critical: 0, stale: false, mismatch: 0, review: 0, additional: 0 });
  for (const r of rows) {
    const e = m.get(r.result.run.transactionId)!;
    e.open++;
    if (r.result.status === "CRITICAL_MISMATCH" || r.result.risk === "CRITICAL") e.critical++;
    else if (r.result.status === "MISMATCH") e.mismatch++;
    else if (r.result.status === "MISSING_INFORMATION" || r.result.status === "NEEDS_HUMAN_REVIEW") e.review++;
    else e.additional++;
  }
  for (const s of stale) m.get(s.transactionId)!.stale = true;
  return m;
}

export type Tone = "red" | "orange" | "yellow" | "blue" | "green" | "none";

/** Colour that summarises a transaction's reconciliation state (spec colour code). */
export function txnTone(i: { open: number; critical: number; mismatch: number; review: number; additional: number } | undefined, reconciled: boolean): Tone {
  if (!i) return "none";
  if (i.critical) return "red";
  if (i.mismatch) return "orange";
  if (i.review) return "yellow";
  if (i.additional) return "blue";
  return reconciled ? "green" : "none";
}

export async function dashboardStats() {
  const now = new Date();
  const [total, byStatus, rfqEmails, critical, overdue, poWithIssues, cleanRecon] = await Promise.all([
    db.transaction.count(),
    db.transaction.groupBy({ by: ["status"], _count: true }),
    db.emailMessage.count({ where: { classification: "RFQ", receivedAt: { gte: new Date(now.getTime() - 7 * 86400000) } } }),
    db.discrepancy.count({ where: { status: "OPEN", result: { run: { isCurrent: true }, OR: [{ status: "CRITICAL_MISMATCH" }, { risk: "CRITICAL" }] } } }),
    db.transaction.count({ where: { dueDate: { lt: now }, status: { in: OPEN_STATUSES } } }),
    db.transaction.count({ where: { reconRuns: { some: { isCurrent: true, stage: "QUOTATION_VS_PO", results: { some: { discrepancy: { status: "OPEN" } } } } } } }),
    db.transaction.count({ where: { reconRuns: { some: { isCurrent: true, stage: "PO_VS_SO", staleReason: null } }, NOT: { reconRuns: { some: { isCurrent: true, OR: [{ staleReason: { not: null } }, { results: { some: { discrepancy: { status: "OPEN" } } } }] } } } } }),
  ]);
  const s = Object.fromEntries(byStatus.map((b) => [b.status, b._count])) as Partial<Record<TransactionStatus, number>>;
  return {
    total,
    newRfqs: (s.RFQ_RECEIVED ?? 0),
    rfqEmails,
    quotationsPending: (s.QUOTATION_IN_PREPARATION ?? 0),
    posReceived: (s.PO_RECEIVED ?? 0),
    poWithIssues,
    soPending: (s.SO_IN_PREPARATION ?? 0),
    reconCompleted: cleanRecon,
    awaitingApproval: (s.UNDER_VERIFICATION ?? 0) + (s.SO_IN_PREPARATION ?? 0),
    finalApproved: s.FINAL_APPROVED ?? 0,
    critical,
    overdue,
  };
}
