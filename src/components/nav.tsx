"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

export interface NavItem { href: string; label: string; icon: string; more?: boolean }

/** Horizontal pill navigation; secondary pages live under "More". Scrolls sideways on phones. */
export function Nav({ items }: { items: NavItem[] }) {
  const path = usePathname();
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (ref.current) ref.current.open = false; }, [path]);
  const matches = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));
  const current = items.filter((i) => matches(i.href)).sort((a, b) => b.href.length - a.href.length)[0]?.href;
  const main = items.filter((i) => !i.more);
  const more = items.filter((i) => i.more);
  const pill = (active: boolean) => `pill ${active ? "bg-pls-ink text-white" : "text-stone-600 hover:bg-stone-100 hover:text-pls-ink"}`;
  return (
    <div className="flex items-center gap-1.5">
      <nav className="no-scrollbar -ml-4 flex min-w-0 flex-1 gap-1.5 overflow-x-auto pl-4">
        {main.map((i) => <Link key={i.href} href={i.href} className={pill(current === i.href)}>{i.label}</Link>)}
      </nav>
      {more.length > 0 && (
        <details ref={ref} className="relative shrink-0">
          <summary className={`${pill(more.some((m) => m.href === current))} cursor-pointer list-none`}>More ▾</summary>
          <div className="absolute right-0 z-40 mt-2 w-56 rounded-2xl border border-stone-200 bg-white p-2 shadow-xl">
            {more.map((i) => <Link key={i.href} href={i.href} className={`block rounded-xl px-3 py-2 text-sm font-semibold ${current === i.href ? "bg-pls-ink text-white" : "text-stone-700 hover:bg-stone-100"}`}>{i.label}</Link>)}
          </div>
        </details>
      )}
    </div>
  );
}
