import { requirePagePermission, hasPerm } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { ActionForm } from "@/components/action-form";
import { GenericBadge } from "@/components/badges";
import { saveProductAction } from "@/app/actions/admin";

type P = Awaited<ReturnType<typeof db.product.findMany>>[number];

function ProductForm({ p }: { p?: P }) {
  return (
    <ActionForm action={saveProductAction} className="grid gap-2 md:grid-cols-4" resetOnSuccess={!p}>
      {p && <input type="hidden" name="id" value={p.id} />}
      <div><label className="label">Name *</label><input name="name" defaultValue={p?.name} className="input" required /></div>
      <div><label className="label">Grade</label><input name="grade" defaultValue={p?.grade ?? ""} className="input" placeholder="IP / BP / USP" /></div>
      <div><label className="label">CAS number</label><input name="casNumber" defaultValue={p?.casNumber ?? ""} className="input" placeholder="148553-50-8" /></div>
      <div><label className="label">Default unit</label><input name="defaultUnit" defaultValue={p?.defaultUnit ?? ""} className="input" placeholder="KG" /></div>
      <div className="md:col-span-2"><label className="label">Synonyms (used to match product names across documents)</label><input name="synonyms" defaultValue={p?.synonyms.join(", ")} className="input" placeholder="Acetaminophen, APAP" /></div>
      <div><label className="label">Specification</label><input name="specification" defaultValue={p?.specification ?? ""} className="input" /></div>
      <div><label className="label">Status</label><select name="isActive" defaultValue={p?.isActive === false ? "0" : "1"} className="input"><option value="1">Active</option><option value="0">Inactive</option></select></div>
      <div><button className="btn-primary">{p ? "Save" : "Add product"}</button></div>
    </ActionForm>
  );
}

export default async function Products({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requirePagePermission("transactions.view");
  const { q } = await searchParams;
  const rows = await db.product.findMany({ where: q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { casNumber: { contains: q } }] } : {}, orderBy: { name: "asc" } });
  const canEdit = hasPerm(user, "masters.manage");
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="h1">Product Master</h1><form><input name="q" defaultValue={q} className="input" placeholder="Search name / CAS" /></form></div>
      <p className="text-sm text-slate-600">Synonyms let the reconciliation engine recognise the same product written differently (reported as <i>semantically equivalent</i>, which a verifier must still confirm). Different CAS numbers are always a critical mismatch.</p>
      {canEdit && <details className="card p-4"><summary className="cursor-pointer font-semibold text-brand-700">+ Add product</summary><div className="mt-3"><ProductForm /></div></details>}
      <div className="card divide-y divide-slate-100">
        {rows.map((p) => (
          <details key={p.id} className="p-3">
            <summary className="flex cursor-pointer flex-wrap items-center gap-3 text-sm"><span className="font-mono text-xs text-slate-500">{p.code}</span><b>{p.name}</b><span>{p.grade}</span><span className="font-mono text-slate-500">{p.casNumber}</span><span className="text-slate-500">{p.synonyms.join(", ")}</span>{!p.isActive && <GenericBadge>inactive</GenericBadge>}</summary>
            {canEdit && <div className="mt-3"><ProductForm p={p} /></div>}
          </details>
        ))}
        {!rows.length && <p className="p-4 text-sm text-slate-500">No products.</p>}
      </div>
    </div>
  );
}
