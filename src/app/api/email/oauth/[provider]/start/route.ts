import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, AuthError } from "@/lib/server/auth";
import { randomToken } from "@/lib/server/crypto";
import { providerConfigured } from "@/lib/server/email/oauth";
import { appBaseUrl, secureCookies } from "@/lib/server/site";
import { gmailAuthUrl } from "@/lib/server/email/gmail";
import { yahooAuthUrl } from "@/lib/server/email/yahoo";

export async function GET(_: Request, { params }: { params: Promise<{ provider: string }> }) {
  try {
    await assertPermission("email.manage");
    const { provider } = await params;
    const p = provider === "gmail" ? "GMAIL" : provider === "yahoo" ? "YAHOO" : null;
    if (!p) return NextResponse.json({ error: "Unknown provider" }, { status: 404 });
    if (!providerConfigured(p)) return NextResponse.redirect(new URL(`/email?error=${encodeURIComponent(p + " OAuth client not configured")}`, appBaseUrl()));
    const state = randomToken(24);
    (await cookies()).set(`oauth_state_${provider}`, state, { httpOnly: true, secure: secureCookies(), sameSite: "lax", maxAge: 600, path: "/api/email/oauth" });
    return NextResponse.redirect(p === "GMAIL" ? gmailAuthUrl(state) : yahooAuthUrl(state));
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
