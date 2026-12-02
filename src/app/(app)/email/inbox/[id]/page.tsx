import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePermission, hasPerm } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { ActionForm } from "@/components/action-form";
import { GenericBadge } from "@/components/badges";
import { triageEmailAction } from "@/app/actions/email";
import { fmtDateTime } from "@/lib/format";

const TYPES = [["RFQ", "RFQ"], ["QUOTATION", "Quotation"], ["PO", "Purchase Order"], ["SO", "Sales Order"], ["CO", "Confirmation Order"], ["AMENDMENT", "Amendment"]];
const CLASSES = ["RFQ", "QUOTATION", "REVISED_QUOTATION", "PURCHASE_ORDER", "REVISED_PURCHASE_ORDER", "SALES_ORDER", "ORDER_CONFIRMATION", "AMENDMENT", "OTHER_CORRESPONDENCE"];

export default async function EmailDetail({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePagePermission("email.view");
  const { id } = await params;
  const m = await db.emailMessage.findUnique({ where: { id }, include: { account: true, attachments: { include: { documentVersion: { include: { document: true } } } }, transaction: true } });
  if (!m) notFound();
  const dup = m.duplicateOfId ? await db.emailMessage.findUnique({ where: { id: m.duplicateOfId } }) : null;
  const [txns, customers] = await Promise.all([
    db.transaction.findMany({ where: { status: { notIn: ["CANCELLED", "FINAL_APPROVED"] } }, orderBy: { createdAt: "desc" }, take: 200, include: { customer: true } }),
    db.customer.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
  ]);
  const canTriage = hasPerm(user, "email.manage");
  return (
    <div className="space-y-4">
      <div className="text-xs text-slate-500"><Link href="/email/inbox" className="hover:text-brand-700">Inbox</Link> / message</div>
      <div className="card p-4">
        <h1 className="h1">{m.subject ?? "(no subject)"}</h1>
        <div className="mt-1 text-sm text-slate-600">From <b>{m.fromName}</b> &lt;{m.fromAddress}&gt; · to {m.toAddresses.join(", ")} · {fmtDateTime(m.receivedAt)} · via {m.account.emailAddress}</div>
        <div className="mt-2 flex flex-wrap gap-2 text-xs"><GenericBadge tone="blue">{m.classification.replace(/_/g, " ")}{m.classificationConfidence !== null ? ` ${Math.round(m.classificationConfidence * 100)}%` : ""}</GenericBadge><GenericBadge>{m.status.replace(/_/g, " ")}</GenericBadge>{m.transaction && <Link href={`/transactions/${m.transaction.id}`} className="text-brand-700">→ {m.transaction.txnNumber}</Link>}</div>
        {m.classificationReason && <p className="mt-1 text-xs text-slate-500">{m.classificationReason}</p>}
        {m.processingError && <p className="mt-2 rounded bg-red-50 p-2 text-sm text-red-700">{m.processingError}</p>}
        {dup && <p className="mt-2 rounded bg-slate-100 p-2 text-sm">Duplicate of an earlier message (<Link href={`/email/inbox/${dup.id}`} className="text-brand-700">{dup.subject}</Link>) – not processed again.</p>}
        <p className="mt-2 text-xs text-slate-500">Message-ID {m.rfc822MessageId} · content hash {m.contentHash.slice(0, 16)}…</p>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card p-4 lg:col-span-2">
          <h2 className="h2">Body (untrusted content – shown as plain text)</h2>
          <pre className="mt-2 max-h-[60vh] overflow-auto whitespace-pre-wrap text-sm">{m.bodyText}</pre>
          <h2 className="mt-4 h2">Attachments</h2>
          <ul className="mt-2 space-y-1 text-sm">{m.attachments.map((a) => <li key={a.id}>📎 {a.fileName} <span className="text-xs text-slate-500">({Math.round(a.fileSize / 1024)} KB, {a.mimeType})</span>{a.documentVersion && <> → <Link className="text-brand-700" href={`/documents/v/${a.documentVersion.id}`}>{a.documentVersion.document.typeCode} {a.documentVersion.revisionLabel}</Link></>}</li>)}{!m.attachments.length && <li className="text-slate-500">None</li>}</ul>
        </div>
        {canTriage && !m.duplicateOfId && (
          <div className="space-y-3">
            <ActionForm action={triageEmailAction} className="card space-y-2 p-4">
              <h3 className="h2">Attach to existing transaction</h3>
              <input type="hidden" name="messageId" value={m.id} /><input type="hidden" name="op" value="attach" />
              <select name="transactionId" className="input" defaultValue={m.transactionId ?? ""}><option value="">Select transaction…</option>{txns.map((t) => <option key={t.id} value={t.id}>{t.txnNumber} – {t.customer?.name ?? t.title}</option>)}</select>
              <select name="typeCode" className="input">{TYPES.map(([c, l]) => <option key={c} value={c}>{l}</option>)}</select>
              <select name="classification" className="input" defaultValue={m.classification}>{CLASSES.map((c) => <option key={c} value={c}>{c.replace(/_/g, " ")}</option>)}</select>
              <button className="btn-primary w-full">Attach &amp; extract</button>
              <p className="text-xs text-slate-500">Revised quotation / revised PO is added as a new revision of the existing document.</p>
            </ActionForm>
            <ActionForm action={triageEmailAction} className="card space-y-2 p-4">
              <h3 className="h2">Create new transaction</h3>
              <input type="hidden" name="messageId" value={m.id} /><input type="hidden" name="op" value="new" />
              <select name="customerId" className="input"><option value="">Customer…</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
              <select name="typeCode" className="input" defaultValue="RFQ">{TYPES.map(([c, l]) => <option key={c} value={c}>{l}</option>)}</select>
              <button className="btn-primary w-full">Create &amp; extract</button>
            </ActionForm>
            <div className="card flex gap-2 p-4">
              <ActionForm action={triageEmailAction}><input type="hidden" name="messageId" value={m.id} /><input type="hidden" name="op" value="reprocess" /><button className="btn-secondary">Re-classify</button></ActionForm>
              <ActionForm action={triageEmailAction}><input type="hidden" name="messageId" value={m.id} /><input type="hidden" name="op" value="ignore" /><button className="btn-secondary">Not relevant</button></ActionForm>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
