import { requirePagePermission } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { ActionForm } from "@/components/action-form";
import { createTransactionAction } from "@/app/actions/transactions";

export default async function NewTransaction() {
  await requirePagePermission("transactions.create");
  const [customers, users] = await Promise.all([
    db.customer.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
    db.user.findMany({ where: { isActive: true, roleCode: { in: ["EMPLOYEE", "ADMIN", "SUPER_ADMIN"] } }, orderBy: { name: "asc" } }),
  ]);
  return (
    <div className="max-w-2xl space-y-4">
      <h1 className="h1">New transaction</h1>
      <ActionForm action={createTransactionAction} className="card space-y-4 p-6">
        <div><label className="label">Title *</label><input name="title" className="input" required placeholder="e.g. Pregabalin IP – Sunrise Pharma enquiry" /></div>
        <div className="grid grid-cols-2 gap-4">
          <div><label className="label">Customer</label><select name="customerId" className="input"><option value="">— select —</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
          <div><label className="label">Assigned employee</label><select name="assignedToId" className="input"><option value="">— unassigned —</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
          <div><label className="label">Due date</label><input type="date" name="dueDate" className="input" /></div>
        </div>
        <div><label className="label">Notes</label><textarea name="notes" className="input" rows={3} /></div>
        <button className="btn-primary">Create transaction</button>
        <p className="text-xs text-slate-500">A unique internal transaction ID (PLS-TXN-YYYY-NNNNN) is assigned automatically.</p>
      </ActionForm>
    </div>
  );
}
