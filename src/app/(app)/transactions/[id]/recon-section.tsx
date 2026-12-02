import { ActionForm } from "@/components/action-form";
import { ReconBadge, RiskBadge, RECON_ROW_BG, GenericBadge } from "@/components/badges";
import { reconcileAction, resolveDiscrepancyAction } from "@/app/actions/transactions";
import { STAGE_LABEL, fmtDateTime, fmtMoney } from "@/lib/format";
import type { loadWorkspace } from "@/lib/server/workspace";

type WS = NonNullable<Awaited<ReturnType<typeof loadWorkspace>>>;

const DISC_LABEL: Record<string, { t: string; tone: "red" | "green" | "blue" | "slate" }> = {
  OPEN: { t: "OPEN", tone: "red" },
  EXCEPTION_ACCEPTED: { t: "Exception accepted", tone: "blue" },
  CONFIRMED_EQUIVALENT: { t: "Confirmed equivalent", tone: "green" },
  RESOLVED_BY_REVISION: { t: "Resolved by revision", tone: "green" },
};

export function ReconSection({ ws, canRun, canResolve }: { ws: WS; canRun: boolean; canResolve: boolean }) {
  const { runs, matrix, txn } = ws;
  const stale = runs.filter((r) => r.staleReason);
  const issues = runs.flatMap((r) => r.results.filter((x) => x.discrepancy).map((x) => ({ ...x, stage: r.stage })));
  const open = issues.filter((i) => i.discrepancy!.status === "OPEN");
  const impact = new Map<string, number>();
  for (const i of issues) if (i.financialImpact !== null && i.parameter !== "totalAmount" && i.parameter !== "lineAmount") impact.set(i.impactCurrency ?? "?", (impact.get(i.impactCurrency ?? "?") ?? 0) + Number(i.financialImpact));
  return (
    <section className="space-y-3">
      <div className="card flex flex-wrap items-center justify-between gap-3 p-3">
        <div>
          <h2 className="h2">Reconciliation</h2>
          <p className="text-xs text-slate-500">Exact commercial matching unless an approved tolerance exists. AI never approves a mismatch.</p>
        </div>
        <div className="flex items-center gap-3 text-sm">
          {runs.map((r) => {
            const s = r.summary as { overall: string; openIssues: number };
            return <div key={r.id} className="text-center"><div className="text-xs text-slate-500">{STAGE_LABEL[r.stage]}</div><GenericBadge tone={s.overall === "CRITICAL" ? "red" : s.overall === "ISSUES" ? "orange" : "green"}>{s.overall}</GenericBadge></div>;
          })}
          {canRun && txn.status !== "CANCELLED" && <ActionForm action={reconcileAction}><input type="hidden" name="transactionId" value={txn.id} /><button className="btn-primary">{runs.length ? "Re-run reconciliation" : "Run reconciliation"}</button></ActionForm>}
        </div>
      </div>
      {stale.length > 0 && <div className="rounded-md border border-yellow-300 bg-yellow-50 p-3 text-sm text-yellow-900">⚠ Reconciliation is out of date: {[...new Set(stale.map((s) => s.staleReason))].join("; ")}. Re-run before verification.</div>}
      {!runs.length && <div className="card p-4 text-sm text-slate-500">No reconciliation yet. Upload documents and run reconciliation.</div>}

      {matrix.length > 0 && (
        <div className="card overflow-x-auto">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2">
            <h3 className="h2">Comparison matrix – complete transaction</h3>
            <div className="flex flex-wrap gap-1 text-xs"><ReconBadge status="MATCH" /><ReconBadge status="CRITICAL_MISMATCH" /><ReconBadge status="MISMATCH" /><ReconBadge status="NEEDS_HUMAN_REVIEW" /><ReconBadge status="ADDITIONAL_CONDITION" /></div>
          </div>
          <table className="w-full text-sm">
            <thead><tr><th className="th">Parameter</th><th className="th">RFQ</th><th className="th">Quotation</th><th className="th">Purchase Order</th><th className="th">Sales Order</th><th className="th">Status</th></tr></thead>
            <tbody>
              {matrix.filter((m) => m.status !== "NOT_APPLICABLE" || Object.values(m.values).some(Boolean)).map((m) => (
                <tr key={m.key} className={RECON_ROW_BG[m.status]}>
                  <td className="td font-medium">{m.parameterLabel}{m.product && <div className="text-xs font-normal text-slate-500">{m.product}</div>}</td>
                  {(["RFQ", "QUOTATION", "PO", "SO"] as const).map((k) => <td key={k} className="td">{m.values[k] ?? <span className="text-slate-400">—</span>}</td>)}
                  <td className="td"><ReconBadge status={m.status} />{m.differences.map((d, i) => <div key={i} className="mt-1 text-xs text-slate-700">{STAGE_LABEL[d.stage]}: {d.difference}</div>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {issues.length > 0 && (
        <div className="card overflow-x-auto">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2">
            <h3 className="h2">Discrepancy report <span className="text-sm font-normal text-slate-500">({open.length} open of {issues.length})</span></h3>
            <div className="text-sm">Net financial impact: {impact.size ? [...impact.entries()].map(([c, v]) => <span key={c} className={`ml-2 font-semibold ${v < 0 ? "text-red-700" : "text-slate-800"}`}>{fmtMoney(v, c)}</span>) : "—"}</div>
          </div>
          <table className="w-full text-sm">
            <thead><tr><th className="th">Stage / parameter</th><th className="th">Basis value</th><th className="th">Compared value</th><th className="th">Difference</th><th className="th">Impact</th><th className="th">Risk</th><th className="th">Source</th><th className="th">Suggested action</th><th className="th">Resolution</th></tr></thead>
            <tbody>
              {issues.map((i) => {
                const d = i.discrepancy!;
                return (
                  <tr key={i.id} className={RECON_ROW_BG[i.status]}>
                    <td className="td"><div className="text-xs text-slate-500">{STAGE_LABEL[i.stage]}</div><div className="font-medium">{i.parameterLabel}{i.lineNo ? ` · line ${i.lineNo}` : ""}</div><ReconBadge status={i.status} />{i.method !== "RULE" && <div className="mt-1 text-xs text-slate-500">{i.method}</div>}</td>
                    <td className="td">{i.leftValue ?? <span className="text-slate-400">not specified</span>}</td>
                    <td className="td">{i.rightValue ?? <span className="text-slate-400">not specified</span>}</td>
                    <td className="td">{i.difference}{i.explanation && <div className="mt-1 text-xs text-slate-500">{i.explanation}</div>}</td>
                    <td className="td whitespace-nowrap">{i.financialImpact !== null ? fmtMoney(Number(i.financialImpact), i.impactCurrency) : "—"}</td>
                    <td className="td"><RiskBadge risk={i.risk} /></td>
                    <td className="td text-xs">{i.leftSource}<br />{i.rightSource}</td>
                    <td className="td text-xs">{i.suggestedAction}</td>
                    <td className="td min-w-56">
                      <GenericBadge tone={DISC_LABEL[d.status].tone}>{DISC_LABEL[d.status].t}</GenericBadge>
                      {d.resolvedBy && <div className="mt-1 text-xs text-slate-600">{d.resolvedBy.name}, {fmtDateTime(d.resolvedAt)}</div>}
                      {d.resolutionNote && <div className="mt-1 text-xs italic text-slate-600">“{d.resolutionNote}”</div>}
                      {canResolve && (
                        <details className="mt-1"><summary className="cursor-pointer text-xs text-brand-700">{d.status === "OPEN" ? "Resolve…" : "Change…"}</summary>
                          <ActionForm action={resolveDiscrepancyAction} className="mt-1 space-y-1">
                            <input type="hidden" name="discrepancyId" value={d.id} /><input type="hidden" name="transactionId" value={txn.id} />
                            <select name="status" className="input !py-0.5 text-xs">
                              {["SEMANTICALLY_EQUIVALENT", "NEEDS_HUMAN_REVIEW", "ADDITIONAL_CONDITION"].includes(i.status) && <option value="CONFIRMED_EQUIVALENT">Confirm equivalent / acceptable</option>}
                              <option value="EXCEPTION_ACCEPTED">Accept as documented exception</option>
                              {d.status !== "OPEN" && <option value="OPEN">Re-open</option>}
                            </select>
                            <textarea name="note" className="input text-xs" rows={2} placeholder="Justification (required) – e.g. customer email of 12 Oct accepting 60 days" required />
                            <button className="btn-secondary w-full !py-0.5 text-xs">Record</button>
                          </ActionForm>
                          <p className="mt-1 text-[11px] text-slate-500">To fix a mismatch, upload a corrected revision instead.</p>
                        </details>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {runs.map((r) => {
        const n = r.results.filter((x) => x.status === "MATCH").length;
        return <p key={r.id} className="text-xs text-slate-500">{STAGE_LABEL[r.stage]}: run {fmtDateTime(r.createdAt)} · engine v{r.engineVersion} · {n} matching field(s) of {r.results.length}</p>;
      })}
    </section>
  );
}
