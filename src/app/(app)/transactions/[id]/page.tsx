import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePermission, hasPerm } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { loadWorkspace } from "@/lib/server/workspace";
import { TxnBadge } from "@/components/badges";
import { ActionForm } from "@/components/action-form";
import { setTransactionStatusAction, updateTransactionAction } from "@/app/actions/transactions";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { DocumentPanels } from "./documents-panel";
import { ReconSection } from "./recon-section";
import { VerificationPanel } from "./verification-panel";

export default async function TransactionWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePagePermission("transactions.view");
  const { id } = await params;
  const ws = await loadWorkspace(id);
  if (!ws) notFound();
  const { txn, history } = ws;
  const canEdit = hasPerm(user, "transactions.edit");
  const [customers, users] = canEdit
    ? await Promise.all([db.customer.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }), db.user.findMany({ where: { isActive: true }, orderBy: { name: "asc" } })])
    : [[], []];

  return (
    <div className="space-y-5">
      <div className="card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-xs text-slate-500"><Link href="/transactions" className="hover:text-brand-700">All transactions</Link> / {txn.txnNumber}</div>
            <h1 className="h1">{txn.txnNumber} <span className="font-normal text-slate-600">– {txn.title}</span></h1>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-sm text-slate-600">
              <TxnBadge status={txn.status} />
              <span>Customer: <b>{txn.customer?.name ?? "not set"}</b></span>
              <span>Assigned: {txn.assignedTo?.name ?? "—"}</span>
              <span>Due: {fmtDate(txn.dueDate)}</span>
              {txn.finalApprovedAt && <span className="font-semibold text-emerald-700">Final approved {fmtDateTime(txn.finalApprovedAt)}</span>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {hasPerm(user, "reports.export") && <><a className="btn-secondary" href={`/api/reports/${txn.id}/pdf`}>⎙ PDF report</a><a className="btn-secondary" href={`/api/reports/${txn.id}/xlsx`}>⊞ Excel</a></>}
            {canEdit && txn.status === "QUOTATION_IN_PREPARATION" && (
              <ActionForm action={setTransactionStatusAction} confirm="Confirm you have approved the quotation and sent it to the customer yourself. The system does not send email.">
                <input type="hidden" name="id" value={txn.id} /><input type="hidden" name="op" value="quotation_sent" />
                <button className="btn-primary">Approve &amp; mark quotation sent</button>
              </ActionForm>
            )}
          </div>
        </div>
        {canEdit && (
          <details className="mt-3">
            <summary className="cursor-pointer text-sm text-brand-700">Edit transaction details</summary>
            <ActionForm action={updateTransactionAction} className="mt-2 grid gap-3 md:grid-cols-5">
              <input type="hidden" name="id" value={txn.id} />
              <div className="md:col-span-2"><label className="label">Title</label><input name="title" defaultValue={txn.title} className="input" /></div>
              <div><label className="label">Customer</label><select name="customerId" defaultValue={txn.customerId ?? ""} className="input"><option value="">—</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
              <div><label className="label">Assigned</label><select name="assignedToId" defaultValue={txn.assignedToId ?? ""} className="input"><option value="">—</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
              <div><label className="label">Due date</label><input type="date" name="dueDate" defaultValue={txn.dueDate?.toISOString().slice(0, 10)} className="input" /></div>
              <div className="md:col-span-5"><label className="label">Notes</label><textarea name="notes" defaultValue={txn.notes ?? ""} className="input" rows={2} /></div>
              <div><button className="btn-primary">Save</button></div>
            </ActionForm>
            <div className="mt-3 flex gap-2">
              {txn.status !== "CANCELLED" ? (
                <ActionForm action={setTransactionStatusAction} className="flex gap-2" confirm="Cancel this transaction?">
                  <input type="hidden" name="id" value={txn.id} /><input type="hidden" name="op" value="cancel" />
                  <input name="note" className="input" placeholder="Reason for cancellation" /><button className="btn-danger">Cancel transaction</button>
                </ActionForm>
              ) : (
                <ActionForm action={setTransactionStatusAction}><input type="hidden" name="id" value={txn.id} /><input type="hidden" name="op" value="reopen" /><button className="btn-secondary">Re-open</button></ActionForm>
              )}
            </div>
          </details>
        )}
      </div>

      <DocumentPanels ws={ws} canUpload={hasPerm(user, "documents.upload")} canBasis={hasPerm(user, "documents.basis")} />
      <ReconSection ws={ws} canRun={hasPerm(user, "recon.run")} canResolve={hasPerm(user, "discrepancies.resolve")} />
      <VerificationPanel ws={ws} user={user} />

      <section className="card p-4">
        <h2 className="h2">Chronological transaction history</h2>
        <p className="text-xs text-slate-500">Key events below; individual field entries / corrections ({history.filter((h) => h.action.startsWith("field.")).length}) are listed separately. Full detail in Audit Logs.</p>
        <ol className="mt-3 space-y-2 border-l-2 border-slate-200 pl-4">
          {history.filter((h) => !h.action.startsWith("field.")).map((h) => (
            <li key={h.id} className="text-sm">
              <span className="text-xs text-slate-500">{fmtDateTime(h.createdAt)}</span> · <b>{h.actor?.name ?? "System"}</b> · <span className="font-mono text-xs">{h.action}</span>
              <HistoryDetail details={h.details} />
            </li>
          ))}
        </ol>
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-brand-700">Field entries and corrections</summary>
          <ol className="mt-2 space-y-1 border-l-2 border-slate-200 pl-4">
            {history.filter((h) => h.action.startsWith("field.")).map((h) => (
              <li key={h.id} className="text-xs"><span className="text-slate-500">{fmtDateTime(h.createdAt)}</span> · {h.actor?.name ?? "System"} · {h.action} <HistoryDetail details={h.details} /></li>
            ))}
          </ol>
        </details>
      </section>
    </div>
  );
}

function HistoryDetail({ details }: { details: unknown }) {
  if (!details || typeof details !== "object") return null;
  const d = details as Record<string, unknown>;
  const bits: string[] = [];
  for (const k of ["revision", "type", "file", "reason", "stage", "field", "lineNo", "note", "position", "comments", "parameter", "basisLabel", "method"]) {
    if (d[k] !== undefined && d[k] !== null && d[k] !== "") bits.push(`${k}: ${typeof d[k] === "object" ? JSON.stringify(d[k]) : String(d[k])}`);
  }
  if (d.from !== undefined || d.to !== undefined) bits.push(`from ${JSON.stringify((d.from as { text?: string })?.text ?? d.from)} to ${JSON.stringify((d.to as { text?: string })?.text ?? d.to)}`);
  if (d.summary && typeof d.summary === "object") bits.push(`result: ${(d.summary as { overall: string }).overall}`);
  return bits.length ? <div className="text-xs text-slate-600">{bits.join(" · ")}</div> : null;
}
