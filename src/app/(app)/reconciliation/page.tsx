import Link from "next/link";
import { requirePagePermission } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { GenericBadge, ReconBadge, RiskBadge } from "@/components/badges";
import { STAGE_LABEL, fmtDateTime, fmtMoney } from "@/lib/format";
import type { ReconStage } from "@prisma/client";

export default async function ReconCentre({ searchParams }: { searchParams: Promise<{ stage?: string; critical?: string; open?: string }> }) {
  await requirePagePermission("transactions.view");
  const sp = await searchParams;
  const runs = await db.reconciliationRun.findMany({
    where: { isCurrent: true, ...(sp.stage ? { stage: sp.stage as ReconStage } : {}) },
    orderBy: { createdAt: "desc" },
    take: 200,
    include: { transaction: { include: { customer: true } }, results: { where: { discrepancy: { status: "OPEN" } }, include: { discrepancy: true } } },
  });
  const rows = runs.filter((r) => (!sp.critical || r.results.some((x) => x.status === "CRITICAL_MISMATCH" || x.risk === "CRITICAL")) && (!sp.open || r.results.length > 0));
  const critical = await db.reconciliationResult.findMany({
    where: { run: { isCurrent: true }, discrepancy: { status: "OPEN" }, OR: [{ status: "CRITICAL_MISMATCH" }, { risk: "CRITICAL" }] },
    include: { run: { include: { transaction: true } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return (
    <div className="space-y-4">
      <h1 className="h1">Reconciliation Centre</h1>
      <form className="card flex flex-wrap items-end gap-3 p-3">
        <div><label className="label">Stage</label><select name="stage" defaultValue={sp.stage} className="input"><option value="">All stages</option>{["RFQ_VS_QUOTATION", "QUOTATION_VS_PO", "PO_VS_SO"].map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}</select></div>
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="open" value="1" defaultChecked={!!sp.open} /> with open issues</label>
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="critical" value="1" defaultChecked={!!sp.critical} /> critical only</label>
        <button className="btn-primary">Filter</button>
      </form>
      {critical.length > 0 && (
        <div className="card overflow-x-auto border-red-300">
          <h2 className="border-b border-red-200 bg-red-50 px-3 py-2 h2 text-red-800">Open critical issues ({critical.length})</h2>
          <table className="w-full"><tbody>
            {critical.map((c) => (
              <tr key={c.id}><td className="td"><Link className="text-brand-700" href={`/transactions/${c.run.transactionId}`}>{c.run.transaction.txnNumber}</Link></td><td className="td">{STAGE_LABEL[c.run.stage]}</td><td className="td font-medium">{c.parameterLabel}{c.lineNo ? ` (line ${c.lineNo})` : ""}</td><td className="td">{c.difference}</td><td className="td"><ReconBadge status={c.status} /></td></tr>
            ))}
          </tbody></table>
        </div>
      )}
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead><tr><th className="th">Transaction</th><th className="th">Stage</th><th className="th">Result</th><th className="th">Open issues</th><th className="th">Highest risk</th><th className="th">Impact</th><th className="th">Run</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const s = r.summary as { overall: string; netFinancialImpact: Record<string, number> };
              const risks = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];
              const top = risks.find((k) => r.results.some((x) => x.risk === k));
              return (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="td"><Link className="font-medium text-brand-700" href={`/transactions/${r.transactionId}`}>{r.transaction.txnNumber}</Link><div className="text-xs text-slate-500">{r.transaction.customer?.name ?? r.transaction.title}</div></td>
                  <td className="td">{STAGE_LABEL[r.stage]}</td>
                  <td className="td"><GenericBadge tone={s.overall === "CRITICAL" ? "red" : s.overall === "ISSUES" ? "orange" : "green"}>{s.overall}</GenericBadge>{r.staleReason && <div className="text-xs text-yellow-700">out of date</div>}</td>
                  <td className="td">{r.results.length}</td>
                  <td className="td">{top ? <RiskBadge risk={top} /> : "—"}</td>
                  <td className="td text-sm">{Object.entries(s.netFinancialImpact ?? {}).map(([c, v]) => <div key={c}>{fmtMoney(v, c)}</div>)}</td>
                  <td className="td text-xs">{fmtDateTime(r.createdAt)}</td>
                </tr>
              );
            })}
            {!rows.length && <tr><td className="td text-slate-500" colSpan={7}>No reconciliation runs.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
