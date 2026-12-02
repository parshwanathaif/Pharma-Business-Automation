import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { openIssueCounts, txnTone, type Tone } from "./queries";
import type { TxnCardData } from "@/components/txn-card";

/** Load transactions as visual cards, optionally filtered by reconciliation colour. */
export async function loadTxnCards(where: Prisma.TransactionWhereInput, opts: { take?: number; skip?: number; tone?: string; orderBy?: Prisma.TransactionOrderByWithRelationInput } = {}): Promise<TxnCardData[]> {
  const rows = await db.transaction.findMany({
    where,
    orderBy: opts.orderBy ?? { updatedAt: "desc" },
    take: opts.tone ? 500 : opts.take ?? 60,
    skip: opts.tone ? 0 : opts.skip ?? 0,
    include: {
      customer: { select: { name: true } },
      assignedTo: { select: { name: true } },
      documents: { select: { typeCode: true, versions: { orderBy: { revisionNo: "desc" }, take: 1, select: { lineItems: { select: { productName: true } } } } } },
      reconRuns: { where: { isCurrent: true }, select: { id: true } },
    },
  });
  const issues = await openIssueCounts(rows.map((r) => r.id));
  const cards = rows.map((r) => {
    const i = issues.get(r.id);
    const products = [...new Set(r.documents.flatMap((d) => d.versions.flatMap((v) => v.lineItems.map((l) => l.productName).filter(Boolean) as string[])))];
    return {
      id: r.id, txnNumber: r.txnNumber, title: r.title, status: r.status, customer: r.customer?.name ?? null, assignee: r.assignedTo?.name ?? null,
      updatedAt: r.updatedAt, docs: [...new Set(r.documents.map((d) => d.typeCode))], tone: txnTone(i, r.reconRuns.length > 0) as Tone,
      open: i?.open ?? 0, critical: i?.critical ?? 0, stale: i?.stale ?? false, products,
    };
  });
  const filtered = opts.tone ? cards.filter((c) => c.tone === opts.tone) : cards;
  return opts.tone ? filtered.slice(opts.skip ?? 0, (opts.skip ?? 0) + (opts.take ?? 60)) : filtered;
}
