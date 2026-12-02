import Link from "next/link";
import { requireUser, hasPerm } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { ROLE_LABEL } from "@/lib/server/rbac";
import { logoutAction } from "@/app/actions/auth";
import { Nav, type NavItem } from "@/components/nav";
import type { Permission } from "@/lib/server/rbac";

const NAV: Array<NavItem & { perm: Permission }> = [
  { href: "/", label: "Dashboard", icon: "▦", perm: "transactions.view" },
  { href: "/email", label: "Email Integration", icon: "✉", perm: "email.view" },
  { href: "/email/inbox", label: "RFQ Inbox", icon: "⇩", perm: "email.view" },
  { href: "/documents/quotations", label: "Quotations", icon: "Q", perm: "transactions.view" },
  { href: "/documents/purchase-orders", label: "Purchase Orders", icon: "P", perm: "transactions.view" },
  { href: "/documents/sales-orders", label: "Sales Orders", icon: "S", perm: "transactions.view" },
  { href: "/transactions", label: "All Transactions", icon: "≡", perm: "transactions.view" },
  { href: "/reconciliation", label: "Reconciliation Centre", icon: "⇄", perm: "transactions.view" },
  { href: "/approvals", label: "Pending Approvals", icon: "✓", perm: "transactions.view" },
  { href: "/reports", label: "Reports", icon: "⎙", perm: "reports.export" },
  { href: "/masters/customers", label: "Customer Master", icon: "◎", perm: "transactions.view" },
  { href: "/masters/products", label: "Product Master", icon: "⬡", perm: "transactions.view" },
  { href: "/users", label: "User Master", icon: "☺", perm: "users.manage" },
  { href: "/audit", label: "Audit Logs", icon: "⌚", perm: "audit.view" },
  { href: "/settings", label: "Settings", icon: "⚙", perm: "transactions.view" },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const unread = await db.notification.count({ where: { userId: user.id, readAt: null } });
  const items = NAV.filter((n) => hasPerm(user, n.perm)).map(({ perm: _p, ...n }) => n);
  return (
    <div className="min-h-screen">
      <Nav items={items} />
      <div className="lg:pl-60">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-end gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur">
          <Link href="/notifications" className="relative text-sm text-slate-600 hover:text-brand-700">
            🔔 Notifications
            {unread > 0 && <span className="ml-1 rounded-full bg-red-600 px-1.5 py-0.5 text-xs font-semibold text-white">{unread}</span>}
          </Link>
          <div className="text-right text-xs leading-tight">
            <div className="font-semibold text-slate-800">{user.name}</div>
            <div className="text-slate-500">{ROLE_LABEL[user.roleCode]}{user.verifierPosition ? ` · Verifier ${user.verifierPosition}` : ""}</div>
          </div>
          <Link href="/account/password" className="text-xs text-slate-500 hover:text-brand-700">Password</Link>
          <form action={logoutAction}><button className="btn-secondary">Sign out</button></form>
        </header>
        <main className="mx-auto max-w-[1600px] p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
