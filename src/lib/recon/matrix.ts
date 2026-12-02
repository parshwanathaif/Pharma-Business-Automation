/**
 * Complete-transaction view (stage D): one row per parameter showing the RFQ,
 * Quotation, PO and Sales Order values side by side, with the worst status
 * found across the pairwise reconciliations.
 */
import { FIELD_DEFS, FIELD_MAP } from "../domain/fields";
import { normCas, productKey } from "./normalize";
import { matchLines } from "./engine";
import type { DocSnapshot, ReconStage, ReconStatus, ResultRow, RiskLevel } from "./types";

export const STATUS_SEVERITY: Record<ReconStatus, number> = {
  CRITICAL_MISMATCH: 7,
  MISMATCH: 6,
  MISSING_INFORMATION: 5,
  NEEDS_HUMAN_REVIEW: 4,
  ADDITIONAL_CONDITION: 3,
  SEMANTICALLY_EQUIVALENT: 2,
  MATCH: 1,
  NOT_APPLICABLE: 0,
};

const RISK_SEVERITY: Record<RiskLevel, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1, NONE: 0 };

export interface StageRows {
  stage: ReconStage;
  left: DocSnapshot;
  right: DocSnapshot;
  rows: ResultRow[];
}

export interface MatrixRow {
  key: string;
  parameter: string;
  parameterLabel: string;
  section: string;
  product: string | null;
  values: Partial<Record<"RFQ" | "QUOTATION" | "PO" | "SO", string | null>>;
  status: ReconStatus;
  risk: RiskLevel;
  differences: Array<{ stage: ReconStage; status: ReconStatus; difference: string | null; financialImpact: number | null; impactCurrency: string | null; suggestedAction: string | null; source: string | null }>;
}

type DocKey = "RFQ" | "QUOTATION" | "PO" | "SO";

/**
 * Groups product lines across all documents: two lines are the same product
 * when they share a CAS number, the same product identity, or the engine
 * paired them in a stage comparison.
 */
function groupLines(docs: Partial<Record<DocKey, DocSnapshot>>, stages: StageRows[]) {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    if (!parent.has(x)) parent.set(x, x);
    const p = parent.get(x)!;
    if (p === x) return x;
    const r = find(p);
    parent.set(x, r);
    return r;
  };
  const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra); };
  const byCas = new Map<string, string>();
  const byName = new Map<string, string>();
  const id = (doc: DocSnapshot, lineNo: number) => `${doc.versionId}:${lineNo}`;
  const label = new Map<string, string>();
  for (const doc of Object.values(docs)) {
    if (!doc) continue;
    for (const l of doc.lines) {
      const me = id(doc, l.lineNo);
      find(me);
      label.set(me, l.fields.productName?.text ?? `Line ${l.lineNo}`);
      const cas = normCas(l.fields.casNumber?.text);
      const nm = productKey(l.fields.productName?.text);
      if (cas) { if (byCas.has(cas)) union(byCas.get(cas)!, me); else byCas.set(cas, me); }
      if (nm) { if (byName.has(nm)) union(byName.get(nm)!, me); else byName.set(nm, me); }
    }
  }
  for (const st of stages) {
    for (const p of matchLines(st.left.lines, st.right.lines)) {
      if (p.l && p.r && p.matchedBy !== "POSITION") union(id(st.left, p.l.lineNo), id(st.right, p.r.lineNo));
    }
  }
  return {
    key: (doc: DocSnapshot, lineNo: number) => find(id(doc, lineNo)),
    label: (doc: DocSnapshot, lineNo: number) => label.get(find(id(doc, lineNo))) ?? `Line ${lineNo}`,
  };
}

export function buildMatrix(docs: Partial<Record<"RFQ" | "QUOTATION" | "PO" | "SO", DocSnapshot>>, stages: StageRows[]): MatrixRow[] {
  const rows = new Map<string, MatrixRow>();
  const order = FIELD_DEFS.map((f) => f.key);

  const ensure = (parameter: string, product: string | null, productLabel: string | null): MatrixRow => {
    const key = `${product ?? "_"}|${parameter}`;
    let row = rows.get(key);
    if (!row) {
      const def = FIELD_MAP[parameter];
      row = {
        key,
        parameter,
        parameterLabel: def?.label ?? parameter,
        section: def?.section ?? "general",
        product: productLabel,
        values: {},
        status: "NOT_APPLICABLE",
        risk: "NONE",
        differences: [],
      };
      rows.set(key, row);
    }
    return row;
  };

  // values from each document
  const groups = groupLines(docs, stages);
  for (const [type, doc] of Object.entries(docs) as Array<[DocKey, DocSnapshot]>) {
    if (!doc) continue;
    for (const [k, v] of Object.entries(doc.header)) {
      if (FIELD_MAP[k]?.kind === "identity" && k !== "documentNumber") continue;
      ensure(k, null, null).values[type] = v.missing ? null : v.text ?? (v.number !== null && v.number !== undefined ? `${v.currency ?? ""} ${v.number} ${v.unit ?? ""}`.trim() : null);
    }
    for (const line of doc.lines) {
      const pk = groups.key(doc, line.lineNo);
      const label = groups.label(doc, line.lineNo);
      for (const [k, v] of Object.entries(line.fields)) {
        const text = v.missing ? null : v.text ?? (v.number !== null && v.number !== undefined ? `${v.number}${v.unit ? " " + v.unit : ""}` : null);
        ensure(k, pk, label).values[type] = text;
      }
    }
  }

  // statuses from pairwise runs
  for (const st of stages) {
    for (const r of st.rows) {
      let pk: string | null = null;
      let plabel: string | null = null;
      if (r.lineNo !== null) {
        // lineNo refers to the left document, unless the line exists only on the right
        const onLeft = st.left.lines.some((l) => l.lineNo === r.lineNo) && !(r.rightLineNo === undefined && r.leftValue === null && r.rightValue !== null && r.parameter === "productName");
        const doc = onLeft ? st.left : st.right;
        const ln = onLeft ? r.lineNo : r.rightLineNo ?? r.lineNo;
        pk = groups.key(doc, ln);
        plabel = groups.label(doc, ln);
      }
      const row = ensure(r.parameter, pk, plabel);
      if (STATUS_SEVERITY[r.status] > STATUS_SEVERITY[row.status]) row.status = r.status;
      if (RISK_SEVERITY[r.risk] > RISK_SEVERITY[row.risk]) row.risk = r.risk;
      if (r.status !== "MATCH" && r.status !== "NOT_APPLICABLE") {
        row.differences.push({
          stage: st.stage,
          status: r.status,
          difference: r.difference,
          financialImpact: r.financialImpact,
          impactCurrency: r.impactCurrency,
          suggestedAction: r.suggestedAction,
          source: [r.leftSource, r.rightSource].filter(Boolean).join(" | ") || null,
        });
      }
    }
  }

  return [...rows.values()]
    .filter((r) => r.parameter !== "documentNumber" || Object.keys(r.values).length > 0)
    .sort((a, b) => {
      if ((a.product ?? "") !== (b.product ?? "")) return a.product === null ? -1 : b.product === null ? 1 : a.product.localeCompare(b.product);
      return order.indexOf(a.parameter) - order.indexOf(b.parameter);
    });
}
