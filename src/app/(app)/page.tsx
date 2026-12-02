import Link from "next/link";
import { requirePagePermission } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { dashboardStats, openIssueCounts } from "@/lib/server/queries";
import { TxnBadge } from "@/components/badges";
import { fmtDate } from "@/lib/format";

function Tile({ label, value, href, tone = "slate" }: { label: string; value: number; href: string; tone?: "slate" | "red" | "orange" | "yellow" | "green" | "blue" }) {
  const t = { slate: "border-l-slate-400", red: "border-l-red-600", orange: "border-l-orange-500", yellow: "border-l-yellow-400", green: "border-l-emerald-600", blue: "border-l-brand-600" }[tone];
  return (
    <Link href={href} className={`card border-l-4 ${t} p-4 hover:shadow-md`}>
      <div className="text-xs font-semibold tracking-wide text-slate-500 uppercase">{label}</div>
      <div className="mt-1 text-2xl font-bold text-slate-900">{value}</div>
    </Link>
  );
}

export default async function Dashboard() {
  await requirePagePermission("transactions.view");
  const s = await dashboardStats();
  const recent = await db.transaction.findMany({ orderBy: { updatedAt: "desc" }, take: 12, include: { customer: true, assignedTo: true } });
  const issues = await openIssueCounts(recent.map((r) => r.id));
  return (
    <div className="space-y-6">
      <h1 className="h1">Dashboard</h1>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Tile label="Total transactions" value={s.total} href="/transactions" tone="blue" />
        <Tile label="New RFQs" value={s.newRfqs} href="/transactions?status=RFQ_RECEIVED" tone="blue" />
        <Tile label="Quotations pending" value={s.quotationsPending} href="/transactions?status=QUOTATION_IN_PREPARATION" />
        <Tile label="POs received" value={s.posReceived} href="/transactions?status=PO_RECEIVED" />
        <Tile label="POs with discrepancies" value={s.poWithIssues} href="/reconciliation?stage=QUOTATION_VS_PO" tone="orange" />
        <Tile label="Sales Orders pending" value={s.soPending} href="/transactions?status=SO_IN_PREPARATION" />
        <Tile label="Reconciliation completed" value={s.reconCompleted} href="/reconciliation" tone="green" />
        <Tile label="Awaiting 3-person approval" value={s.awaitingApproval} href="/approvals" tone="yellow" />
        <Tile label="Critical mismatches" value={s.critical} href="/reconciliation?critical=1" tone="red" />
        <Tile label="Overdue actions" value={s.overdue} href="/transactions?overdue=1" tone="red" />
      </div>
      <div className="card overflow-x-auto">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 className="h2">Recently updated transactions</h2>
          <Link href="/transactions" className="text-sm text-brand-700">View all →</Link>
        </div>
        <table className="w-full">
          <thead><tr><th className="th">Transaction</th><th className="th">Customer</th><th className="th">Status</th><th className="th">Open issues</th><th className="th">Assigned</th><th className="th">Updated</th></tr></thead>
          <tbody>
            {recent.map((t) => {
              const i = issues.get(t.id)!;
              return (
                <tr key={t.id} className="hover:bg-slate-50">
                  <td className="td"><Link className="font-medium text-brand-700" href={`/transactions/${t.id}`}>{t.txnNumber}</Link><div className="text-xs text-slate-500">{t.title}</div></td>
                  <td className="td">{t.customer?.name ?? "—"}</td>
                  <td className="td"><TxnBadge status={t.status} /></td>
                  <td className="td">{i.critical > 0 && <span className="font-semibold text-red-700">{i.critical} critical · </span>}{i.open}{i.stale && <span className="ml-1 text-xs text-yellow-700">(re-run needed)</span>}</td>
                  <td className="td">{t.assignedTo?.name ?? "—"}</td>
                  <td className="td">{fmtDate(t.updatedAt)}</td>
                </tr>
              );
            })}
            {!recent.length && <tr><td className="td text-slate-500" colSpan={6}>No transactions yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
