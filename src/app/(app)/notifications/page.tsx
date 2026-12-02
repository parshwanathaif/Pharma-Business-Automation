import Link from "next/link";
import { requireUser } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { ActionForm } from "@/components/action-form";
import { markNotificationsAction } from "@/app/actions/admin";
import { fmtDateTime } from "@/lib/format";

export default async function Notifications() {
  const user = await requireUser();
  const items = await db.notification.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 200 });
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="h1">Notifications</h1>
        <ActionForm action={markNotificationsAction}><button className="btn-secondary">Mark all read</button></ActionForm>
      </div>
      <div className="card divide-y divide-slate-100">
        {items.map((n) => (
          <div key={n.id} className={`flex items-start justify-between gap-3 p-3 ${n.readAt ? "" : "bg-brand-50"}`}>
            <div>
              <div className="text-xs text-slate-500">{fmtDateTime(n.createdAt)} · {n.type.replace(/_/g, " ").toLowerCase()}</div>
              <div className="text-sm font-medium">{n.link ? <Link href={n.link} className="text-brand-700">{n.title}</Link> : n.title}</div>
              {n.body && <div className="text-sm text-slate-600">{n.body}</div>}
            </div>
            {!n.readAt && <ActionForm action={markNotificationsAction}><input type="hidden" name="id" value={n.id} /><button className="text-xs text-brand-700">Mark read</button></ActionForm>}
          </div>
        ))}
        {!items.length && <p className="p-4 text-sm text-slate-500">No notifications.</p>}
      </div>
      <p className="text-xs text-slate-500">Choose which notifications you receive under <Link href="/settings" className="text-brand-700">Settings</Link>.</p>
    </div>
  );
}
