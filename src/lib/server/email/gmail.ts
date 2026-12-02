import "server-only";
import { OAuth2Client } from "google-auth-library";
import { gmail as gmailApi } from "@googleapis/gmail";
import { db } from "../db";
import { audit } from "../audit";
import { ingestRawEmail } from "./ingest";
import { assertMailboxAllowed, openTokens, REDIRECT, sealTokens, type TokenBundle } from "./oauth";

// Read-only access: the application never sends mail on its own.
export const GMAIL_SCOPES = ["https://www.googleapis.com/auth/gmail.readonly", "openid", "email"];

export function gmailOAuthClient() {
  return new OAuth2Client({ clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET, redirectUri: REDIRECT.GMAIL() });
}

export function gmailAuthUrl(state: string) {
  return gmailOAuthClient().generateAuthUrl({ access_type: "offline", prompt: "consent", scope: GMAIL_SCOPES, state, include_granted_scopes: true });
}

export async function gmailCompleteOAuth(code: string, actorId: string) {
  const client = gmailOAuthClient();
  const { tokens } = await client.getToken(code);
  client.setCredentials(tokens);
  const api = gmailApi({ version: "v1", auth: client });
  const profile = await api.users.getProfile({ userId: "me" });
  const email = profile.data.emailAddress!.toLowerCase();
  assertMailboxAllowed(email);
  const prev = await db.emailAccount.findUnique({ where: { provider_emailAddress: { provider: "GMAIL", emailAddress: email } } });
  const bundle: TokenBundle = {
    access_token: tokens.access_token!,
    refresh_token: tokens.refresh_token ?? (prev?.encryptedTokens ? openTokens(prev.encryptedTokens).refresh_token : null),
    expiry_date: tokens.expiry_date ?? null,
    scope: tokens.scope ?? undefined,
  };
  const acct = await db.emailAccount.upsert({
    where: { provider_emailAddress: { provider: "GMAIL", emailAddress: email } },
    create: { provider: "GMAIL", emailAddress: email, status: "CONNECTED", encryptedTokens: sealTokens(bundle), connectedById: actorId, syncCursor: profile.data.historyId ?? null },
    update: { status: "CONNECTED", encryptedTokens: sealTokens(bundle), lastError: null, connectedById: actorId },
  });
  await audit({ actorId, action: "email.account_connected", entityType: "EmailAccount", entityId: acct.id, details: { provider: "GMAIL", email } });
  await gmailWatch(acct.id).catch(() => undefined);
  return acct;
}

async function authed(accountId: string) {
  const acct = await db.emailAccount.findUniqueOrThrow({ where: { id: accountId } });
  if (!acct.encryptedTokens) throw new Error("Account not authorised");
  const client = gmailOAuthClient();
  client.setCredentials(openTokens(acct.encryptedTokens));
  client.on("tokens", async (t) => {
    const cur = openTokens(acct.encryptedTokens!);
    await db.emailAccount.update({ where: { id: accountId }, data: { encryptedTokens: sealTokens({ ...cur, ...t, refresh_token: t.refresh_token ?? cur.refresh_token } as TokenBundle) } });
  });
  return { acct, api: gmailApi({ version: "v1", auth: client }) };
}

/** Register Gmail push notifications (Cloud Pub/Sub) when a topic is configured. */
export async function gmailWatch(accountId: string) {
  const topic = process.env.GMAIL_PUBSUB_TOPIC;
  if (!topic) return null;
  const { api } = await authed(accountId);
  const r = await api.users.watch({ userId: "me", requestBody: { topicName: topic, labelIds: ["INBOX"] } });
  return r.data;
}

/** Fetch new inbox mail since the last sync and run it through the ingestion pipeline. */
export async function gmailSync(accountId: string, opts: { maxMessages?: number } = {}) {
  const { acct, api } = await authed(accountId);
  const since = acct.lastSyncAt ? Math.floor(acct.lastSyncAt.getTime() / 1000) - 3600 : Math.floor(Date.now() / 1000) - 7 * 86400;
  const ids: Array<{ id: string; threadId: string | null }> = [];
  let pageToken: string | undefined;
  do {
    const r = await api.users.messages.list({ userId: "me", q: `in:inbox after:${since}`, maxResults: 100, pageToken });
    for (const m of r.data.messages ?? []) ids.push({ id: m.id!, threadId: m.threadId ?? null });
    pageToken = r.data.nextPageToken ?? undefined;
  } while (pageToken && ids.length < (opts.maxMessages ?? 500));
  const counts = { NEW: 0, ALREADY_IMPORTED: 0, DUPLICATE: 0, FAILED: 0 };
  for (const m of ids.reverse()) {
    const exists = await db.emailMessage.findUnique({ where: { accountId_providerMessageId: { accountId, providerMessageId: m.id } }, select: { id: true } });
    if (exists) { counts.ALREADY_IMPORTED++; continue; }
    try {
      const full = await api.users.messages.get({ userId: "me", id: m.id, format: "raw" });
      const raw = Buffer.from(full.data.raw!, "base64url");
      const r = await ingestRawEmail(accountId, m.id, raw, m.threadId);
      counts[r.outcome]++;
    } catch (e) {
      counts.FAILED++;
      await audit({ action: "email.fetch_failed", entityType: "EmailAccount", entityId: accountId, details: { messageId: m.id, error: (e as Error).message } });
    }
  }
  return counts;
}
