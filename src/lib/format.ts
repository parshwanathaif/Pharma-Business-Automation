export function fmtDate(d: Date | string | null | undefined) {
  if (!d) return "—";
  const x = typeof d === "string" ? new Date(d) : d;
  return x.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}
export function fmtDateTime(d: Date | string | null | undefined) {
  if (!d) return "—";
  const x = typeof d === "string" ? new Date(d) : d;
  return x.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Kolkata" }) + " IST";
}
export function fmtMoney(n: number | string | null | undefined, currency?: string | null) {
  if (n === null || n === undefined) return "—";
  const v = typeof n === "string" ? Number(n) : n;
  return `${currency ?? ""} ${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim();
}
export const STAGE_LABEL: Record<string, string> = {
  RFQ_VS_QUOTATION: "RFQ vs Quotation",
  QUOTATION_VS_PO: "Quotation vs PO",
  PO_VS_SO: "PO vs Sales Order",
  REVISION_DIFF: "Revision comparison",
};
