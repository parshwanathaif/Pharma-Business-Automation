import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePermission, hasPerm } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { FIELD_DEFS, HEADER_FIELDS, LINE_FIELDS, DOC_TYPE_LABEL, type FieldDef } from "@/lib/domain/fields";
import { ActionForm } from "@/components/action-form";
import { ConfidenceTag, ExtractionBadge, GenericBadge } from "@/components/badges";
import { removeLineAction, rerunExtractionAction, saveManualFieldsAction, setFieldAction, verifyVersionAction } from "@/app/actions/transactions";
import { fmtDateTime } from "@/lib/format";

type Field = Awaited<ReturnType<typeof loadFields>>[number];
async function loadFields(versionId: string) {
  return db.extractedField.findMany({ where: { versionId }, orderBy: { createdAt: "asc" }, include: { correctedBy: { select: { name: true } } } });
}

const SECTIONS: Array<[FieldDef["section"], string]> = [["general", "A. General information"], ["commercial", "C. Commercial information"], ["conditions", "D. Additional conditions"]];

export default async function DocumentVersionPage({ params, searchParams }: { params: Promise<{ versionId: string }>; searchParams: Promise<{ edit?: string }> }) {
  const user = await requirePagePermission("transactions.view");
  const { versionId } = await params;
  const { edit } = await searchParams;
  const v = await db.documentVersion.findUnique({
    where: { id: versionId },
    include: { document: { include: { transaction: true, versions: { orderBy: { revisionNo: "asc" }, select: { id: true, revisionLabel: true } } } }, extractionRuns: { orderBy: { startedAt: "desc" } }, emailMessage: true, uploadedBy: true },
  });
  if (!v) notFound();
  const all = await loadFields(versionId);
  const current = all.filter((f) => f.supersededById === null);
  const historyOf = (f: Field) => {
    const chain: Field[] = [];
    let cur: Field | undefined = all.find((x) => x.supersededById === f.id);
    while (cur) { chain.push(cur); const id: string = cur.id; cur = all.find((x) => x.supersededById === id); }
    return chain;
  };
  const canCorrect = hasPerm(user, "documents.correct");
  const lineNos = [...new Set(current.filter((f) => f.lineNo !== null && !f.isMissing).map((f) => f.lineNo!))].sort((a, b) => a - b);
  const pending = current.filter((f) => f.needsReview).length;
  const change = v.changeSummary as null | { comparedWithLabel: string; changes: Array<{ parameter: string; lineNo: number | null; from: string | null; to: string | null; difference: string | null }> };
  const isPreviewable = v.mimeType === "application/pdf" || v.mimeType?.startsWith("image/");
  const t = v.document.transaction;

  if (edit && canCorrect) return <ManualEntry v={v} current={current} lineNos={lineNos} />;

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-start justify-between gap-3 p-4">
        <div>
          <div className="text-xs text-slate-500"><Link href={`/transactions/${t.id}`} className="hover:text-brand-700">{t.txnNumber}</Link> / {DOC_TYPE_LABEL[v.document.typeCode]}</div>
          <h1 className="h1">{DOC_TYPE_LABEL[v.document.typeCode]} {v.document.docNumber ?? ""} – {v.revisionLabel}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <ExtractionBadge status={v.extractionStatus} /> <span>Source: {v.source.replace(/_/g, " ").toLowerCase()}</span><span>· {v.fileName ?? "no file"}</span><span>· added {fmtDateTime(v.createdAt)} by {v.uploadedBy?.name ?? "system"}</span>
            {v.sha256 && <span className="font-mono">· sha256 {v.sha256.slice(0, 12)}…</span>}
          </div>
          <div className="mt-1 flex gap-2 text-xs">Versions: {v.document.versions.map((x) => <Link key={x.id} href={`/documents/v/${x.id}`} className={x.id === v.id ? "font-bold" : "text-brand-700"}>{x.revisionLabel}</Link>)}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          {v.storageKey && <a className="btn-secondary" href={`/api/files/${v.id}?download=1`}>Download original</a>}
          {canCorrect && <Link className="btn-secondary" href={`?edit=1`}>Manual entry / bulk edit</Link>}
          {hasPerm(user, "documents.upload") && v.source !== "MANUAL_ENTRY" && <ActionForm action={rerunExtractionAction} confirm="Re-run AI extraction? Current AI values are kept as history; manual corrections remain current only if you re-apply them."><input type="hidden" name="versionId" value={v.id} /><button className="btn-secondary">Re-run AI extraction</button></ActionForm>}
          {canCorrect && v.extractionStatus !== "VERIFIED" && current.length > 0 && <ActionForm action={verifyVersionAction}><input type="hidden" name="versionId" value={v.id} /><button className="btn-success" disabled={pending > 0}>Mark extraction verified</button></ActionForm>}
        </div>
      </div>
      {v.extractionError && <div className="whitespace-pre-line rounded-md border border-yellow-300 bg-yellow-50 p-3 text-sm text-yellow-900">{v.extractionError}</div>}
      {pending > 0 && <div className="rounded-md border border-yellow-300 bg-yellow-50 p-3 text-sm text-yellow-900">⚠ {pending} low-confidence value(s) must be checked against the original and confirmed or corrected. They are never treated as a match.</div>}
      {change && (
        <div className="card p-3">
          <h2 className="h2">Changes vs {change.comparedWithLabel}</h2>
          {change.changes.length ? <ul className="mt-2 list-disc pl-5 text-sm">{change.changes.map((c, i) => <li key={i}><b>{c.parameter}{c.lineNo ? ` (line ${c.lineNo})` : ""}</b>: {c.from ?? "—"} → {c.to ?? "—"} {c.difference && <span className="text-slate-500">({c.difference})</span>}</li>)}</ul> : <p className="text-sm text-slate-500">No differences in extracted values.</p>}
        </div>
      )}

      <div className={`grid gap-4 ${isPreviewable ? "xl:grid-cols-2" : ""}`}>
        {isPreviewable && (
          <div className="card sticky top-16 h-[80vh] overflow-hidden">
            {v.mimeType === "application/pdf" ? <iframe src={`/api/files/${v.id}`} className="h-full w-full" title="Original document" /> : <img src={`/api/files/${v.id}`} alt="Original document" className="h-full w-full object-contain" />}
          </div>
        )}
        <div className="space-y-4">
          {SECTIONS.map(([sec, title]) => (
            <div key={sec} className="card overflow-x-auto">
              <h2 className="border-b border-slate-200 px-3 py-2 h2">{title}</h2>
              <FieldTable defs={HEADER_FIELDS.filter((d) => d.section === sec)} lineNo={null} current={current} historyOf={historyOf} versionId={v.id} canCorrect={canCorrect} />
            </div>
          ))}
          <div className="card overflow-x-auto">
            <h2 className="border-b border-slate-200 px-3 py-2 h2">B. Product information ({lineNos.length} line{lineNos.length === 1 ? "" : "s"})</h2>
            {lineNos.map((ln) => (
              <div key={ln} className="border-b border-slate-200">
                <div className="flex items-center justify-between bg-slate-50 px-3 py-1 text-sm font-semibold">Line {ln}: {current.find((f) => f.lineNo === ln && f.fieldKey === "productName")?.valueText ?? "—"}
                  {canCorrect && <ActionForm action={removeLineAction} className="flex gap-1" confirm="Remove this line from the current values? History is kept."><input type="hidden" name="versionId" value={v.id} /><input type="hidden" name="lineNo" value={ln} /><input name="note" className="input !py-0.5 text-xs" placeholder="reason" /><button className="btn-secondary !py-0.5 text-xs">Remove line</button></ActionForm>}
                </div>
                <FieldTable defs={LINE_FIELDS} lineNo={ln} current={current} historyOf={historyOf} versionId={v.id} canCorrect={canCorrect} />
              </div>
            ))}
            {!lineNos.length && <p className="p-3 text-sm text-slate-500">No product lines extracted.</p>}
          </div>
          <details className="card p-3"><summary className="cursor-pointer text-sm font-semibold">Extraction runs ({v.extractionRuns.length})</summary>
            <ul className="mt-2 space-y-1 text-xs">{v.extractionRuns.map((r) => <li key={r.id}>{fmtDateTime(r.startedAt)} · {r.provider} {r.model} · <b>{r.status}</b>{r.inputTokens ? ` · ${r.inputTokens}/${r.outputTokens} tokens` : ""}{r.error && <span className="text-red-700"> · {r.error}</span>}</li>)}</ul>
          </details>
          {v.rawText && <details className="card p-3"><summary className="cursor-pointer text-sm font-semibold">Deterministic text extracted from file</summary><pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap text-xs">{v.rawText.slice(0, 100000)}</pre></details>}
        </div>
      </div>
    </div>
  );
}

