import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { ExtractionBadge, TxnBadge } from "@/components/badges";
import { fmtDate } from "@/lib/format";

const KINDS: Record<string, { type: string; title: string }> = {
  rfqs: { type: "RFQ", title: "RFQs" },
  quotations: { type: "QUOTATION", title: "Quotations" },
  "purchase-orders": { type: "PO", title: "Purchase Orders" },
  "sales-orders": { type: "SO", title: "Sales Orders" },
};

export default async function DocumentList({ params, searchParams }: { params: Promise<{ kind: string }>; searchParams: Promise<{ q?: string }> }) {
  await requirePagePermission("transactions.view");
  const { kind } = await params;
  const { q } = await searchParams;
  const k = KINDS[kind];
  if (!k) notFound();
  const docs = await db.document.findMany({
    where: { typeCode: k.type, ...(q ? { OR: [{ docNumber: { contains: q, mode: "insensitive" } }, { transaction: { txnNumber: { contains: q, mode: "insensitive" } } }, { transaction: { customer: { name: { contains: q, mode: "insensitive" } } } }] } : {}) },
    orderBy: { createdAt: "desc" },
    take: 200,
    include: { transaction: { include: { customer: true } }, versions: { orderBy: { revisionNo: "desc" }, include: { basisVersion: { include: { document: true } }, _count: { select: { fields: { where: { supersededById: null, needsReview: true } } } } } } },
  });
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="h1">{k.title}</h1>
        <form className="flex gap-2"><input name="q" defaultValue={q} className="input" placeholder="Search number / customer" /><button className="btn-secondary">Search</button></form>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead><tr><th className="th">Document</th><th className="th">Latest revision</th><th className="th">Transaction</th><th className="th">Customer</th><th className="th">Extraction</th>{k.type !== "RFQ" && <th className="th">Responds to</th>}<th className="th">Added</th></tr></thead>
          <tbody>
            {docs.map((d) => {
              const v = d.versions[0];
              return (
                <tr key={d.id} className="hover:bg-slate-50">
                  <td className="td"><Link href={`/documents/v/${v.id}`} className="font-medium text-brand-700">{d.docNumber ?? "(no number)"}</Link></td>
                  <td className="td">{v.revisionLabel}{d.versions.length > 1 && <span className="text-xs text-slate-500"> ({d.versions.length} versions)</span>}</td>
                  <td className="td"><Link href={`/transactions/${d.transactionId}`} className="text-brand-700">{d.transaction.txnNumber}</Link><div><TxnBadge status={d.transaction.status} /></div></td>
                  <td className="td">{d.transaction.customer?.name ?? "—"}</td>
                  <td className="td"><ExtractionBadge status={v.extractionStatus} />{v._count.fields > 0 && <div className="text-xs text-yellow-700">⚠ {v._count.fields} to verify</div>}</td>
                  {k.type !== "RFQ" && <td className="td text-sm">{v.basisVersion ? `${v.basisVersion.document.docNumber ?? ""} ${v.basisVersion.revisionLabel}` : <span className="text-yellow-700">not linked</span>}</td>}
                  <td className="td">{fmtDate(v.createdAt)}</td>
                </tr>
              );
            })}
            {!docs.length && <tr><td className="td text-slate-500" colSpan={7}>No documents.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
