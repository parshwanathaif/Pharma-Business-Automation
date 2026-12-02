import "server-only";
import type { Prisma, RoleCode } from "@prisma/client";
import { db } from "./db";

export const NOTIFICATION_TYPES = {
  RFQ_RECEIVED: "New RFQ received",
  PO_RECEIVED: "New PO received",
  CRITICAL_DISCREPANCY: "Critical discrepancy identified",
  PROCESSING_FAILED: "Document processing failed",
  QUOTATION_AWAITING_APPROVAL: "Quotation awaiting approval",
  SO_AWAITING_APPROVAL: "Sales Order awaiting approval",
  VERIFICATION_PENDING: "Pending verifier approval",
  VERIFICATION_COMPLETE: "All three verifications completed",
  REVISION_RECEIVED: "Revised document received",
  APPROVAL_INVALIDATED: "Approval invalidated by document change",
} as const;
export type NotificationType = keyof typeof NOTIFICATION_TYPES;

type Tx = Prisma.TransactionClient | typeof db;

/** Notify specific users, honouring their in-app preferences. */
export async function notifyUsers(userIds: string[], n: { type: NotificationType; title: string; body?: string; link?: string }, tx: Tx = db) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return;
  const optedOut = await tx.notificationPreference.findMany({ where: { userId: { in: ids }, type: n.type, inApp: false }, select: { userId: true } });
  const skip = new Set(optedOut.map((o) => o.userId));
  const data = ids.filter((id) => !skip.has(id)).map((userId) => ({ userId, type: n.type, title: n.title, body: n.body, link: n.link }));
  if (data.length) await tx.notification.createMany({ data });
}

export async function notifyRoles(roles: RoleCode[], n: Parameters<typeof notifyUsers>[1], tx: Tx = db) {
  const users = await tx.user.findMany({ where: { roleCode: { in: roles }, isActive: true }, select: { id: true } });
  await notifyUsers(users.map((u) => u.id), n, tx);
}
