import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { ExtractionBadge, GenericBadge } from "@/components/badges";
import { createManualDocumentAction, rerunExtractionAction, setBasisAction, uploadDocumentAction } from "@/app/actions/transactions";
import { fmtDateTime } from "@/lib/format";
import type { loadWorkspace } from "@/lib/server/workspace";

type WS = NonNullable<Awaited<ReturnType<typeof loadWorkspace>>>;
type Doc = WS["txn"]["documents"][number];

const PANELS = [
  { type: "RFQ", title: "1. RFQ" },
  { type: "QUOTATION", title: "2. Quotation" },
  { type: "PO", title: "3. Purchase Order" },
  { type: "SO", title: "4. Sales Order" },
];

function UploadForm({ transactionId, typeCode, documentId, label }: { transactionId: string; typeCode: string; documentId?: string; label: string }) {
  return (
    <details className="rounded border border-dashed border-slate-300 p-2">
      <summary className="cursor-pointer text-xs font-semibold text-brand-700">{label}</summary>
      <ActionForm action={uploadDocumentAction} className="mt-2 space-y-2" resetOnSuccess>
        <input type="hidden" name="transactionId" value={transactionId} />
        <input type="hidden" name="typeCode" value={typeCode} />
        {documentId && <input type="hidden" name="documentId" value={documentId} />}
        {!documentId && <input name="docNumber" className="input" placeholder="Document number (optional)" />}
        <input type="file" name="file" className="block w-full text-xs" accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.docx,.txt,.csv" />
        <textarea name="text" className="input text-xs" rows={2} placeholder="…or paste email body / document text" />
        <button className="btn-primary w-full">Upload &amp; read with AI</button>
      </ActionForm>
      <ActionForm action={createManualDocumentAction} className="mt-2">
        <input type="hidden" name="transactionId" value={transactionId} />
        <input type="hidden" name="typeCode" value={typeCode} />
        {documentId && <input type="hidden" name="documentId" value={documentId} />}
        {!documentId && <input name="docNumber" className="input mb-1" placeholder="Document number" />}
        <button className="btn-secondary w-full">Enter manually instead</button>
      </ActionForm>
    </details>
  );
}

