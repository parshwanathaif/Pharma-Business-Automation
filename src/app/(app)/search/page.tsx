import Link from "next/link";
import { requirePagePermission, hasPerm } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { loadTxnCards } from "@/lib/server/cards";
import { TxnCard } from "@/components/txn-card";
import { ExtractionBadge } from "@/components/badges";
import { DOC_TYPE_LABEL } from "@/lib/domain/fields";

export default async function Search({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requirePagePermission("transactions.view");
  const q = ((await searchParams).q ?? "").trim().slice(0, 100);
  if (!q) return <div className="py-20 text-center"><h1 className="h1">Search</h1><p className="mt-2 text-stone-500">Type a transaction, document number, customer or product in the search bar.</p></div>;
  const ci = { contains: q, mode: "insensitive" as const };
  const [cards, docs, customers, products, emails] = await Promise.all([
    loadTxnCards({ OR: [{ txnNumber: ci }, { title: ci }, { customer: { name: ci } }, { documents: { some: { docNumber: ci } } }, { documents: { some: { versions: { some: { lineItems: { some: { OR: [{ productName: ci }, { casNumber: ci }] } } } } } } }] }, { take: 24 }),
    db.documentVersion.findMany({ where: { OR: [{ document: { docNumber: ci } }, { fileName: ci }] }, take: 20, orderBy: { createdAt: "desc" }, include: { document: { include: { transaction: true } } } }),
    db.customer.findMany({ where: { OR: [{ name: ci }, { gstNumber: ci }, { aliases: { has: q } }] }, take: 10 }),
    db.product.findMany({ where: { OR: [{ name: ci }, { casNumber: ci }, { synonyms: { has: q } }] }, take: 10 }),
    hasPerm(user, "email.view") ? db.emailMessage.findMany({ where: { OR: [{ subject: ci }, { fromAddress: ci }] }, take: 10, orderBy: { receivedAt: "desc" } }) : Promise.resolve([]),
  ]);
  const none = !cards.length && !docs.length && !customers.length && !products.length && !emails.length;
  return (
    <div className="space-y-10">
      <div><p className="text-sm font-semibold text-stone-500">Results for</p><h1 className="h1">“{q}”</h1></div>
      {none && <p className="rounded-2xl bg-stone-50 p-8 text-center text-stone-500">Nothing found.</p>}
      {cards.length > 0 && <section><h2 className="mb-4 text-xl font-extrabold">Transactions</h2><div className="columns-1 gap-5 sm:columns-2 lg:columns-3 2xl:columns-4">{cards.map((c) => <TxnCard key={c.id} t={c} />)}</div></section>}
      {docs.length > 0 && (
        <section><h2 className="mb-4 text-xl font-extrabold">Documents</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{docs.map((v) => (
            <Link key={v.id} href={`/documents/v/${v.id}`} className="rounded-2xl bg-stone-50 p-4 hover:bg-stone-100">
              <div className="text-xs font-semibold text-stone-500">{DOC_TYPE_LABEL[v.document.typeCode] ?? v.document.typeCode} · {v.revisionLabel}</div>
              <div className="font-bold">{v.document.docNumber ?? v.fileName ?? "(no number)"}</div>
              <div className="mt-1 flex items-center justify-between text-xs text-stone-500">{v.document.transaction.txnNumber}<ExtractionBadge status={v.extractionStatus} /></div>
            </Link>))}
          </div>
        </section>
      )}
      {(customers.length > 0 || products.length > 0) && (
        <section className="grid gap-6 md:grid-cols-2">
          {customers.length > 0 && <div><h2 className="mb-3 text-xl font-extrabold">Customers</h2>{customers.map((c) => <Link key={c.id} href={`/transactions?customer=${encodeURIComponent(c.name)}`} className="mb-2 block rounded-2xl bg-stone-50 p-4 hover:bg-stone-100"><b>{c.name}</b><div className="text-xs text-stone-500">{c.code} · {c.gstNumber ?? "no GST"}</div></Link>)}</div>}
          {products.length > 0 && <div><h2 className="mb-3 text-xl font-extrabold">Products</h2>{products.map((p) => <Link key={p.id} href={`/transactions?product=${encodeURIComponent(p.name)}`} className="mb-2 block rounded-2xl bg-stone-50 p-4 hover:bg-stone-100"><b>{p.name}</b> <span className="text-xs text-stone-500">{p.grade} · CAS {p.casNumber ?? "—"}</span></Link>)}</div>}
        </section>
      )}
      {emails.length > 0 && <section><h2 className="mb-3 text-xl font-extrabold">Emails</h2>{emails.map((e) => <Link key={e.id} href={`/email/inbox/${e.id}`} className="mb-2 block rounded-2xl bg-stone-50 p-4 hover:bg-stone-100"><b>{e.subject ?? "(no subject)"}</b><div className="text-xs text-stone-500">{e.fromAddress}</div></Link>)}</section>}
    </div>
  );
}