function FieldTable({ defs, lineNo, current, historyOf, versionId, canCorrect }: { defs: FieldDef[]; lineNo: number | null; current: Field[]; historyOf: (f: Field) => Field[]; versionId: string; canCorrect: boolean }) {
  return (
    <table className="w-full text-sm">
      <thead><tr><th className="th w-44">Field</th><th className="th">Value</th><th className="th w-20">Conf.</th><th className="th w-28">Source</th>{canCorrect && <th className="th w-40">Action</th>}</tr></thead>
      <tbody>
        {defs.map((d) => {
          const f = current.find((x) => x.fieldKey === d.key && x.lineNo === lineNo);
          const hist = f ? historyOf(f) : [];
          return (
            <tr key={d.key} className={f?.needsReview ? "bg-yellow-50" : ""}>
              <td className="td text-xs font-medium text-slate-600">{d.label}</td>
              <td className="td">
                {f && !f.isMissing ? <span>{f.valueText ?? ""}{f.valueNumber !== null && !f.valueText?.includes(String(Number(f.valueNumber))) && <span className="text-slate-500"> [{Number(f.valueNumber)}]</span>}{f.unit && !f.valueText?.toLowerCase().includes(f.unit.toLowerCase()) && <span className="text-slate-500"> {f.unit}</span>}{f.currency && <span className="text-slate-500"> ({f.currency})</span>}</span> : <span className="text-xs text-slate-400">NOT SPECIFIED</span>}
                {f && f.origin !== "AI" && <span className="ml-1"><GenericBadge tone="blue">{f.origin.toLowerCase()}{f.correctedBy ? ` by ${f.correctedBy.name}` : ""}</GenericBadge></span>}
                {hist.length > 0 && (
                  <details className="mt-1 text-xs text-slate-500"><summary className="cursor-pointer">history ({hist.length})</summary>
                    <ul>{hist.map((h) => <li key={h.id}>{fmtDateTime(h.createdAt)} · {h.origin}: {h.isMissing ? "not specified" : h.valueText}{h.unit ? ` ${h.unit}` : ""}{h.confidence !== null ? ` (${Math.round(h.confidence * 100)}%)` : ""}{h.correctionNote ? ` – ${h.correctionNote}` : ""}</li>)}</ul>
                  </details>
                )}
              </td>
              <td className="td">{f && !f.isMissing && <ConfidenceTag confidence={f.confidence} needsReview={f.needsReview} />}</td>
              <td className="td text-xs text-slate-500">{f?.pageNumber ? `p.${f.pageNumber}` : ""}{f?.sourceLocation ? ` ${f.sourceLocation}` : ""}</td>
              {canCorrect && (
                <td className="td">
                  {f?.needsReview && <ActionForm action={setFieldAction}><input type="hidden" name="versionId" value={versionId} /><input type="hidden" name="fieldKey" value={d.key} /><input type="hidden" name="lineNo" value={lineNo ?? ""} /><input type="hidden" name="confirm" value="1" /><input type="hidden" name="text" value={f.valueText ?? ""} /><input type="hidden" name="number" value={f.valueNumber?.toString() ?? ""} /><input type="hidden" name="unit" value={f.unit ?? ""} /><input type="hidden" name="currency" value={f.currency ?? ""} /><button className="btn-success mb-1 !px-2 !py-0.5 text-xs">✓ Confirm as read</button></ActionForm>}
                  <details><summary className="cursor-pointer text-xs text-brand-700">Correct…</summary>
                    <ActionForm action={setFieldAction} className="mt-1 space-y-1">
                      <input type="hidden" name="versionId" value={versionId} /><input type="hidden" name="fieldKey" value={d.key} /><input type="hidden" name="lineNo" value={lineNo ?? ""} /><input type="hidden" name="requireNote" value="1" />
                      <input name="text" className="input !py-0.5 text-xs" defaultValue={f?.valueText ?? ""} placeholder="value as written" />
                      {["quantity", "rate", "packageCount", "money"].includes(d.kind) && <div className="flex gap-1"><input name="unit" className="input !py-0.5 text-xs" defaultValue={f?.unit ?? ""} placeholder="unit" />{["rate", "money"].includes(d.kind) && <input name="currency" className="input !py-0.5 text-xs" defaultValue={f?.currency ?? ""} placeholder="INR" />}</div>}
                      <input name="note" className="input !py-0.5 text-xs" placeholder="correction note (required)" />
                      <button className="btn-secondary w-full !py-0.5 text-xs">Save correction</button>
                    </ActionForm>
                  </details>
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function ManualEntry({ v, current, lineNos }: { v: { id: string; revisionLabel: string; document: { typeCode: string; docNumber: string | null } }; current: Field[]; lineNos: number[] }) {
  const lines = Math.max(lineNos.length ? Math.max(...lineNos) : 0, 1) + 1;
  const val = (k: string, ln: number | null, attr: "valueText" | "unit" | "currency") => current.find((f) => f.fieldKey === k && f.lineNo === ln && !f.isMissing)?.[attr] ?? "";
  const hasUnit = (d: FieldDef) => ["quantity", "rate", "packageCount", "money"].includes(d.kind);
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="h1">Manual entry – {DOC_TYPE_LABEL[v.document.typeCode]} {v.document.docNumber} ({v.revisionLabel})</h1><Link href={`/documents/v/${v.id}`} className="btn-secondary">Back to view</Link></div>
      <p className="text-sm text-slate-600">Only changed values are saved; each change is recorded with your name and the previous value retained. Leave a field blank if the document does not specify it.</p>
      <ActionForm action={saveManualFieldsAction} className="space-y-4">
        <input type="hidden" name="versionId" value={v.id} /><input type="hidden" name="lineCount" value={lines} />
        {(["general", "commercial", "conditions"] as const).map((sec) => (
          <div key={sec} className="card grid gap-3 p-4 md:grid-cols-3">
            {HEADER_FIELDS.filter((d) => d.section === sec).map((d) => (
              <div key={d.key}><label className="label">{d.label}</label>
                <div className="flex gap-1"><input name={`v_${d.key}`} defaultValue={val(d.key, null, "valueText")} className="input" />{hasUnit(d) && <input name={`c_${d.key}`} defaultValue={val(d.key, null, "currency")} className="input w-20" placeholder="INR" />}</div>
              </div>
            ))}
          </div>
        ))}
        {Array.from({ length: lines }, (_, i) => i + 1).map((ln) => (
          <div key={ln} className="card p-4">
            <h3 className="mb-2 text-sm font-semibold">Product line {ln}{ln === lines ? " (new line – leave blank if none)" : ""}</h3>
            <div className="grid gap-3 md:grid-cols-4">
              {LINE_FIELDS.map((d) => (
                <div key={d.key}><label className="label">{d.label}</label>
                  <div className="flex gap-1">
                    <input name={`v_${d.key}_${ln}`} defaultValue={val(d.key, ln, "valueText")} className="input" placeholder={d.kind === "quantity" ? "e.g. 1000" : d.kind === "rate" ? "e.g. 2450" : ""} />
                    {hasUnit(d) && <input name={`u_${d.key}_${ln}`} defaultValue={val(d.key, ln, "unit")} className="input w-20" placeholder={d.kind === "packageCount" ? "DRUM" : "KG"} />}
                    {d.kind === "rate" && <input name={`c_${d.key}_${ln}`} defaultValue={val(d.key, ln, "currency")} className="input w-16" placeholder="INR" />}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
        <div className="card flex items-end gap-3 p-4"><div className="flex-1"><label className="label">Note</label><input name="note" className="input" placeholder="e.g. Entered from customer email dated …" /></div><button className="btn-primary">Save values</button></div>
      </ActionForm>
      <p className="text-xs text-slate-500">Fields: {FIELD_DEFS.length} canonical parameters. Need more lines? Save, and a new blank line appears.</p>
    </div>
  );
}
