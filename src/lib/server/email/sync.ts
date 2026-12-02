import "server-only";
import { db } from "../db";
import { audit } from "../audit";
import { AppError } from "../errors";
import { notifyRoles } from "../notify";
import { gmailSync } from "./gmail";
import { yahooSync } from "./yahoo";
import { providerConfigured } from "./oauth";

export async function syncAccount(accountId: string) {
  const acct = await db.emailAccount.findUniqueOrThrow({ where: { id: accountId } });
  if (!providerConfigured(acct.provider)) throw new AppError(`${acct.provider} OAuth client is not configured on the server.`);
  if (acct.status === "DISCONNECTED") throw new AppError("Account is disconnected.");
  const started = new Date();
  try {
    const counts = acct.provider === "GMAIL" ? await gmailSync(accountId) : await yahooSync(accountId);
    await db.emailAccount.update({ where: { id: accountId }, data: { lastSyncAt: started, status: "CONNECTED", lastError: null } });
    await audit({ action: "email.sync", entityType: "EmailAccount", entityId: accountId, details: counts });
    return counts;
  } catch (e) {
    const msg = (e as Error).message.slice(0, 500);
    await db.emailAccount.update({ where: { id: accountId }, data: { status: "ERROR", lastError: msg } });
    await notifyRoles(["ADMIN", "SUPER_ADMIN"], { type: "PROCESSING_FAILED", title: `Email sync failed for ${acct.emailAddress}`, body: msg, link: "/email" });
    throw e;
  }
}

export async function syncAll() {
  const accounts = await db.emailAccount.findMany({ where: { status: { in: ["CONNECTED", "ERROR"] } } });
  const results: Record<string, unknown> = {};
  for (const a of accounts) {
    try { results[a.emailAddress] = await syncAccount(a.id); } catch (e) { results[a.emailAddress] = { error: (e as Error).message }; }
  }
  return results;
}
