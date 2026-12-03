import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, AuthError } from "@/lib/server/auth";
import { safeEqual } from "@/lib/server/crypto";
import { gmailCompleteOAuth } from "@/lib/server/email/gmail";
import { yahooCompleteOAuth } from "@/lib/server/email/yahoo";
import { audit } from "@/lib/server/audit";

export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const base = process.env.APP_BASE_URL || process.env.RENDER_EXTERNAL_URL || new URL(req.url).origin;
  const back = (q: string) => NextResponse.redirect(new URL(`/email?${q}`, base));
  try {
    const u = await assertPermission("email.manage");
    const { provider } = await params;
    const url = new URL(req.url);
    const jar = await cookies();
    const expected = jar.get(`oauth_state_${provider}`)?.value;
    jar.delete(`oauth_state_${provider}`);
    const state = url.searchParams.get("state") ?? "";
    if (!expected || !safeEqual(expected, state)) return back("error=" + encodeURIComponent("Invalid OAuth state (possible CSRF). Try again."));
    if (url.searchParams.get("error")) return back("error=" + encodeURIComponent(url.searchParams.get("error_description") ?? url.searchParams.get("error")!));
    const code = url.searchParams.get("code");
    if (!code) return back("error=missing_code");
    const acct = provider === "gmail" ? await gmailCompleteOAuth(code, u.id) : provider === "yahoo" ? await yahooCompleteOAuth(code, u.id) : null;
    if (!acct) return back("error=unknown_provider");
    return back("connected=" + encodeURIComponent(acct.emailAddress));
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status });
    await audit({ action: "email.oauth_failed", entityType: "EmailAccount", details: { error: (e as Error).message } });
    return back("error=" + encodeURIComponent((e as Error).message.slice(0, 200)));
  }
}
