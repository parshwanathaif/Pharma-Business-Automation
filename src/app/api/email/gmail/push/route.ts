import { NextResponse } from "next/server";
import { db } from "@/lib/server/db";
import { safeEqual } from "@/lib/server/crypto";
import { syncAccount } from "@/lib/server/email/sync";

export const maxDuration = 300;

/**
 * Gmail push endpoint for a Cloud Pub/Sub push subscription. Configure the
 * subscription URL as /api/email/gmail/push?token=<CRON_SECRET>. The payload
 * only says "mailbox changed"; we then run a normal authenticated sync.
 */
export async function POST(req: Request) {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  if (!process.env.CRON_SECRET || !safeEqual(token, process.env.CRON_SECRET)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { message?: { data?: string } } | null;
  let email: string | null = null;
  try { email = JSON.parse(Buffer.from(body?.message?.data ?? "", "base64").toString()).emailAddress?.toLowerCase() ?? null; } catch { /* ignore */ }
  if (!email) return NextResponse.json({ ok: true });
  const acct = await db.emailAccount.findUnique({ where: { provider_emailAddress: { provider: "GMAIL", emailAddress: email } } });
  if (acct && acct.status !== "DISCONNECTED") await syncAccount(acct.id).catch(() => undefined);
  return NextResponse.json({ ok: true });
}
