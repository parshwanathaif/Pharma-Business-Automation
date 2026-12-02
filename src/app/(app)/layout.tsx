import Link from "next/link";
import { requireUser, hasPerm } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { ROLE_LABEL } from "@/lib/server/rbac";
import { logoutAction } from "@/app/actions/auth";
import { Nav, type NavItem } from "@/components/nav";
import { BrandMark } from "@/components/brand";
import type { Permission } from "@/lib/server/rbac";

const NAV: Array<NavItem & { perm: Permission }> = [
  { href: "/", label: "Dashboard", icon: "", perm: "transactions.view" },
  { href: "/email/inbox", label: "RFQ Inbox", icon: "", perm: "email.view" },
  { href: "/documents/quotations", label: "Quotations", icon: "", perm: "transactions.view" },
  { href: "/documents/purchase-orders", label: "Purchase Orders", icon: "", perm: "transactions.view" },
  { href: "/documents/sales-orders", label: "Sales Orders", icon: "", perm: "transactions.view" },
  { href: "/transactions", label: "Transactions", icon: "", perm: "transactions.view" },
  { href: "/reconciliation", label: "Reconciliation", icon: "", perm: "transactions.view" },
  { href: "/approvals", label: "Approvals", icon: "", perm: "transactions.view" },
  { href: "/reports", label: "Reports", icon: "", perm: "reports.export" },
  { href: "/email", label: "Email Integration", icon: "", more: true, perm: "email.view" },
  { href: "/masters/customers", label: "Customers", icon: "", more: true, perm: "transactions.view" },
  { href: "/masters/products", label: "Products", icon: "", more: true, perm: "transactions.view" },
  { href: "/users", label: "Users", icon: "", more: true, perm: "users.manage" },
  { href: "/audit", label: "Audit Logs", icon: "", more: true, perm: "audit.view" },
  { href: "/settings", label: "Settings", icon: "", more: true, perm: "transactions.view" },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const unread = await db.notification.count({ where: { userId: user.id, readAt: null } });
  const items = NAV.filter((n) => hasPerm(user, n.perm)).map(({ perm: _p, ...n }) => n);
  const initials = user.name.replace(/\[.*?\]/g, "").trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-stone-100 bg-white/95 backdrop-blur">
        <div className="mx-auto max-w-[1600px] px-4 md:px-8">
          <div className="flex h-[72px] items-center gap-4 md:gap-8">
            <BrandMark />
            <form action="/search" className="flex-1">
              <label className="sr-only" htmlFor="q">Search</label>
              <div className="relative mx-auto max-w-2xl">
                <span className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-stone-400">⌕</span>
                <input id="q" name="q" placeholder="Search transactions, PO / quotation numbers, customers, products…"
                  className="h-11 w-full rounded-full border border-transparent bg-stone-100 pr-4 pl-10 text-sm placeholder:text-stone-400 focus:border-stone-900 focus:bg-white focus:outline-none" />
              </div>
            </form>
            <Link href="/notifications" className="relative flex h-10 w-10 items-center justify-center rounded-full hover:bg-stone-100" title="Notifications">
              <span className="text-lg">🔔</span>
              {unread > 0 && <span className="absolute -top-0.5 -right-0.5 min-w-5 rounded-full bg-pls-red px-1 text-center text-[11px] font-bold text-white">{unread}</span>}
            </Link>
            <details className="relative">
              <summary className="flex h-10 w-10 cursor-pointer list-none items-center justify-center rounded-full bg-pls-ink text-sm font-bold text-white" title={user.name}>{initials || "U"}</summary>
              <div className="absolute right-0 mt-2 w-64 rounded-2xl border border-stone-200 bg-white p-3 shadow-xl">
                <div className="text-sm font-bold">{user.name}</div>
                <div className="text-xs text-stone-500">{user.email}</div>
                <div className="mt-1 text-xs text-stone-500">{ROLE_LABEL[user.roleCode]}{user.verifierPosition ? ` · Verifier ${user.verifierPosition}` : ""}</div>
                <div className="mt-3 flex gap-2">
                  <Link href="/account/password" className="btn-secondary">Password</Link>
                  <form action={logoutAction}><button className="btn-primary">Sign out</button></form>
                </div>
              </div>
            </details>
          </div>
          <div className="pb-3"><Nav items={items} /></div>
        </div>
      </header>
      <main className="mx-auto max-w-[1600px] px-4 py-6 md:px-8 md:py-8">{children}</main>
      <footer className="mx-auto max-w-[1600px] px-4 pb-8 text-xs text-stone-400 md:px-8">PLS Smart Commercial Control · Parshwanath Life Science</footer>
    </div>
  );
}
