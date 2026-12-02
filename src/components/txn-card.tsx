import Link from "next/link";
import { TxnBadge } from "./badges";
import type { Tone } from "@/lib/server/queries";

export const TONE_STYLE: Record<Tone, { bg: string; dot: string; label: string; text: string }> = {
  red: { bg: "bg-red-50", dot: "bg-pls-red", label: "Critical mismatch", text: "text-pls-red" },
  orange: { bg: "bg-orange-50", dot: "bg-orange-500", label: "Mismatch", text: "text-orange-700" },
  yellow: { bg: "bg-yellow-50", dot: "bg-yellow-400", label: "Review / missing info", text: "text-yellow-800" },
  blue: { bg: "bg-blue-50", dot: "bg-blue-500", label: "Additional info", text: "text-blue-700" },
  green: { bg: "bg-emerald-50", dot: "bg-emerald-500", label: "All matched", text: "text-emerald-700" },
  none: { bg: "bg-stone-50", dot: "bg-stone-300", label: "Not reconciled", text: "text-stone-500" },
};

export interface TxnCardData {
  id: string;
  txnNumber: string;
  title: string;
  status: string;
  customer: string | null;
  assignee: string | null;
  updatedAt: Date;
  docs: string[];
  tone: Tone;
  open: number;
  critical: number;
  stale: boolean;
  products: string[];
}

const STAGES: Array<[string, string]> = [["RFQ", "RFQ"], ["QUOTATION", "Quote"], ["PO", "PO"], ["SO", "SO"]];

/** A "pin": visual swatch (reconciliation colour + document progress) above the details. */
export function TxnCard({ t }: { t: TxnCardData }) {
  const tone = TONE_STYLE[t.tone];
  const tall = t.products.length > 1 || t.open > 3;
  return (
    <Link href={`/transactions/${t.id}`} className="group mb-5 block break-inside-avoid">
      <div className={`relative overflow-hidden rounded-2xl ${tone.bg} transition group-hover:shadow-[0_12px_32px_-12px_rgba(0,0,0,0.25)]`}>
        <div className={`flex flex-col justify-between p-5 ${tall ? "h-56" : "h-44"}`}>
          <div className="flex items-start justify-between">
            <span className={`inline-flex items-center gap-1.5 text-xs font-bold ${tone.text}`}><span className={`h-2.5 w-2.5 rounded-full ${tone.dot}`} />{tone.label}</span>
            {t.stale && <span className="rounded-full bg-white/80 px-2 py-0.5 text-[10px] font-bold text-yellow-800">RE-RUN</span>}
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {STAGES.map(([code, label]) => {
              const has = t.docs.includes(code);
              return (
                <div key={code} className={`flex h-14 items-end rounded-lg p-1.5 text-[11px] font-bold ${has ? "bg-pls-ink text-white" : "border border-dashed border-stone-300 text-stone-400"}`}>{label}</div>
              );
            })}
          </div>
        </div>
        <div className="absolute inset-x-0 bottom-0 translate-y-full bg-pls-ink/90 px-5 py-2 text-xs font-semibold text-white transition group-hover:translate-y-0">Open workspace →</div>
      </div>
      <div className="px-1 pt-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-extrabold text-pls-ink">{t.txnNumber}</span>
          <TxnBadge status={t.status} />
        </div>
        <div className="mt-0.5 line-clamp-2 text-sm text-stone-600">{t.title}</div>
        {t.products.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{t.products.slice(0, 3).map((p) => <span key={p} className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] text-stone-600">{p}</span>)}</div>}
        <div className="mt-1.5 flex items-center justify-between text-xs text-stone-500">
          <span className="truncate">{t.customer ?? "No customer"}</span>
          {t.open > 0 ? <span className={t.critical ? "font-bold text-pls-red" : "font-semibold"}>{t.open} open{t.critical ? ` · ${t.critical} critical` : ""}</span> : null}
        </div>
      </div>
    </Link>
  );
}

export function ToneFilter({ current, base }: { current?: string; base: string }) {
  const tones: Tone[] = ["red", "orange", "yellow", "blue", "green", "none"];
  const sep = base.includes("?") ? "&" : "?";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Link href={base} className={`pill border ${!current ? "border-pls-ink bg-pls-ink text-white" : "border-stone-200 text-stone-600 hover:border-stone-900"}`}>All</Link>
      {tones.map((t) => (
        <Link key={t} href={`${base}${sep}tone=${t}`} title={TONE_STYLE[t].label}
          className={`pill gap-2 border ${current === t ? "border-pls-ink" : "border-stone-200 hover:border-stone-900"}`}>
          <span className={`h-3.5 w-3.5 rounded-full ${TONE_STYLE[t].dot}`} /><span className="text-stone-700">{TONE_STYLE[t].label}</span>
        </Link>
      ))}
    </div>
  );
}
