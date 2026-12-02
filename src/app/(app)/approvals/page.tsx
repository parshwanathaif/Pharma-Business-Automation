import Link from "next/link";
import { requirePagePermission } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { GenericBadge, TxnBadge } from "@/components/badges";
import { openIssueCounts } from "@/lib/server/queries";

export default async function Approvals() {
  const user = await requirePagePermission("transactions.view");
  const txns = await db.transaction.findMany({
    where: { status: { in: ["SO_IN_PREPARATION", "UNDER_VERIFICATION", "REJECTED"] } },
    orderBy: { updatedAt: "desc" },
    include: { customer: true, approvals: { where: { invalidatedAt: null } } },
  });
  const slots = await db.verifierSlot.findMany({ orderBy: { position: "asc" }, include: { user: true } });
  const issues = await openIssueCounts(txns.map((t) => t.id));
  const mine = user.verifierPosition;
  return (
    <div className="space-y-4">
      <h1 className="h1">Pending Approvals</h1>
      <div className="card flex flex-wrap gap-4 p-3 text-sm">
        {slots.map((s) => <div key={s.position}><b>Verifier {s.position} – {s.label}:</b> {s.user?.name ?? <span className="text-yellow-700">unassigned</span>}</div>)}
        {mine ? <GenericBadge tone="blue">You are Verifier {mine}</GenericBadge> : <span className="text-slate-500">You are not a designated verifier.</span>}
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead><tr><th className="th">Transaction</th><th className="th">Status</th>{[1, 2, 3].map((p) => <th key={p} className="th">Verifier {p}</th>)}<th className="th">Blocking issues</th><th className="th">Your action</th></tr></thead>
          <tbody>
            {txns.map((t) => {
              const i = issues.get(t.id)!;
              const done = (p: number) => t.approvals.find((a) => a.position === p);
              const myTurn = mine && !done(mine) && Array.from({ length: mine - 1 }, (_, k) => k + 1).every((p) => done(p)?.decision === "APPROVED");
              return (
                <tr key={t.id} className={myTurn ? "bg-brand-50" : ""}>
                  <td className="td"><Link className="font-medium text-brand-700" href={`/transactions/${t.id}`}>{t.txnNumber}</Link><div className="text-xs text-slate-500">{t.customer?.name ?? t.title}</div></td>
                  <td className="td"><TxnBadge status={t.status} /></td>
                  {[1, 2, 3].map((p) => { const a = done(p); return <td key={p} className="td">{a ? <GenericBadge tone={a.decision === "APPROVED" ? "green" : "red"}>{a.decision} · {a.verifierName}</GenericBadge> : <span className="text-xs text-slate-400">pending</span>}</td>; })}
                  <td className="td text-sm">{i.open ? <span className={i.critical ? "font-semibold text-red-700" : "text-orange-700"}>{i.open} open{i.critical ? ` (${i.critical} critical)` : ""}</span> : "none"}{i.stale && <div className="text-xs text-yellow-700">reconciliation out of date</div>}</td>
                  <td className="td">{myTurn ? <Link href={`/transactions/${t.id}`} className="btn-primary">Review now</Link> : "—"}</td>
                </tr>
              );
            })}
            {!txns.length && <tr><td className="td text-slate-500" colSpan={7}>Nothing awaiting verification.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
