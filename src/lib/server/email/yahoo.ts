import "server-only";
import { ImapFlow } from "imapflow";
import { db } from "../db";
import { audit } from "../audit";
import { ingestRawEmail } from "./ingest";
import { assertMailboxAllowed, openTokens, REDIRECT, sealTokens, type TokenBundle } from "./oauth";

const AUTH_URL = "https://api.login.yahoo.com/oauth2/request_auth";
const TOKEN_URL = "https://api.login.yahoo.com/oauth2/get_token";
const USERINFO_URL = "https://api.login.yahoo.com/openid/v1/userinfo";
// Yahoo grants IMAP access through the "mail-r" scope for approved apps.
export const YAHOO_SCOPES = "openid email mail-r";

export function yahooAuthUrl(state: string) {
  const u = new URL(AUTH_URL);
  u.searchParams.set("client_id", process.env.YAHOO_CLIENT_ID!);
  u.searchParams.set("redirect_uri", REDIRECT.YAHOO());
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", YAHOO_SCOPES);
  u.searchParams.set("state", state);
  return u.toString();
}

async function tokenRequest(body: Record<string, string>): Promise<TokenBundle> {
  const basic = Buffer.from(`${process.env.YAHOO_CLIENT_ID}:${process.env.YAHOO_CLIENT_SECRET}`).toString("base64");
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ redirect_uri: REDIRECT.YAHOO(), ...body }),
  });
  const j = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !j.access_token) throw new Error(`Yahoo token error: ${j.error_description ?? j.error ?? res.status}`);
  return { access_token: j.access_token, refresh_token: j.refresh_token ?? null, expiry_date: Date.now() + (j.expires_in ?? 3600) * 1000 };
}

export async function yahooCompleteOAuth(code: string, actorId: string) {
  const tokens = await tokenRequest({ grant_type: "authorization_code", code });
  const info = await fetch(USERINFO_URL, { headers: { Authorization: `Bearer ${tokens.access_token}` } }).then((r) => r.json() as Promise<{ email?: string }>);
  if (!info.email) throw new Error("Yahoo did not return the account e-mail address (email scope required).");
  const email = info.email.toLowerCase();
  assertMailboxAllowed(email);
  const acct = await db.emailAccount.upsert({
    where: { provider_emailAddress: { provider: "YAHOO", emailAddress: email } },
    create: { provider: "YAHOO", emailAddress: email, status: "CONNECTED", encryptedTokens: sealTokens(tokens), connectedById: actorId },
    update: { status: "CONNECTED", encryptedTokens: sealTokens(tokens), lastError: null, connectedById: actorId },
  });
  await audit({ actorId, action: "email.account_connected", entityType: "EmailAccount", entityId: acct.id, details: { provider: "YAHOO", email } });
  return acct;
}

async function accessToken(accountId: string) {
  const acct = await db.emailAccount.findUniqueOrThrow({ where: { id: accountId } });
  if (!acct.encryptedTokens) throw new Error("Account not authorised");
  let t = openTokens(acct.encryptedTokens);
  if (!t.expiry_date || t.expiry_date < Date.now() + 60000) {
    if (!t.refresh_token) throw new Error("Yahoo authorisation expired; reconnect the account.");
    const n = await tokenRequest({ grant_type: "refresh_token", refresh_token: t.refresh_token });
    t = { ...n, refresh_token: n.refresh_token ?? t.refresh_token };
    await db.emailAccount.update({ where: { id: accountId }, data: { encryptedTokens: sealTokens(t) } });
  }
  return { acct, token: t.access_token };
}

/** IMAP (XOAUTH2) poll of the INBOX; syncCursor holds the last UID seen. */
export async function yahooSync(accountId: string, opts: { maxMessages?: number } = {}) {
  const { acct, token } = await accessToken(accountId);
  const client = new ImapFlow({ host: "imap.mail.yahoo.com", port: 993, secure: true, auth: { user: acct.emailAddress, accessToken: token }, logger: false });
  const counts = { NEW: 0, ALREADY_IMPORTED: 0, DUPLICATE: 0, FAILED: 0 };
  await client.connect();
  try {
    const lock = await client.getMailboxLock("INBOX");
    try {
      const mailbox = client.mailbox;
      const validity = mailbox && typeof mailbox === "object" ? String(mailbox.uidValidity) : "0";
      const [cv, cu] = (acct.syncCursor ?? "").split(":");
      const lastUid = cv === validity ? Number(cu) || 0 : 0;
      const range = lastUid ? `${lastUid + 1}:*` : undefined;
      const query = range ? { uid: range } : { since: new Date(Date.now() - 7 * 86400000) };
      let maxUid = lastUid;
      let n = 0;
      for await (const msg of client.fetch(query, { uid: true, source: true, threadId: true })) {
        if (msg.uid <= lastUid) continue;
        if (n++ >= (opts.maxMessages ?? 500)) break;
        maxUid = Math.max(maxUid, msg.uid);
        try {
          const r = await ingestRawEmail(accountId, `${validity}:${msg.uid}`, msg.source as Buffer, msg.threadId ?? null);
          counts[r.outcome]++;
        } catch (e) {
          counts.FAILED++;
          await audit({ action: "email.fetch_failed", entityType: "EmailAccount", entityId: accountId, details: { uid: msg.uid, error: (e as Error).message } });
        }
      }
      await db.emailAccount.update({ where: { id: accountId }, data: { syncCursor: `${validity}:${maxUid}` } });
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => undefined);
  }
  return counts;
}
