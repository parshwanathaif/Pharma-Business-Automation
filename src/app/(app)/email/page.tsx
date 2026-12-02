import Link from "next/link";
import { requirePagePermission, hasPerm } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { ActionForm } from "@/components/action-form";
import { GenericBadge } from "@/components/badges";
import { disconnectAccountAction, syncAccountAction } from "@/app/actions/email";
import { providerConfigured, REDIRECT } from "@/lib/server/email/oauth";
import { fmtDateTime } from "@/lib/format";

const TONE: Record<string, "green" | "red" | "yellow" | "slate"> = { CONNECTED: "green", ERROR: "red", PENDING_AUTHORISATION: "yellow", NOT_CONFIGURED: "yellow", DISCONNECTED: "slate" };

export default async function EmailIntegration({ searchParams }: { searchParams: Promise<{ connected?: string; error?: string }> }) {
  const user = await requirePagePermission("email.view");
  const sp = await searchParams;
  const accounts = await db.emailAccount.findMany({ orderBy: { createdAt: "asc" }, include: { _count: { select: { messages: true } } } });
  const canManage = hasPerm(user, "email.manage");
  const providers = [
    { key: "gmail", p: "GMAIL" as const, name: "Gmail (Google Workspace / Gmail)", how: "Official Gmail API with OAuth 2.0, read-only scope. Push notifications through Cloud Pub/Sub when GMAIL_PUBSUB_TOPIC is set; periodic sync otherwise.", env: "GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET" },
    { key: "yahoo", p: "YAHOO" as const, name: "Yahoo Mail", how: "Yahoo OAuth 2.0 + IMAP (XOAUTH2) – no passwords are stored. Requires a Yahoo developer app approved for the mail-r scope. Periodic sync.", env: "YAHOO_CLIENT_ID, YAHOO_CLIENT_SECRET" },
  ];
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between"><h1 className="h1">Email Integration</h1><Link href="/email/inbox" className="btn-primary">Open inbox dashboard →</Link></div>
      {sp.connected && <div className="rounded bg-emerald-50 p-3 text-sm text-emerald-800">Account connected: {sp.connected}</div>}
      {sp.error && <div className="rounded bg-red-50 p-3 text-sm text-red-700">Connection failed: {sp.error}</div>}
      <div className="grid gap-4 md:grid-cols-2">
        {providers.map((pr) => {
          const ok = providerConfigured(pr.p);
          return (
            <section key={pr.key} className="card p-4">
              <div className="flex items-center justify-between"><h2 className="h2">{pr.name}</h2><GenericBadge tone={ok ? "green" : "yellow"}>{ok ? "OAuth client configured" : "Not configured"}</GenericBadge></div>
              <p className="mt-1 text-sm text-slate-600">{pr.how}</p>
              {ok ? (canManage && <a href={`/api/email/oauth/${pr.key}/start`} className="btn-primary mt-3">Connect {pr.p === "GMAIL" ? "Gmail" : "Yahoo"} account</a>) : (
                <div className="mt-3 rounded bg-yellow-50 p-3 text-xs text-yellow-900">
                  Integration is built but <b>not operational</b>: set <code>{pr.env}</code> on the server. Authorised redirect URI: <code>{REDIRECT[pr.p]()}</code>. See docs/DEPLOYMENT.md.
                </div>
              )}
            </section>
          );
        })}
      </div>
      <section className="card overflow-x-auto">
        <h2 className="border-b border-slate-200 px-4 py-3 h2">Connected accounts</h2>
        <table className="w-full">
          <thead><tr><th className="th">Account</th><th className="th">Provider</th><th className="th">Status</th><th className="th">Last sync</th><th className="th">Messages</th><th className="th">Last error</th><th className="th"></th></tr></thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.id}>
                <td className="td font-medium">{a.emailAddress}</td><td className="td">{a.provider}</td><td className="td"><GenericBadge tone={TONE[a.status]}>{a.status.replace(/_/g, " ")}</GenericBadge></td>
                <td className="td text-xs">{fmtDateTime(a.lastSyncAt)}</td><td className="td">{a._count.messages}</td><td className="td text-xs text-red-700">{a.lastError}</td>
                <td className="td">{canManage && a.status !== "DISCONNECTED" && <div className="flex gap-2"><ActionForm action={syncAccountAction}><input type="hidden" name="accountId" value={a.id} /><button className="btn-secondary">Sync now</button></ActionForm><ActionForm action={disconnectAccountAction} confirm="Disconnect and delete stored tokens?"><input type="hidden" name="accountId" value={a.id} /><button className="btn-danger">Disconnect</button></ActionForm></div>}</td>
              </tr>
            ))}
            {!accounts.length && <tr><td className="td text-slate-500" colSpan={7}>No email accounts connected.</td></tr>}
          </tbody>
        </table>
      </section>
      <p className="text-xs text-slate-500">Automatic sync: schedule <code>GET /api/cron/email-sync</code> with header <code>Authorization: Bearer $CRON_SECRET</code> (e.g. every 5 minutes via Vercel Cron), or run <code>npm run worker:email</code>. The application never sends emails or quotations automatically.</p>
    </div>
  );
}
