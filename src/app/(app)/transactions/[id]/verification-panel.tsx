import { ActionForm } from "@/components/action-form";
import { GenericBadge } from "@/components/badges";
import { decisionAction } from "@/app/actions/transactions";
import { fmtDateTime } from "@/lib/format";
import type { loadWorkspace } from "@/lib/server/workspace";
import type { CurrentUser } from "@/lib/server/auth";

type WS = NonNullable<Awaited<ReturnType<typeof loadWorkspace>>>;

export function VerificationPanel({ ws, user }: { ws: WS; user: CurrentUser }) {
  const { verification, snapshot, snapshotHash, txn, allApprovals } = ws;
  const mySlot = verification.slots.find((s) => s.userId === user.id);
  const blockers: string[] = [];
  if (!snapshot.documents.PO) blockers.push("Purchase Order missing");
  if (!snapshot.documents.SO) blockers.push("Sales Order missing");
  if (!snapshot.reconRuns.QUOTATION_VS_PO || !snapshot.reconRuns.PO_VS_SO) blockers.push("reconciliation not run for all stages");
  if (snapshot.staleRuns.length) blockers.push("reconciliation out of date");
  if (snapshot.openDiscrepancies) blockers.push(`${snapshot.openDiscrepancies} open discrepancy(ies)`);
  return (
    <section className="card p-4">
      <div className="flex items-center justify-between">
        <h2 className="h2">Three-person verification</h2>
        {verification.isFinal ? <GenericBadge tone="green">FINAL APPROVED</GenericBadge> : <GenericBadge tone="yellow">{verification.approvedCount} of 3 approved</GenericBadge>}
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-3">
        {verification.slots.map((s) => (
          <div key={s.position} className={`rounded-md border p-3 ${s.record?.decision === "APPROVED" ? "border-emerald-300 bg-emerald-50" : s.record?.decision === "REJECTED" ? "border-red-300 bg-red-50" : "border-slate-200"}`}>
            <div className="text-xs font-semibold text-slate-500 uppercase">Verifier {s.position} – {s.label}</div>
            <div className="text-sm font-medium">{s.userName ?? <span className="text-yellow-700">No verifier assigned</span>}</div>
            {s.record ? (
              <div className="mt-1 text-xs">
                <GenericBadge tone={s.record.decision === "APPROVED" ? "green" : "red"}>{s.record.decision}</GenericBadge>
                <div className="mt-1">{s.record.verifierName} · {fmtDateTime(s.record.decidedAt)}</div>
                {s.record.comments && <div className="mt-1 italic">“{s.record.comments}”</div>}
              </div>
            ) : <div className="mt-1 text-xs text-slate-500">Pending</div>}
          </div>
        ))}
      </div>
      {blockers.length > 0 && !verification.isFinal && <p className="mt-3 text-xs text-yellow-800">Approval blocked until: {blockers.join(" · ")}. Rejection is always possible.</p>}
      {mySlot && !mySlot.record && txn.status !== "CANCELLED" && (
        <ActionForm action={decisionAction} className="mt-4 space-y-2 rounded-md border border-brand-100 bg-brand-50 p-3">
          <div className="text-sm font-semibold">Your verification – {mySlot.label} (Verifier {mySlot.position})</div>
          <input type="hidden" name="transactionId" value={txn.id} />
          <input type="hidden" name="snapshotHash" value={snapshotHash} />
          <p className="text-xs text-slate-600">You are reviewing: {Object.entries(snapshot.documents).map(([k, v]) => `${k}: ${v ? v.label : "—"}`).join(" · ")}</p>
          <textarea name="comments" className="input" rows={2} placeholder="Comments (required for rejection)" />
          <label className="flex items-start gap-2 text-xs"><input type="checkbox" name="attest" value="1" className="mt-0.5" />I have personally opened the original documents, reviewed the reconciliation and every mismatch, and this decision is my own.</label>
          <div className="flex gap-2">
            <button name="decision" value="APPROVED" className="btn-success">Approve</button>
            <button name="decision" value="REJECTED" className="btn-danger">Reject</button>
          </div>
        </ActionForm>
      )}
      {allApprovals.some((a) => a.invalidatedAt) && (
        <details className="mt-3 text-xs">
          <summary className="cursor-pointer text-slate-600">Invalidated approvals history ({allApprovals.filter((a) => a.invalidatedAt).length})</summary>
          <ul className="mt-1 space-y-1">{allApprovals.filter((a) => a.invalidatedAt).map((a) => <li key={a.id}>Position {a.position} {a.decision} by {a.verifierName} on {fmtDateTime(a.decidedAt)} – invalidated {fmtDateTime(a.invalidatedAt)}: {a.invalidatedReason}</li>)}</ul>
        </details>
      )}
    </section>
  );
}
