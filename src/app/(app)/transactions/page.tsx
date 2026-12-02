import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { requirePagePermission, hasPerm } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { OPEN_STATUSES, openIssueCounts, txnWhere, type TxnFilters } from "@/lib/server/queries";
import { TxnBadge } from "@/components/badges";
import { fmtDate } from "@/lib/format";
import { loadTxnCards } from "@/lib/server/cards";
import { ToneFilter, TxnCard } from "@/components/txn-card";

const STATUSES = ["RFQ_RECEIVED", "QUOTATION_IN_PREPARATION", "QUOTATION_SENT", "PO_RECEIVED", "SO_IN_PREPARATION", "UNDER_VERIFICATION", "FINAL_APPROVED", "REJECTED", "CANCELLED"];

export default async function TransactionsPage({ searchParams }: { searchParams: Promise<TxnFilters & { overdue?: string; page?: string; view?: string; tone?: string }> }) {
  const user = await requirePagePermission("transactions.view");
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const where: Prisma.TransactionWhereInput = { AND: [txnWhere(sp), ...(sp.overdue ? [{ dueDate: { lt: new Date() }, status: { in: OPEN_STATUSES } }] : [])] };
  const [rows, count, users] = await Promise.all([
    db.transaction.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * 50, take: 50, include: { customer: true, assignedTo: true, documents: { select: { typeCode: true, docNumber: true } } } }),
    db.transaction.count({ where }),
    db.user.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const issues = await openIssueCounts(rows.map((r) => r.id));
  const grid = sp.view !== "table";
  const cards = grid ? await loadTxnCards(where, { take: 60, skip: (page - 1) * 60, tone: sp.tone, orderBy: { createdAt: "desc" } }) : [];
  const keep = Object.fromEntries(Object.entries(sp).filter(([k, v]) => v && k !== "view" && k !== "page" && k !== "tone"));
  const base = `/transactions${Object.keys(keep).length ? "?" + new URLSearchParams(keep as Record<string, string>).toString() : ""}`;
  const qs = (p: number) => new URLSearchParams({ ...Object.fromEntries(Object.entries(sp).filter(([, v]) => v)), page: String(p) }).toString();
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="h1">All Transactions <span className="text-sm font-normal text-slate-500">({count})</span></h1>
        {hasPerm(user, "transactions.create") && <Link href="/transactions/new" className="btn-primary">+ New transaction</Link>}
      </div>
      <form className="grid grid-cols-2 gap-3 rounded-2xl bg-stone-50 p-4 md:grid-cols-4 xl:grid-cols-8">
        <div className="col-span-2"><label className="label">Transaction / doc no.</label><input name="q" defaultValue={sp.q} className="input" placeholder="PLS-TXN-… or PO no." /></div>
        <div><label className="label">Customer</label><input name="customer" defaultValue={sp.customer} className="input" /></div>
        <div><label className="label">Product</label><input name="product" defaultValue={sp.product} className="input" /></div>
        <div><label className="label">Status</label><select name="status" defaultValue={sp.status} className="input"><option value="">All</option>{STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}</select></div>
        <div><label className="label">Assigned</label><select name="assignee" defaultValue={sp.assignee} className="input"><option value="">Anyone</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
        <div><label className="label">Approval</label><select name="approval" defaultValue={sp.approval} className="input"><option value="">Any</option><option value="pending">Pending</option><option value="final">Final approved</option><option value="rejected">Rejected</option></select></div>
        <div><label className="label">From</label><input type="date" name="from" defaultValue={sp.from} className="input" /></div>
        <div><label className="label">To</label><input type="date" name="to" defaultValue={sp.to} className="input" /></div>
        <input type="hidden" name="view" value={grid ? "grid" : "table"} />
        <div className="col-span-2 flex items-end gap-2 md:col-span-4 xl:col-span-7"><button className="btn-primary">Apply filters</button><Link href="/transactions" className="btn-secondary">Clear</Link></div>
      </form>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {grid ? <ToneFilter current={sp.tone} base={base} /> : <span />}
        <div className="flex rounded-full bg-stone-100 p-1 text-sm font-semibold">
          <Link href={`${base}${base.includes("?") ? "&" : "?"}view=grid`} className={`rounded-full px-4 py-1 ${grid ? "bg-white shadow-sm" : "text-stone-500"}`}>Grid</Link>
          <Link href={`${base}${base.includes("?") ? "&" : "?"}view=table`} className={`rounded-full px-4 py-1 ${!grid ? "bg-white shadow-sm" : "text-stone-500"}`}>Table</Link>
        </div>
      </div>
      {grid ? (
        cards.length ? <div className="columns-1 gap-5 sm:columns-2 lg:columns-3 2xl:columns-4">{cards.map((c) => <TxnCard key={c.id} t={c} />)}</div> : <p className="rounded-2xl bg-stone-50 p-8 text-center text-sm text-stone-500">No transactions match.</p>
      ) : (
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead><tr><th className="th">Transaction</th><th className="th">Customer</th><th className="th">Documents</th><th className="th">Status</th><th className="th">Open issues</th><th className="th">Assigned</th><th className="th">Due</th><th className="th">Created</th></tr></thead>
          <tbody>
            {rows.map((t) => {
              const i = issues.get(t.id)!;
              const overdue = t.dueDate && t.dueDate < new Date() && OPEN_STATUSES.includes(t.status);
              return (
                <tr key={t.id} className="hover:bg-slate-50">
                  <td className="td"><Link href={`/transactions/${t.id}`} className="font-medium text-brand-700">{t.txnNumber}</Link><div className="text-xs text-slate-500">{t.title}</div></td>
                  <td className="td">{t.customer?.name ?? "—"}</td>
                  <td className="td text-xs">{["RFQ", "QUOTATION", "PO", "SO"].map((ty) => <span key={ty} className={`mr-1 rounded px-1 ${t.documents.some((d) => d.typeCode === ty) ? "bg-brand-100 text-brand-800" : "bg-slate-100 text-slate-400"}`}>{ty === "QUOTATION" ? "Q" : ty}</span>)}</td>
                  <td className="td"><TxnBadge status={t.status} /></td>
                  <td className="td">{i.critical > 0 && <span className="font-semibold text-red-700">{i.critical} critical · </span>}{i.open}{i.stale && <div className="text-xs text-yellow-700">re-run needed</div>}</td>
                  <td className="td">{t.assignedTo?.name ?? "—"}</td>
                  <td className={`td ${overdue ? "font-semibold text-red-700" : ""}`}>{fmtDate(t.dueDate)}{overdue ? " (overdue)" : ""}</td>
                  <td className="td">{fmtDate(t.createdAt)}</td>
                </tr>
              );
            })}
            {!rows.length && <tr><td className="td text-slate-500" colSpan={8}>No transactions match.</td></tr>}
          </tbody>
        </table>
      </div>
      )}
      <div className="flex gap-2">
        {page > 1 && <Link className="btn-secondary" href={`?${qs(page - 1)}`}>← Previous</Link>}
        {page * 50 < count && <Link className="btn-secondary" href={`?${qs(page + 1)}`}>Next →</Link>}
      </div>
    </div>
  );
}
