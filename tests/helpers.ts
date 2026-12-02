import type { DocSnapshot, FieldValue } from "../src/lib/recon/types";

type Simple = string | number | FieldValue | null;

function fv(v: Simple): FieldValue {
  if (v === null) return { text: null, missing: true };
  if (typeof v === "number") return { text: String(v), number: v, confidence: 0.99, page: 1 };
  if (typeof v === "string") return { text: v, confidence: 0.99, page: 1 };
  return { confidence: 0.99, page: 1, ...v };
}

export function doc(
  typeCode: string,
  header: Record<string, Simple>,
  lines: Array<Record<string, Simple>> = [],
  label?: string,
): DocSnapshot {
  return {
    versionId: `${typeCode}-v`,
    typeCode,
    label: label ?? typeCode,
    header: Object.fromEntries(Object.entries(header).map(([k, v]) => [k, fv(v)])),
    lines: lines.map((l, i) => ({ lineNo: i + 1, fields: Object.fromEntries(Object.entries(l).map(([k, v]) => [k, fv(v)])) })),
  };
}

export const qty = (n: number, unit: string): FieldValue => ({ text: `${n} ${unit}`, number: n, unit, confidence: 0.99, page: 1 });
export const rate = (n: number, currency: string, unit: string): FieldValue => ({ text: `${currency} ${n}/${unit}`, number: n, currency, unit, confidence: 0.99, page: 1 });
