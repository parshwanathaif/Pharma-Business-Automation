"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertPermission } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { syncAccount } from "@/lib/server/email/sync";
import { attachEmailToTransaction, processEmail } from "@/lib/server/email/ingest";
import { createTransaction } from "@/lib/server/transactions";
import { DocumentError } from "@/lib/server/documents";
import { act, str } from "./util";
import type { ActionResult } from "@/components/action-form";

export async function syncAccountAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    await assertPermission("email.manage");
    const counts = await syncAccount(str(f, "accountId"));
    revalidatePath("/email");
    return `Sync complete: ${Object.entries(counts).map(([k, v]) => `${k.toLowerCase().replace(/_/g, " ")} ${v}`).join(", ")}`;
  });
}

export async function disconnectAccountAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("email.manage");
    const id = str(f, "accountId");
    await db.emailAccount.update({ where: { id }, data: { status: "DISCONNECTED", encryptedTokens: null } });
    await audit({ actorId: u.id, action: "email.account_disconnected", entityType: "EmailAccount", entityId: id });
    revalidatePath("/email");
    return "Disconnected and stored tokens deleted. Revoke the app in the provider's security settings as well.";
  });
}

export async function triageEmailAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  let goTo = "";
  const r = await act(async () => {
    const u = await assertPermission("email.manage");
    const id = str(f, "messageId");
    const op = str(f, "op");
    const m = await db.emailMessage.findUniqueOrThrow({ where: { id } });
    if (op === "ignore") {
      await db.emailMessage.update({ where: { id }, data: { status: "IGNORED" } });
      await audit({ actorId: u.id, action: "email.ignored", entityType: "EmailMessage", entityId: id, details: { note: str(f, "note") } });
      revalidatePath("/email/inbox");
      return "Marked as not relevant.";
    }
    if (op === "reprocess") {
      await processEmail(id);
      revalidatePath("/email/inbox");
      return "Re-processed.";
    }
    const typeCode = str(f, "typeCode");
    if (!typeCode) throw new DocumentError("Select the document type.");
    await assertPermission("documents.upload");
    let transactionId = str(f, "transactionId");
    if (op === "new") {
      const t = await createTransaction({ title: (m.subject ?? `Email from ${m.fromAddress}`).slice(0, 200), customerId: str(f, "customerId") || null }, u.id);
      transactionId = t.id;
    }
    if (!transactionId) throw new DocumentError("Select a transaction.");
    if (str(f, "classification")) await db.emailMessage.update({ where: { id }, data: { classification: str(f, "classification") as never, classificationReason: `Set by ${u.name}` } });
    await attachEmailToTransaction(id, transactionId, typeCode, str(f, "documentId") || null, u.id);
    goTo = `/transactions/${transactionId}`;
  });
  if (goTo) redirect(goTo);
  return r;
}