function VersionRow({ v, doc, basisOptions, canBasis, canUpload }: { v: Doc["versions"][number]; doc: Doc; basisOptions: Array<{ id: string; label: string }>; canBasis: boolean; canUpload: boolean }) {
  return (
    <li className="rounded border border-slate-200 p-2">
      <div className="flex items-start justify-between gap-2">
        <div>
          <Link href={`/documents/v/${v.id}`} className="text-sm font-semibold text-brand-700">{v.revisionLabel}</Link>
          {v.isAccepted && <span className="ml-1"><GenericBadge tone="green">Accepted by PO</GenericBadge></span>}
          <div className="text-xs text-slate-500">{v.source.replace(/_/g, " ").toLowerCase()} · {v.fileName ?? "no file"} · {fmtDateTime(v.createdAt)}{v.uploadedBy ? ` · ${v.uploadedBy.name}` : ""}</div>
          {v.emailMessage && <div className="text-xs text-slate-500">✉ <Link className="text-brand-700" href={`/email/inbox/${v.emailMessage.id}`}>{v.emailMessage.subject ?? v.emailMessage.fromAddress}</Link></div>}
        </div>
        <div className="text-right"><ExtractionBadge status={v.extractionStatus} />{v._count.fields > 0 && <div className="mt-1 text-xs font-semibold text-yellow-700">⚠ {v._count.fields} to verify</div>}</div>
      </div>
      {v.extractionError && <p className="mt-1 whitespace-pre-line rounded bg-yellow-50 p-1 text-xs text-yellow-800">{v.extractionError}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Link href={`/documents/v/${v.id}`} className="btn-secondary !px-2 !py-0.5 text-xs">View / verify</Link>
        {v.storageKey && <a href={`/api/files/${v.id}?download=1`} className="btn-secondary !px-2 !py-0.5 text-xs">Download</a>}
        {canUpload && v.source !== "MANUAL_ENTRY" && ["FAILED", "NOT_CONFIGURED", "TEXT_EXTRACTED", "PENDING"].includes(v.extractionStatus) && (
          <ActionForm action={rerunExtractionAction}><input type="hidden" name="versionId" value={v.id} /><button className="btn-secondary !px-2 !py-0.5 text-xs">Retry AI extraction</button></ActionForm>
        )}
      </div>
      {doc.type.basisTypeCode && (
        <div className="mt-2 rounded bg-slate-50 p-2 text-xs">
          <span className="font-semibold">Responds to: </span>
          {v.basisVersion ? <span>{v.basisVersion.document.docNumber ?? v.basisVersion.document.typeCode} {v.basisVersion.revisionLabel} <span className="text-slate-500">({v.basisSetBy?.startsWith("AUTO") ? v.basisSetBy.replace("AUTO_", "auto: ").replace(/_/g, " ").toLowerCase() : "selected by user"})</span></span> : <span className="font-semibold text-yellow-700">not selected</span>}
          {canBasis && basisOptions.length > 0 && (
            <ActionForm action={setBasisAction} className="mt-1 flex gap-1">
              <input type="hidden" name="versionId" value={v.id} />
              <select name="basisVersionId" className="input !py-0.5 text-xs" defaultValue={v.basisVersionId ?? ""}>
                <option value="" disabled>Select {doc.type.basisTypeCode} version…</option>
                {basisOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
              <button className="btn-secondary !px-2 !py-0.5 text-xs">Set</button>
            </ActionForm>
          )}
        </div>
      )}
    </li>
  );
}

export function DocumentPanels({ ws, canUpload, canBasis }: { ws: WS; canUpload: boolean; canBasis: boolean }) {
  const { txn } = ws;
  const optionsFor = (typeCode: string | null) => !typeCode ? [] : txn.documents.filter((d) => d.typeCode === typeCode).flatMap((d) => d.versions.map((v) => ({ id: v.id, label: `${d.docNumber ?? d.typeCode} – ${v.revisionLabel}` })));
  const others = txn.documents.filter((d) => !["RFQ", "QUOTATION", "PO", "SO"].includes(d.typeCode));
  return (
    <div className="space-y-3">
      <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-4">
        {PANELS.map((p) => {
          const docs = txn.documents.filter((d) => d.typeCode === p.type);
          return (
            <section key={p.type} className="card flex flex-col p-3">
              <h3 className="mb-2 flex items-center justify-between text-sm font-bold text-slate-800">{p.title}{!docs.length && <GenericBadge>none yet</GenericBadge>}</h3>
              <div className="flex-1 space-y-3">
                {docs.map((d) => (
                  <div key={d.id}>
                    <div className="mb-1 text-xs font-semibold text-slate-600">{d.docNumber ?? "(no number)"}</div>
                    <ul className="space-y-2">{d.versions.slice().reverse().map((v) => <VersionRow key={v.id} v={v} doc={d} basisOptions={optionsFor(d.type.basisTypeCode)} canBasis={canBasis} canUpload={canUpload} />)}</ul>
                    {canUpload && txn.status !== "CANCELLED" && <div className="mt-2"><UploadForm transactionId={txn.id} typeCode={p.type} documentId={d.id} label="+ Upload revision" /></div>}
                  </div>
                ))}
              </div>
              {canUpload && txn.status !== "CANCELLED" && !docs.length && <UploadForm transactionId={txn.id} typeCode={p.type} label={`+ Add ${p.title.slice(3)}`} />}
            </section>
          );
        })}
      </div>
      {(others.length > 0 || canUpload) && (
        <section className="card p-3">
          <h3 className="mb-2 text-sm font-bold">Other documents (confirmation orders, amendments)</h3>
          <div className="grid gap-3 md:grid-cols-3">
            {others.map((d) => (
              <div key={d.id}>
                <div className="text-xs font-semibold">{d.type.label} {d.docNumber}</div>
                <ul className="space-y-2">{d.versions.map((v) => <VersionRow key={v.id} v={v} doc={d} basisOptions={optionsFor(d.type.basisTypeCode)} canBasis={canBasis} canUpload={canUpload} />)}</ul>
              </div>
            ))}
            {canUpload && <div className="space-y-2"><UploadForm transactionId={txn.id} typeCode="CO" label="+ Confirmation Order" /><UploadForm transactionId={txn.id} typeCode="AMENDMENT" label="+ Amendment" /></div>}
          </div>
        </section>
      )}
    </div>
  );
}
