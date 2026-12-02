import { requirePagePermission, hasPerm } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { ActionForm } from "@/components/action-form";
import { GenericBadge } from "@/components/badges";
import { saveCustomerAction } from "@/app/actions/admin";

type C = Awaited<ReturnType<typeof db.customer.findMany>>[number];

function CustomerForm({ c }: { c?: C }) {
  return (
    <ActionForm action={saveCustomerAction} className="grid gap-2 md:grid-cols-3" resetOnSuccess={!c}>
      {c && <input type="hidden" name="id" value={c.id} />}
      <div><label className="label">Name *</label><input name="name" defaultValue={c?.name} className="input" required /></div>
      <div><label className="label">GST number</label><input name="gstNumber" defaultValue={c?.gstNumber ?? ""} className="input" /></div>
      <div><label className="label">Contact person</label><input name="contactPerson" defaultValue={c?.contactPerson ?? ""} className="input" /></div>
      <div><label className="label">Billing address</label><textarea name="billingAddress" defaultValue={c?.billingAddress ?? ""} className="input" rows={2} /></div>
      <div><label className="label">Delivery address</label><textarea name="deliveryAddress" defaultValue={c?.deliveryAddress ?? ""} className="input" rows={2} /></div>
      <div><label className="label">Contact email / phone</label><input name="contactEmail" defaultValue={c?.contactEmail ?? ""} className="input mb-1" placeholder="email" /><input name="contactPhone" defaultValue={c?.contactPhone ?? ""} className="input" placeholder="phone" /></div>
      <div><label className="label">Email domains (for inbox matching)</label><input name="emailDomains" defaultValue={c?.emailDomains.join(", ")} className="input" placeholder="customer.com" /></div>
      <div><label className="label">Aliases</label><input name="aliases" defaultValue={c?.aliases.join(", ")} className="input" /></div>
      <div><label className="label">Status</label><select name="isActive" defaultValue={c?.isActive === false ? "0" : "1"} className="input"><option value="1">Active</option><option value="0">Inactive</option></select></div>
      <div><button className="btn-primary">{c ? "Save" : "Add customer"}</button></div>
    </ActionForm>
  );
}

export default async function Customers({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requirePagePermission("transactions.view");
  const { q } = await searchParams;
  const rows = await db.customer.findMany({ where: q ? { name: { contains: q, mode: "insensitive" } } : {}, orderBy: { name: "asc" }, include: { _count: { select: { transactions: true } } } });
  const canEdit = hasPerm(user, "masters.manage");
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="h1">Customer Master</h1><form><input name="q" defaultValue={q} className="input" placeholder="Search" /></form></div>
      {canEdit && <details className="card p-4"><summary className="cursor-pointer font-semibold text-brand-700">+ Add customer</summary><div className="mt-3"><CustomerForm /></div></details>}
      <div className="card divide-y divide-slate-100">
        {rows.map((c) => (
          <details key={c.id} className="p-3">
            <summary className="flex cursor-pointer flex-wrap items-center gap-3 text-sm"><span className="font-mono text-xs text-slate-500">{c.code}</span><b>{c.name}</b><span className="text-slate-500">{c.gstNumber}</span><span className="text-slate-500">{c.emailDomains.join(", ")}</span><span className="text-xs text-slate-500">{c._count.transactions} txn</span>{!c.isActive && <GenericBadge>inactive</GenericBadge>}</summary>
            <div className="mt-3">{canEdit ? <CustomerForm c={c} /> : <pre className="text-xs">{[c.billingAddress, c.deliveryAddress, c.contactPerson, c.contactEmail].filter(Boolean).join("\n")}</pre>}</div>
          </details>
        ))}
        {!rows.length && <p className="p-4 text-sm text-slate-500">No customers.</p>}
      </div>
    </div>
  );
}
