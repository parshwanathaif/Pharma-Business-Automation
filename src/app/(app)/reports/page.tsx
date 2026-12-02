import Link from "next/link";
import { requirePagePermission } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { openIssueCounts } from "@/lib/server/queries";
import { TxnBadge } from "@/components/badges";
import { fmtDate } from "@/lib/format";

export default async function Reports({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requirePagePermission("reports.export");
  const { q } = await searchParams;
  const txns = await db.transaction.findMany({ where: q ? { OR: [{ txnNumber: { contains: q, mode: "insensitive" } }, { title: { contains: q, mode: "insensitive" } }] } : {}, orderBy: { updatedAt: "desc" }, take: 200, include: { customer: true, _count: { select: { reconRuns: true } } } });
  const issues = await openIssueCounts(txns.map((t) => t.id));
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="h1">Reports</h1><form><input name="q" defaultValue={q} className="input" placeholder="Search transaction" /></form></div>
      <p className="text-sm text-slate-600">Commercial discrepancy report per transaction: document references, reconciliation summary, matching / mismatching / critical / missing fields, financial impact, corrective actions and three-person verification status.</p>
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead><tr><th className="th">Transaction</th><th className="th">Customer</th><th className="th">Status</th><th className="th">Open issues</th><th className="th">Updated</th><th className="th">Download</th></tr></thead>
          <tbody>
            {txns.map((t) => {
              const i = issues.get(t.id)!;
              return (
                <tr key={t.id}>
                  <td className="td"><Link href={`/transactions/${t.id}`} className="text-brand-700">{t.txnNumber}</Link><div className="text-xs text-slate-500">{t.title}</div></td>
                  <td className="td">{t.customer?.name ?? "—"}</td>
                  <td className="td"><TxnBadge status={t.status} /></td>
                  <td className="td">{i.open}{i.critical ? <span className="text-red-700"> ({i.critical} critical)</span> : ""}</td>
                  <td className="td">{fmtDate(t.updatedAt)}</td>
                  <td className="td"><div className="flex gap-2"><a className="btn-secondary" href={`/api/reports/${t.id}/pdf`}>PDF</a><a className="btn-secondary" href={`/api/reports/${t.id}/xlsx`}>Excel</a></div>{!t._count.reconRuns && <div className="text-xs text-slate-500">not reconciled yet</div>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
