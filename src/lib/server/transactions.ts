import "server-only";
import type { Prisma, TransactionStatus } from "@prisma/client";
import { db } from "./db";
import { audit } from "./audit";

type Tx = Prisma.TransactionClient;

export async function nextTxnNumber(tx: Tx): Promise<string> {
  const year = new Date().getFullYear();
  const key = `TXN-${year}`;
  const c = await tx.counter.upsert({ where: { key }, create: { key, value: 1 }, update: { value: { increment: 1 } } });
  return `PLS-TXN-${year}-${String(c.value).padStart(5, "0")}`;
}

export async function createTransaction(input: { title: string; customerId?: string | null; assignedToId?: string | null; dueDate?: Date | null; notes?: string | null }, actorId: string | null) {
  return db.$transaction(async (tx) => {
    const txnNumber = await nextTxnNumber(tx);
    const t = await tx.transaction.create({
      data: {
        txnNumber,
        title: input.title,
        customerId: input.customerId || null,
        assignedToId: input.assignedToId || null,
        dueDate: input.dueDate ?? null,
        notes: input.notes ?? null,
        createdById: actorId,
      },
    });
    await audit({ actorId, action: "transaction.create", entityType: "Transaction", entityId: t.id, details: { txnNumber, title: input.title } }, tx);
    return t;
  });
}

/** Latest version of the latest document of a type in a transaction. */
export async function currentVersionOfType(transactionId: string, typeCode: string, tx: Tx | typeof db = db) {
  const doc = await tx.document.findFirst({
    where: { transactionId, typeCode },
    orderBy: { createdAt: "desc" },
    include: { versions: { orderBy: { revisionNo: "desc" }, take: 1, include: { document: true } } },
  });
  return doc?.versions[0] ?? null;
}

const STICKY: TransactionStatus[] = ["CANCELLED", "FINAL_APPROVED", "REJECTED"];

/** Derive status from documents present; never overrides cancelled / approved / rejected. */
export async function recomputeStatus(transactionId: string, tx: Tx | typeof db = db, opts: { force?: boolean } = {}) {
  const t = await tx.transaction.findUniqueOrThrow({ where: { id: transactionId }, include: { documents: { select: { typeCode: true } }, approvals: { where: { invalidatedAt: null } } } });
  if (STICKY.includes(t.status) && !opts.force) return t.status;
  const types = new Set(t.documents.map((d) => d.typeCode));
  let status: TransactionStatus = "RFQ_RECEIVED";
  if (types.has("SO")) status = t.approvals.length ? "UNDER_VERIFICATION" : "SO_IN_PREPARATION";
  else if (types.has("PO")) status = "PO_RECEIVED";
  else if (types.has("QUOTATION")) status = t.status === "QUOTATION_SENT" ? "QUOTATION_SENT" : "QUOTATION_IN_PREPARATION";
  if (status !== t.status) await tx.transaction.update({ where: { id: transactionId }, data: { status } });
  return status;
}
