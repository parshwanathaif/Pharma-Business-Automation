"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

export interface NavItem { href: string; label: string; icon: string }

export function Nav({ items }: { items: NavItem[] }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const active = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));
  return (
    <>
      <button className="fixed top-3 left-3 z-40 rounded-md bg-brand-800 px-2 py-1 text-white lg:hidden" onClick={() => setOpen(!open)} aria-label="Menu">☰</button>
      <aside className={`fixed inset-y-0 left-0 z-30 w-60 transform bg-brand-900 text-slate-200 transition lg:translate-x-0 ${open ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="border-b border-white/10 px-4 py-4">
          <div className="text-[10px] font-bold tracking-[0.18em] text-sky-300">PARSHWANATH LIFE SCIENCE</div>
          <div className="text-sm font-semibold text-white">PLS SMART COMMERCIAL CONTROL</div>
        </div>
        <nav className="h-[calc(100vh-4.5rem)] overflow-y-auto py-2">
          {items.map((i) => (
            <Link key={i.href} href={i.href} onClick={() => setOpen(false)}
              className={`mx-2 flex items-center gap-3 rounded-md px-3 py-2 text-sm ${active(i.href) ? "bg-white/15 font-semibold text-white" : "text-slate-300 hover:bg-white/5 hover:text-white"}`}>
              <span className="w-4 text-center opacity-80">{i.icon}</span>{i.label}
            </Link>
          ))}
        </nav>
      </aside>
    </>
  );
}
