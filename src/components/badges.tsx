const RECON: Record<string, { cls: string; label: string }> = {
  MATCH: { cls: "bg-emerald-100 text-emerald-800 ring-emerald-300", label: "Match" },
  CRITICAL_MISMATCH: { cls: "bg-red-100 text-red-800 ring-red-300", label: "Critical mismatch" },
  MISMATCH: { cls: "bg-orange-100 text-orange-800 ring-orange-300", label: "Mismatch" },
  MISSING_INFORMATION: { cls: "bg-yellow-100 text-yellow-800 ring-yellow-300", label: "Missing information" },
  NEEDS_HUMAN_REVIEW: { cls: "bg-yellow-100 text-yellow-800 ring-yellow-300", label: "Needs human review" },
  ADDITIONAL_CONDITION: { cls: "bg-blue-100 text-blue-800 ring-blue-300", label: "Additional condition" },
  SEMANTICALLY_EQUIVALENT: { cls: "bg-blue-100 text-blue-800 ring-blue-300", label: "Semantically equivalent" },
  NOT_APPLICABLE: { cls: "bg-slate-100 text-slate-600 ring-slate-300", label: "N/A" },
};

export const RECON_ROW_BG: Record<string, string> = {
  MATCH: "bg-emerald-50/60",
  CRITICAL_MISMATCH: "bg-red-50",
  MISMATCH: "bg-orange-50",
  MISSING_INFORMATION: "bg-yellow-50",
  NEEDS_HUMAN_REVIEW: "bg-yellow-50",
  ADDITIONAL_CONDITION: "bg-blue-50",
  SEMANTICALLY_EQUIVALENT: "bg-blue-50",
  NOT_APPLICABLE: "",
};

function Pill({ cls, children }: { cls: string; children: React.ReactNode }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${cls}`}>{children}</span>;
}

export function ReconBadge({ status }: { status: string }) {
  const s = RECON[status] ?? RECON.NOT_APPLICABLE;
  return <Pill cls={s.cls}>{s.label}</Pill>;
}

const RISK: Record<string, string> = {
  CRITICAL: "bg-red-600 text-white ring-red-600",
  HIGH: "bg-orange-500 text-white ring-orange-500",
  MEDIUM: "bg-yellow-400 text-yellow-950 ring-yellow-400",
  LOW: "bg-slate-200 text-slate-700 ring-slate-300",
  NONE: "bg-emerald-100 text-emerald-800 ring-emerald-200",
};
export function RiskBadge({ risk }: { risk: string }) {
  return <Pill cls={RISK[risk] ?? RISK.LOW}>{risk}</Pill>;
}

const TXN: Record<string, string> = {
  RFQ_RECEIVED: "bg-sky-100 text-sky-800 ring-sky-300",
  QUOTATION_IN_PREPARATION: "bg-indigo-100 text-indigo-800 ring-indigo-300",
  QUOTATION_SENT: "bg-indigo-100 text-indigo-800 ring-indigo-300",
  PO_RECEIVED: "bg-violet-100 text-violet-800 ring-violet-300",
  SO_IN_PREPARATION: "bg-amber-100 text-amber-800 ring-amber-300",
  UNDER_VERIFICATION: "bg-yellow-100 text-yellow-800 ring-yellow-300",
  FINAL_APPROVED: "bg-emerald-600 text-white ring-emerald-600",
  REJECTED: "bg-red-100 text-red-800 ring-red-300",
  CANCELLED: "bg-slate-200 text-slate-600 ring-slate-300",
};
export function TxnBadge({ status }: { status: string }) {
  return <Pill cls={TXN[status] ?? TXN.CANCELLED}>{status.replace(/_/g, " ")}</Pill>;
}

const EXTRACT: Record<string, string> = {
  PENDING: "bg-slate-100 text-slate-700 ring-slate-300",
  TEXT_EXTRACTED: "bg-slate-100 text-slate-700 ring-slate-300",
  AI_PROCESSING: "bg-sky-100 text-sky-800 ring-sky-300",
  EXTRACTED: "bg-emerald-100 text-emerald-800 ring-emerald-300",
  NEEDS_REVIEW: "bg-yellow-100 text-yellow-800 ring-yellow-300",
  VERIFIED: "bg-emerald-600 text-white ring-emerald-600",
  FAILED: "bg-red-100 text-red-800 ring-red-300",
  NOT_CONFIGURED: "bg-yellow-100 text-yellow-800 ring-yellow-300",
};
export function ExtractionBadge({ status }: { status: string }) {
  return <Pill cls={EXTRACT[status] ?? EXTRACT.PENDING}>{status.replace(/_/g, " ")}</Pill>;
}

export function GenericBadge({ children, tone = "slate" }: { children: React.ReactNode; tone?: "slate" | "green" | "red" | "yellow" | "blue" | "orange" }) {
  const t = { slate: "bg-slate-100 text-slate-700 ring-slate-300", green: "bg-emerald-100 text-emerald-800 ring-emerald-300", red: "bg-red-100 text-red-800 ring-red-300", yellow: "bg-yellow-100 text-yellow-800 ring-yellow-300", blue: "bg-blue-100 text-blue-800 ring-blue-300", orange: "bg-orange-100 text-orange-800 ring-orange-300" }[tone];
  return <Pill cls={t}>{children}</Pill>;
}

export function ConfidenceTag({ confidence, needsReview }: { confidence: number | null; needsReview: boolean }) {
  if (confidence === null) return null;
  const pct = Math.round(confidence * 100);
  return <span className={`text-xs font-medium ${needsReview ? "rounded bg-yellow-200 px-1 text-yellow-900" : pct >= 95 ? "text-emerald-700" : "text-slate-500"}`}>{needsReview ? "⚠ " : ""}{pct}%</span>;
}
