import { requirePagePermission, hasPerm } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { ActionForm } from "@/components/action-form";
import { GenericBadge } from "@/components/badges";
import { saveDocTypeAction, savePrefsAction, saveToleranceAction } from "@/app/actions/admin";
import { NOTIFICATION_TYPES } from "@/lib/server/notify";
import { FIELD_DEFS } from "@/lib/domain/fields";
import { aiConfigured } from "@/lib/server/ai";
import { providerConfigured } from "@/lib/server/email/oauth";
import { fmtDateTime } from "@/lib/format";

function Status({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return <div className="flex items-start justify-between gap-3 border-b border-slate-100 py-2 text-sm"><div><b>{label}</b><div className="text-xs text-slate-500">{detail}</div></div><GenericBadge tone={ok ? "green" : "yellow"}>{ok ? "configured" : "not configured"}</GenericBadge></div>;
}

export default async function Settings() {
  const user = await requirePagePermission("transactions.view");
  const [types, tolerances, prefs, customers] = await Promise.all([
    db.documentType.findMany({ orderBy: [{ stage: "asc" }, { code: "asc" }] }),
    db.toleranceRule.findMany({ orderBy: { approvedAt: "desc" }, include: { approvedBy: { select: { name: true } } } }),
    db.notificationPreference.findMany({ where: { userId: user.id } }),
    db.customer.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const tolFields = FIELD_DEFS.filter((f) => ["quantity", "rate", "money"].includes(f.kind));
  const isAdmin = hasPerm(user, "masters.manage") || hasPerm(user, "settings.manage");
  return (
    <div className="space-y-5">
      <h1 className="h1">Settings</h1>

      <section className="card p-4">
        <h2 className="h2">My notification preferences</h2>
        <ActionForm action={savePrefsAction} className="mt-2 grid gap-1 md:grid-cols-2">
          {Object.entries(NOTIFICATION_TYPES).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" name={`n_${k}`} value="1" defaultChecked={prefs.find((p) => p.type === k)?.inApp ?? true} /> {label}</label>
          ))}
          <div className="md:col-span-2"><button className="btn-primary mt-2">Save preferences</button></div>
        </ActionForm>
      </section>

      {isAdmin && (
        <section className="card p-4">
          <h2 className="h2">System configuration status</h2>
          <p className="text-xs text-slate-500">Values come from server environment variables (see docs/DEPLOYMENT.md). Nothing here is simulated: unconfigured integrations are shown as such.</p>
          <Status ok={aiConfigured()} label="AI document reading (Claude API)" detail={`ANTHROPIC_API_KEY · model ${process.env.AI_MODEL || "claude-opus-5-5"}`} />
          <Status ok={providerConfigured("GMAIL")} label="Gmail OAuth client" detail="GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET" />
          <Status ok={!!process.env.GMAIL_PUBSUB_TOPIC} label="Gmail push notifications" detail="GMAIL_PUBSUB_TOPIC (optional; polling is used otherwise)" />
          <Status ok={providerConfigured("YAHOO")} label="Yahoo Mail OAuth client" detail="YAHOO_CLIENT_ID / YAHOO_CLIENT_SECRET (mail-r scope approval required)" />
          <Status ok={!!process.env.CLAMAV_HOST} label="Malware scanning (ClamAV)" detail="CLAMAV_HOST / CLAMAV_PORT" />
          <Status ok={!!process.env.CRON_SECRET} label="Scheduled email sync endpoint" detail="CRON_SECRET – protects /api/cron/email-sync" />
          <Status ok={!!process.env.APP_ENCRYPTION_KEY} label="Token encryption key" detail="APP_ENCRYPTION_KEY (AES-256-GCM)" />
        </section>
      )}

      <section className="card p-4">
        <h2 className="h2">Reconciliation tolerances</h2>
        <p className="text-xs text-slate-500">Default is exact commercial matching. A tolerance applies only after an authorised administrator creates it with a business reason; it is recorded and shown on every result it affects.</p>
        <table className="mt-2 w-full text-sm">
          <thead><tr><th className="th">Parameter</th><th className="th">Tolerance</th><th className="th">Scope</th><th className="th">Reason</th><th className="th">Approved</th><th className="th"></th></tr></thead>
          <tbody>
            {tolerances.map((t) => (
              <tr key={t.id} className={t.isActive ? "" : "opacity-50"}>
                <td className="td">{FIELD_DEFS.find((f) => f.key === t.parameter)?.label}</td><td className="td">{t.kind === "PERCENT" ? `±${Number(t.value)}%` : `±${Number(t.value)}`}</td>
                <td className="td">{t.customerId ? customers.find((c) => c.id === t.customerId)?.name ?? "customer" : "all customers"}</td><td className="td">{t.reason}</td>
                <td className="td text-xs">{t.approvedBy.name} · {fmtDateTime(t.approvedAt)}</td>
                <td className="td">{t.isActive ? (hasPerm(user, "tolerances.manage") && <ActionForm action={saveToleranceAction}><input type="hidden" name="id" value={t.id} /><button className="btn-secondary !py-0.5 text-xs">Deactivate</button></ActionForm>) : <GenericBadge>inactive</GenericBadge>}</td>
              </tr>
            ))}
            {!tolerances.length && <tr><td className="td text-slate-500" colSpan={6}>No tolerances – all comparisons are exact.</td></tr>}
          </tbody>
        </table>
        {hasPerm(user, "tolerances.manage") && (
          <ActionForm action={saveToleranceAction} className="mt-3 grid gap-2 md:grid-cols-6" resetOnSuccess>
            <select name="parameter" className="input">{tolFields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</select>
            <select name="kind" className="input"><option value="PERCENT">Percent</option><option value="ABSOLUTE">Absolute (basis unit)</option></select>
            <input name="value" className="input" placeholder="e.g. 2" />
            <select name="customerId" className="input"><option value="">All customers</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <input name="reason" className="input" placeholder="Business reason (required)" />
            <button className="btn-primary">Approve tolerance</button>
          </ActionForm>
        )}
      </section>

      <section className="card p-4">
        <h2 className="h2">Document types</h2>
        <table className="mt-2 w-full text-sm">
          <thead><tr><th className="th">Code</th><th className="th">Label</th><th className="th">Stage</th><th className="th">Reconciled against</th><th className="th">Status</th></tr></thead>
          <tbody>{types.map((t) => <tr key={t.code}><td className="td font-mono">{t.code}</td><td className="td">{t.label}</td><td className="td">{t.stage}</td><td className="td">{t.basisTypeCode ?? "—"}</td><td className="td">{t.isPrimary ? <GenericBadge tone="blue">primary</GenericBadge> : t.isActive ? <GenericBadge tone="green">active</GenericBadge> : <GenericBadge>inactive</GenericBadge>}</td></tr>)}</tbody>
        </table>
        {hasPerm(user, "masters.manage") && (
          <ActionForm action={saveDocTypeAction} className="mt-3 grid gap-2 md:grid-cols-6">
            <input name="code" className="input" placeholder="CODE e.g. PROFORMA" />
            <input name="label" className="input" placeholder="Label" />
            <input name="stage" className="input" placeholder="Stage 1-4" />
            <select name="basisTypeCode" className="input"><option value="">No basis</option>{types.map((t) => <option key={t.code} value={t.code}>{t.code}</option>)}</select>
            <select name="isActive" className="input"><option value="1">Active</option><option value="0">Inactive</option></select>
            <button className="btn-primary">Add / update type</button>
          </ActionForm>
        )}
      </section>
    </div>
  );
}
