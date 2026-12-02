import Link from "next/link";
import { requirePagePermission } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { fmtDateTime } from "@/lib/format";

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ action?: string; entity?: string; actor?: string; page?: string }> }) {
  await requirePagePermission("audit.view");
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const where = {
    ...(sp.action ? { action: { contains: sp.action } } : {}),
    ...(sp.entity ? { OR: [{ entityType: sp.entity }, { entityId: sp.entity }] } : {}),
    ...(sp.actor ? { actorId: sp.actor } : {}),
  };
  const [rows, count, users] = await Promise.all([
    db.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * 100, take: 100, include: { actor: { select: { name: true, email: true } } } }),
    db.auditLog.count({ where }),
    db.user.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const qs = (p: number) => new URLSearchParams({ ...Object.fromEntries(Object.entries(sp).filter(([, v]) => v)), page: String(p) }).toString();
  return (
    <div className="space-y-4">
      <h1 className="h1">Audit Logs <span className="text-sm font-normal text-slate-500">({count})</span></h1>
      <form className="card flex flex-wrap items-end gap-3 p-3">
        <div><label className="label">Action contains</label><input name="action" defaultValue={sp.action} className="input" placeholder="approval, document.revise…" /></div>
        <div><label className="label">Entity type / id</label><input name="entity" defaultValue={sp.entity} className="input" placeholder="Transaction" /></div>
        <div><label className="label">User</label><select name="actor" defaultValue={sp.actor} className="input"><option value="">Anyone</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
        <button className="btn-primary">Filter</button>
      </form>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr><th className="th">Timestamp</th><th className="th">User</th><th className="th">Action</th><th className="th">Entity</th><th className="th">Details</th><th className="th">IP</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="td whitespace-nowrap text-xs">{fmtDateTime(r.createdAt)}</td>
                <td className="td">{r.actor?.name ?? "System"}</td>
                <td className="td font-mono text-xs">{r.action}</td>
                <td className="td text-xs">{r.entityType === "Transaction" && r.entityId ? <Link href={`/transactions/${r.entityId}`} className="text-brand-700">{r.entityType}</Link> : r.entityType === "DocumentVersion" && r.entityId ? <Link href={`/documents/v/${r.entityId}`} className="text-brand-700">{r.entityType}</Link> : r.entityType}<div className="font-mono text-slate-400">{r.entityId?.slice(0, 12)}</div></td>
                <td className="td"><pre className="max-w-xl overflow-x-auto whitespace-pre-wrap text-xs text-slate-600">{r.details ? JSON.stringify(r.details).slice(0, 600) : ""}</pre></td>
                <td className="td text-xs">{r.ipAddress}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex gap-2">{page > 1 && <Link className="btn-secondary" href={`?${qs(page - 1)}`}>← Newer</Link>}{page * 100 < count && <Link className="btn-secondary" href={`?${qs(page + 1)}`}>Older →</Link>}</div>
    </div>
  );
}
