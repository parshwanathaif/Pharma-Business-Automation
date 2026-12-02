import { NextResponse } from "next/server";
import { safeEqual } from "@/lib/server/crypto";
import { syncAll } from "@/lib/server/email/sync";

export const maxDuration = 300;

/** Scheduled sync (e.g. Vercel Cron every 5 min). Protected by CRON_SECRET. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ ok: true, results: await syncAll() });
}
