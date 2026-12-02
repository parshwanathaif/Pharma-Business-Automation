/**
 * PLS Master Reconciliation Engine.
 *
 * Pure and deterministic: given two document snapshots (left = basis, e.g. the
 * Quotation; right = the responding document, e.g. the PO) it returns one
 * ResultRow per compared parameter. Principles:
 *
 *  - Exact commercial matching unless an administrator-approved tolerance
 *    exists for that parameter.
 *  - Missing / unreadable / low-confidence values are never a MATCH.
 *  - Currencies are never converted.
 *  - Product quantity and packaging quantity are compared separately.
 *  - Free-text equivalence is at most SEMANTICALLY_EQUIVALENT (which still
 *    needs human confirmation) - the engine never silently approves a
 *    difference.
 */

import { FIELD_DEFS, FIELD_MAP, LINE_FIELDS, HEADER_FIELDS, type FieldDef, type Criticality } from "../domain/fields";
import {
  convert, describePaymentTerms, fmtNum, isValidCas, normAddress, normCas, normCurrency, normExact, normParty,
  normText, parseChargeTerm, parseDate, parseDuration, parseGrades, parseIncoterm, parseNumber, parsePaymentTerms,
  parseUnit, productKey, round,
} from "./normalize";
import type {
  DocSnapshot, EngineOptions, FieldValue, LineSnapshot, ReconStage, ReconStatus, ReconSummary, ResultRow, RiskLevel,
  Tolerance,
} from "./types";

export const ENGINE_VERSION = "1.0.0";
const DEFAULT_MIN_CONFIDENCE = 0.8;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const RISK_BY_CRIT: Record<Criticality, RiskLevel> = { critical: "CRITICAL", high: "HIGH", medium: "MEDIUM", low: "LOW" };

function present(v: FieldValue | undefined): v is FieldValue {
  return !!v && !v.missing && ((v.text !== null && v.text !== undefined && v.text.trim() !== "") || (v.number !== null && v.number !== undefined));
}

function show(v: FieldValue | undefined): string | null {
  if (!present(v)) return null;
  if (v.text && v.text.trim()) return v.text.trim();
  const parts = [v.currency, v.number !== null && v.number !== undefined ? fmtNum(v.number, 6) : null, v.unit].filter(Boolean);
  return parts.join(" ");
}

function src(doc: DocSnapshot, v: FieldValue | undefined): string | null {
  if (!v) return doc.label;
  const bits = [doc.label];
  if (v.page) bits.push(`p.${v.page}`);
  if (v.location) bits.push(v.location);
  return bits.join(", ");
}

function lowConfidence(v: FieldValue | undefined, min: number): boolean {
  if (!v) return false;
  return v.needsReview === true || (v.confidence !== null && v.confidence !== undefined && v.confidence < min);
}

function num(v: FieldValue | undefined): number | null {
  if (!v) return null;
  if (v.number !== null && v.number !== undefined) return v.number;
  return parseNumber(v.text);
}

function stageRequires(def: FieldDef, rightType: string): boolean {
  return !!def.requiredFrom?.includes(rightType as "QUOTATION" | "PO" | "SO");
}

interface Ctx {
  left: DocSnapshot;
  right: DocSnapshot;
  stage: ReconStage;
  opts: Required<Pick<EngineOptions, "minConfidence">> & EngineOptions;
}

function base(def: FieldDef, ctx: Ctx, l: FieldValue | undefined, r: FieldValue | undefined, lineNo: number | null): ResultRow {
  return {
    parameter: def.key,
    parameterLabel: def.label,
    section: def.section,
    lineNo,
    leftValue: show(l),
    rightValue: show(r),
    status: "MATCH",
    difference: null,
    financialImpact: null,
    impactCurrency: null,
    risk: "NONE",
    leftSource: present(l) ? src(ctx.left, l) : null,
    rightSource: present(r) ? src(ctx.right, r) : null,
    suggestedAction: null,
    explanation: null,
    method: "RULE",
  };
}

function findTolerance(ctx: Ctx, key: string): Tolerance | undefined {
  return ctx.opts.tolerances?.find((t) => t.parameter === key && t.value > 0);
}

function withinTolerance(t: Tolerance | undefined, a: number, b: number): boolean {
  if (!t) return false;
  const diff = Math.abs(b - a);
  if (t.kind === "ABSOLUTE") return diff <= t.value + 1e-9;
  if (a === 0) return diff === 0;
  return (diff / Math.abs(a)) * 100 <= t.value + 1e-9;
}

const RIGHT_NAME: Record<string, string> = { RFQ: "RFQ", QUOTATION: "Quotation", PO: "PO", SO: "Sales Order" };
const nm = (t: string) => RIGHT_NAME[t] ?? t;

function actionFor(row: ResultRow, ctx: Ctx): string {
  const L = nm(ctx.left.typeCode);
  const R = nm(ctx.right.typeCode);
  switch (row.status) {
    case "CRITICAL_MISMATCH":
      return `Stop. Do not proceed until the ${row.parameterLabel.toLowerCase()} is confirmed in writing with the customer; issue a revised ${ctx.right.typeCode === "SO" ? "Sales Order" : ctx.right.typeCode === "QUOTATION" ? "quotation" : "quotation or request a PO amendment"}.`;
    case "MISMATCH":
      if (ctx.right.typeCode === "SO") return `Correct the Sales Order to match the PO (${row.parameterLabel}) or obtain a PO amendment.`;
      if (ctx.right.typeCode === "QUOTATION") return `Confirm the deviation from the RFQ (${row.parameterLabel}) is intentional and communicated to the customer.`;
      return `Request a PO amendment from the customer or obtain written acceptance of the ${R} ${row.parameterLabel.toLowerCase()} before preparing the Sales Order.`;
    case "MISSING_INFORMATION":
      return row.leftValue
        ? `${row.parameterLabel} is stated in the ${L} but absent in the ${R}; obtain written confirmation that the ${L} term applies.`
        : `${row.parameterLabel} is not specified; obtain it before approval.`;
    case "ADDITIONAL_CONDITION":
      return `${R} introduces a ${row.parameterLabel.toLowerCase()} not present in the ${L}; review commercial / quality impact and accept or reject explicitly.`;
    case "SEMANTICALLY_EQUIVALENT":
      return `Wording differs but appears equivalent; verifier must confirm.`;
    case "NEEDS_HUMAN_REVIEW":
      return `Verify manually against the original documents.`;
    default:
      return "";
  }
}

function finalise(row: ResultRow, def: FieldDef, ctx: Ctx): ResultRow {
  if (row.risk === "NONE") {
    switch (row.status) {
      case "CRITICAL_MISMATCH": row.risk = "CRITICAL"; break;
      case "MISMATCH": row.risk = def.criticality === "critical" ? "CRITICAL" : RISK_BY_CRIT[def.criticality] === "LOW" ? "MEDIUM" : RISK_BY_CRIT[def.criticality]; break;
      case "MISSING_INFORMATION": row.risk = def.criticality === "critical" || def.criticality === "high" ? "HIGH" : "MEDIUM"; break;
      case "ADDITIONAL_CONDITION": row.risk = def.criticality === "high" || def.criticality === "critical" ? "MEDIUM" : "LOW"; break;
      case "NEEDS_HUMAN_REVIEW": row.risk = def.criticality === "critical" ? "HIGH" : "MEDIUM"; break;
      case "SEMANTICALLY_EQUIVALENT": row.risk = "LOW"; break;
      default: row.risk = "NONE";
    }
  }
  if (row.status !== "MATCH" && row.status !== "NOT_APPLICABLE" && !row.suggestedAction) row.suggestedAction = actionFor(row, ctx);
  return row;
}

// ---------------------------------------------------------------------------
// per-kind comparators. Both sides are present when these run.
// ---------------------------------------------------------------------------

type Cmp = (row: ResultRow, l: FieldValue, r: FieldValue, ctx: Ctx, def: FieldDef, line?: { l?: LineSnapshot; r?: LineSnapshot }) => void;

const cmpText: Cmp = (row, l, r) => {
  if (normText(show(l)) === normText(show(r))) { row.status = "MATCH"; return; }
  row.status = "NEEDS_HUMAN_REVIEW";
  row.difference = "Wording differs";
  row.explanation = "Free-text values differ; rule engine cannot confirm equivalence.";
};

const cmpCondition: Cmp = (row, l, r) => {
  const a = normText(show(l));
  const b = normText(show(r));
  if (a === b) { row.status = "MATCH"; return; }
  row.status = "NEEDS_HUMAN_REVIEW";
  row.difference = "Condition wording differs";
  row.explanation = "Contractual condition text differs; may be equivalent or may change obligations.";
};

const cmpParty: Cmp = (row, l, r) => {
  const a = normParty(show(l));
  const b = normParty(show(r));
  if (show(l)!.trim().toLowerCase() === show(r)!.trim().toLowerCase()) { row.status = "MATCH"; return; }
  if (a && a === b) {
    row.status = "SEMANTICALLY_EQUIVALENT";
    row.difference = "Same party; legal-suffix / punctuation differs";
    return;
  }
  row.status = "MISMATCH";
  row.risk = "HIGH";
  row.difference = "Party name differs";
};

const cmpAddress: Cmp = (row, l, r) => {
  const a = normAddress(show(l));
  const b = normAddress(show(r));
  if (a === b) { row.status = "MATCH"; return; }
  // pincode check - a different pincode is a real mismatch
  const pa = show(l)!.match(/\b\d{6}\b/)?.[0];
  const pb = show(r)!.match(/\b\d{6}\b/)?.[0];
  if (pa && pb && pa !== pb) {
    row.status = "MISMATCH";
    row.difference = `PIN code differs (${pa} vs ${pb})`;
    return;
  }
  row.status = "NEEDS_HUMAN_REVIEW";
  row.difference = "Address wording differs";
};

const cmpExact: Cmp = (row, l, r, _ctx, def) => {
  if (def.key === "casNumber") {
    const a = normCas(show(l));
    const b = normCas(show(r));
    if (!a || !b) { row.status = "NEEDS_HUMAN_REVIEW"; row.difference = "CAS number not in a recognisable format"; return; }
    if (a === b) {
      row.status = "MATCH";
      if (!isValidCas(a)) { row.status = "NEEDS_HUMAN_REVIEW"; row.difference = `CAS ${a} fails check-digit validation`; }
      return;
    }
    row.status = "CRITICAL_MISMATCH";
    row.difference = `CAS number differs (${a} vs ${b}) - different substance`;
    return;
  }
  if (normExact(show(l)) === normExact(show(r))) { row.status = "MATCH"; return; }
  row.status = "MISMATCH";
  row.difference = `${def.label} differs`;
};

const cmpReference: Cmp = (row, _l, r, ctx) => {
  // The responding document should reference the basis document number.
  const basisNo = show(ctx.left.header.documentNumber);
  if (!basisNo) { row.status = "NOT_APPLICABLE"; return; }
  const ref = normExact(show(r));
  if (ref.includes(normExact(basisNo))) { row.status = "MATCH"; row.leftValue = basisNo; return; }
  row.status = "NEEDS_HUMAN_REVIEW";
  row.leftValue = basisNo;
  row.difference = `${nm(ctx.right.typeCode)} references "${show(r)}", not ${nm(ctx.left.typeCode)} ${basisNo}`;
  row.explanation = "Confirm the correct basis document version was selected.";
};

const cmpProduct: Cmp = (row, l, r, ctx) => {
  const a = normText(show(l));
  const b = normText(show(r));
  if (a === b) { row.status = "MATCH"; return; }
  const ka = productKey(show(l));
  const kb = productKey(show(r));
  if (ka && ka === kb) {
    // product identity same; grade words differ - grade comparator decides
    row.status = "SEMANTICALLY_EQUIVALENT";
    row.difference = "Same product; name wording / grade words differ (see Grade)";
    return;
  }
  const syn = ctx.opts.productSynonyms?.find((g) => g.some((s) => productKey(s) === ka) && g.some((s) => productKey(s) === kb));
  if (syn) {
    row.status = "SEMANTICALLY_EQUIVALENT";
    row.difference = "Different name, same product per Product Master synonyms";
    return;
  }
  row.status = "CRITICAL_MISMATCH";
  row.difference = "Product differs";
};

const cmpGrade: Cmp = (row, l, r) => {
  const a = parseGrades(show(l));
  const b = parseGrades(show(r));
  if (!a || !b) {
    if (normText(show(l)) === normText(show(r))) { row.status = "MATCH"; return; }
    row.status = "NEEDS_HUMAN_REVIEW";
    row.difference = "Grade not recognised; verify manually";
    return;
  }
  if (a.join("/") === b.join("/")) { row.status = "MATCH"; return; }
  const overlap = a.filter((g) => b.includes(g));
  row.status = "CRITICAL_MISMATCH";
  row.difference = overlap.length
    ? `Grade differs - ${a.join("/")} vs ${b.join("/")} (only ${overlap.join("/")} common)`
    : `Grade differs - ${a.join("/")} vs ${b.join("/")}`;
};

function qtyWithUnit(v: FieldValue): { qty: number | null; unit: ReturnType<typeof parseUnit> } {
  const qty = num(v);
  let unit = parseUnit(v.unit);
  if (!unit && v.text) {
    const m = v.text.replace(/,/g, "").match(/[\d.]+\s*([a-zA-Z.]+(?:\s[a-zA-Z]+)?)/);
    if (m) unit = parseUnit(m[1]);
  }
  return { qty, unit };
}

/** rate per base unit of the given line's pricing unit (or quantity unit). */
function ratePerUnit(rate: FieldValue | undefined, qtyUnit: ReturnType<typeof parseUnit>) {
  if (!rate) return null;
  const val = num(rate);
  if (val === null) return null;
  const ru = parseUnit(rate.unit) ?? qtyUnit;
  return { val, unit: ru, currency: normCurrency(rate.currency ?? rate.text ?? "") };
}

const cmpQuantity: Cmp = (row, l, r, ctx, def, line) => {
  const A = qtyWithUnit(l);
  const B = qtyWithUnit(r);
  if (A.qty === null || B.qty === null) { row.status = "NEEDS_HUMAN_REVIEW"; row.difference = "Quantity not numeric"; return; }
  if (!A.unit || !B.unit) {
    if (A.qty === B.qty && normText(l.unit) === normText(r.unit)) { row.status = "MATCH"; return; }
    row.status = "NEEDS_HUMAN_REVIEW";
    row.difference = "Unit of measurement missing or not recognised";
    return;
  }
  if (A.unit.dimension === "package" || B.unit.dimension === "package") {
    if (A.unit.code !== B.unit.code) {
      row.status = "NEEDS_HUMAN_REVIEW";
      row.difference = `Product quantity expressed as packaging (${A.unit.code} vs ${B.unit.code}); cannot convert without pack size`;
      return;
    }
  }
  if (A.unit.dimension !== B.unit.dimension) {
    row.status = "NEEDS_HUMAN_REVIEW";
    row.difference = `Units not comparable (${A.unit.code} is ${A.unit.dimension}, ${B.unit.code} is ${B.unit.dimension}); density / pack size required`;
    return;
  }
  const bInA = convert(B.qty, B.unit, A.unit);
  if (bInA === null) { row.status = "NEEDS_HUMAN_REVIEW"; row.difference = "Units cannot be converted"; return; }
  const diff = round(bInA - A.qty);
  const unitNote = A.unit.code !== B.unit.code ? ` (${fmtNum(B.qty)} ${B.unit.code} = ${fmtNum(bInA)} ${A.unit.code})` : "";
  if (diff === 0) {
    row.status = "MATCH";
    if (unitNote) row.explanation = `Equal after unit normalisation${unitNote}; original units retained.`;
    return;
  }
  const tol = findTolerance(ctx, def.key);
  const R = nm(ctx.right.typeCode);
  const desc = `${fmtNum(Math.abs(diff))} ${A.unit.code} ${diff < 0 ? "less" : "more"} in ${R}${unitNote}`;
  if (withinTolerance(tol, A.qty, bInA)) {
    row.status = "MATCH";
    row.method = "RULE+TOLERANCE";
    row.difference = desc;
    row.explanation = `Within approved tolerance (${tol!.kind === "PERCENT" ? tol!.value + "%" : tol!.value}) - ${tol!.reason ?? "admin approved"}.`;
    return;
  }
  row.status = "MISMATCH";
  row.difference = desc;
  // financial impact = quantity delta x rate (rate from right side, else left)
  const rate = ratePerUnit(line?.r?.fields.rate, B.unit) ?? ratePerUnit(line?.l?.fields.rate, A.unit);
  if (rate && rate.unit) {
    const diffInRateUnit = convert(diff, A.unit, rate.unit);
    if (diffInRateUnit !== null) {
      row.financialImpact = round(diffInRateUnit * rate.val, 2);
      row.impactCurrency = rate.currency ?? normCurrency(show(ctx.right.header.currency) ?? show(ctx.left.header.currency));
    }
  }
};

const cmpPackageCount: Cmp = (row, l, r, ctx) => {
  const a = num(l);
  const b = num(r);
  const ua = parseUnit(l.unit)?.code ?? normText(l.unit).toUpperCase();
  const ub = parseUnit(r.unit)?.code ?? normText(r.unit).toUpperCase();
  if (a === null || b === null) { row.status = "NEEDS_HUMAN_REVIEW"; row.difference = "Package count not numeric"; return; }
  if (ua && ub && ua !== ub) {
    row.status = "MISMATCH";
    row.difference = `Packaging type differs (${ua} vs ${ub})`;
    return;
  }
  if (a === b) { row.status = "MATCH"; return; }
  row.status = "MISMATCH";
  row.difference = `${fmtNum(Math.abs(b - a))} ${ua || "packages"} ${b < a ? "fewer" : "more"} in ${nm(ctx.right.typeCode)} (packaging quantity, not product quantity)`;
};

const cmpRate: Cmp = (row, l, r, ctx, def, line) => {
  const ca = normCurrency(l.currency ?? l.text ?? "") ?? normCurrency(show(ctx.left.header.currency));
  const cb = normCurrency(r.currency ?? r.text ?? "") ?? normCurrency(show(ctx.right.header.currency));
  if (ca && cb && ca !== cb) {
    row.status = "CRITICAL_MISMATCH";
    row.difference = `Currency differs (${ca} vs ${cb}) - no exchange conversion applied`;
    return;
  }
  const va = num(l);
  const vb = num(r);
  if (va === null || vb === null) { row.status = "NEEDS_HUMAN_REVIEW"; row.difference = "Rate not numeric"; return; }
  const lq = line?.l ? qtyWithUnit(line.l.fields.quantity ?? { text: null }) : null;
  const rq = line?.r ? qtyWithUnit(line.r.fields.quantity ?? { text: null }) : null;
  const ua = parseUnit(l.unit) ?? lq?.unit ?? null;
  const ub = parseUnit(r.unit) ?? rq?.unit ?? null;
  let vbInA = vb;
  let unitNote = "";
  if (ua && ub && ua.code !== ub.code) {
    // rate per MT vs per KG: price per 1 unit-of-A = vb * (A in B units)
    const oneAinB = convert(1, ua, ub);
    if (oneAinB === null) {
      row.status = "NEEDS_HUMAN_REVIEW";
      row.difference = `Pricing units not comparable (per ${ua.code} vs per ${ub.code})`;
      return;
    }
    vbInA = round(vb * oneAinB, 6);
    unitNote = ` (${fmtNum(vb)}/${ub.code} = ${fmtNum(vbInA)}/${ua.code})`;
  }
  const diff = round(vbInA - va, 6);
  const cur = ca ?? cb ?? "";
  if (diff === 0) { row.status = "MATCH"; if (unitNote) row.explanation = `Equal after unit normalisation${unitNote}.`; return; }
  const tol = findTolerance(ctx, def.key);
  const desc = `${cur} ${fmtNum(Math.abs(diff), 4)} per ${ua?.code ?? "unit"} ${diff < 0 ? "lower" : "higher"} in ${nm(ctx.right.typeCode)}${unitNote}`.trim();
  if (withinTolerance(tol, va, vbInA)) {
    row.status = "MATCH";
    row.method = "RULE+TOLERANCE";
    row.difference = desc;
    row.explanation = `Within approved tolerance - ${tol!.reason ?? "admin approved"}.`;
    return;
  }
  row.status = "MISMATCH";
  row.risk = "CRITICAL";
  row.difference = desc;
  // impact on the responding document's quantity
  const q = rq?.qty ?? lq?.qty ?? null;
  const qu = rq?.unit ?? lq?.unit ?? null;
  if (q !== null && qu && ua) {
    const qInA = convert(q, qu, ua);
    if (qInA !== null) {
      row.financialImpact = round(diff * qInA, 2);
      row.impactCurrency = cur || null;
    }
  }
};

const cmpMoney: Cmp = (row, l, r, ctx, def) => {
  const ca = normCurrency(l.currency ?? "") ?? normCurrency(show(ctx.left.header.currency));
  const cb = normCurrency(r.currency ?? "") ?? normCurrency(show(ctx.right.header.currency));
  if (ca && cb && ca !== cb) {
    row.status = "CRITICAL_MISMATCH";
    row.difference = `Currency differs (${ca} vs ${cb}) - not converted`;
    return;
  }
  const a = num(l);
  const b = num(r);
  if (a === null || b === null) { row.status = "NEEDS_HUMAN_REVIEW"; row.difference = "Amount not numeric"; return; }
  const diff = round(b - a, 2);
  if (diff === 0) { row.status = "MATCH"; return; }
  const tol = findTolerance(ctx, def.key);
  const desc = `${ca ?? cb ?? ""} ${fmtNum(Math.abs(diff), 2)} ${diff < 0 ? "lower" : "higher"} in ${nm(ctx.right.typeCode)}`.trim();
  if (withinTolerance(tol, a, b)) {
    row.status = "MATCH"; row.method = "RULE+TOLERANCE"; row.difference = desc;
    row.explanation = `Within approved tolerance - ${tol!.reason ?? "admin approved"}.`;
    return;
  }
  row.status = "MISMATCH";
  row.difference = desc;
  row.financialImpact = diff;
  row.impactCurrency = ca ?? cb ?? null;
};

const cmpPercent: Cmp = (row, l, r, ctx) => {
  const a = num(l);
  const b = num(r);
  if (a === null || b === null) { row.status = "NEEDS_HUMAN_REVIEW"; row.difference = "Percentage not numeric"; return; }
  if (a === b) { row.status = "MATCH"; return; }
  row.status = "MISMATCH";
  row.difference = `${fmtNum(a)}% vs ${fmtNum(b)}% (${fmtNum(Math.abs(b - a))} points ${b > a ? "higher" : "lower"} in ${nm(ctx.right.typeCode)})`;
};

const cmpCurrency: Cmp = (row, l, r) => {
  const a = normCurrency(show(l));
  const b = normCurrency(show(r));
  if (!a || !b) { row.status = "NEEDS_HUMAN_REVIEW"; row.difference = "Currency not recognised"; return; }
  if (a === b) { row.status = "MATCH"; return; }
  row.status = "CRITICAL_MISMATCH";
  row.difference = `Currency differs (${a} vs ${b}); exchange rates are never applied automatically`;
};

const cmpPayment: Cmp = (row, l, r, ctx) => {
  const a = parsePaymentTerms(show(l));
  const b = parsePaymentTerms(show(r));
  if (normText(show(l)) === normText(show(r))) { row.status = "MATCH"; return; }
  if (!a || !b) {
    row.status = "NEEDS_HUMAN_REVIEW";
    row.difference = "Payment terms could not be parsed with certainty";
    return;
  }
  const R = nm(ctx.right.typeCode);
  if (a.type !== b.type) {
    row.status = "MISMATCH";
    row.risk = "HIGH";
    row.difference = `Payment structure differs: ${describePaymentTerms(a)} vs ${describePaymentTerms(b)}`;
    return;
  }
  if (a.advancePercent !== b.advancePercent) {
    row.status = "MISMATCH";
    row.risk = "HIGH";
    row.difference = `Advance ${a.advancePercent ?? 0}% vs ${b.advancePercent ?? 0}%`;
    return;
  }
  if (a.creditDays !== b.creditDays) {
    row.status = "MISMATCH";
    row.risk = "HIGH";
    const d = (b.creditDays ?? 0) - (a.creditDays ?? 0);
    row.difference = `Credit ${a.creditDays ?? 0} days vs ${b.creditDays ?? 0} days (${Math.abs(d)} days ${d > 0 ? "longer" : "shorter"} in ${R})`;
    return;
  }
  if (a.basis && b.basis && a.basis !== b.basis) {
    row.status = "MISMATCH";
    row.difference = `Credit period counted from ${a.basis.toLowerCase()} vs ${b.basis.toLowerCase()}`;
    return;
  }
  if (!a.basis !== !b.basis) {
    row.status = "NEEDS_HUMAN_REVIEW";
    row.difference = `Same days; start event stated on one side only (${a.basis ?? "unspecified"} vs ${b.basis ?? "unspecified"})`;
    return;
  }
  row.status = "SEMANTICALLY_EQUIVALENT";
  row.difference = `Wording differs; both parse as ${describePaymentTerms(a)}`;
};

const cmpDays: Cmp = (row, l, r, ctx, def) => {
  const a = parseDuration(show(l));
  const b = parseDuration(show(r));
  if (normText(show(l)) === normText(show(r))) { row.status = "MATCH"; return; }
  if (!a || !b) { row.status = "NEEDS_HUMAN_REVIEW"; row.difference = `${def.label} could not be parsed`; return; }
  const label = def.key === "deliveryPeriod" ? "DELIVERY CONDITION DIFFERENCE" : `${def.label} differs`;
  if (a.basis !== b.basis && (a.basis === "working" || b.basis === "working")) {
    row.status = "MISMATCH";
    row.difference = `${label}: working vs calendar days (${show(l)} vs ${show(r)})`;
    return;
  }
  if (a.days === b.days) {
    if (a.isRange || b.isRange) { row.status = "NEEDS_HUMAN_REVIEW"; row.difference = "Range vs fixed period"; return; }
    row.status = "SEMANTICALLY_EQUIVALENT";
    row.difference = `Both ${a.days} days; wording differs`;
    return;
  }
  const d = b.days - a.days;
  row.status = "MISMATCH";
  row.difference = `${label}: ${a.days} days vs ${b.days} days (${Math.abs(d)} days ${d > 0 ? "longer" : "shorter"} in ${nm(ctx.right.typeCode)})`;
};

const cmpFreight: Cmp = (row, l, r, ctx, def) => {
  const a = parseChargeTerm(show(l));
  const b = parseChargeTerm(show(r));
  if (normText(show(l)) === normText(show(r))) { row.status = "MATCH"; return; }
  if (!a || !b) { row.status = "NEEDS_HUMAN_REVIEW"; row.difference = `${def.label} terms not recognised`; return; }
  if (a.term !== b.term) {
    row.status = "MISMATCH";
    row.risk = "HIGH";
    row.difference = `COMMERCIAL MISMATCH - ${def.label.toLowerCase()} ${a.term.replace(/_/g, " ").toLowerCase()} vs ${b.term.replace(/_/g, " ").toLowerCase()} in ${nm(ctx.right.typeCode)}`;
    return;
  }
  if (a.amount !== null && b.amount !== null && a.amount !== b.amount) {
    row.status = "MISMATCH";
    row.difference = `${def.label} amount ${fmtNum(a.amount, 2)} vs ${fmtNum(b.amount, 2)}`;
    return;
  }
  row.status = "SEMANTICALLY_EQUIVALENT";
  row.difference = `Both ${a.term.replace(/_/g, " ").toLowerCase()}; wording differs`;
};

const cmpIncoterm: Cmp = (row, l, r) => {
  const a = parseIncoterm(show(l));
  const b = parseIncoterm(show(r));
  if (!a || !b) { cmpText(row, l, r, {} as Ctx, FIELD_MAP.incoterms); return; }
  if (a.code !== b.code) { row.status = "MISMATCH"; row.risk = "HIGH"; row.difference = `Incoterm ${a.code} vs ${b.code}`; return; }
  if (a.place && b.place && a.place !== b.place) { row.status = "MISMATCH"; row.difference = `Named place differs (${a.place} vs ${b.place})`; return; }
  row.status = "MATCH";
};

const COMPARATORS: Record<string, Cmp | null> = {
  identity: null,
  text: cmpText,
  condition: cmpCondition,
  party: cmpParty,
  address: cmpAddress,
  exact: cmpExact,
  reference: cmpReference,
  product: cmpProduct,
  grade: cmpGrade,
  quantity: cmpQuantity,
  packageCount: cmpPackageCount,
  rate: cmpRate,
  money: cmpMoney,
  percent: cmpPercent,
  currency: cmpCurrency,
  paymentTerms: cmpPayment,
  days: cmpDays,
  freight: cmpFreight,
  incoterms: cmpIncoterm,
};

// ---------------------------------------------------------------------------
// field-level driver
// ---------------------------------------------------------------------------

function compareField(def: FieldDef, l: FieldValue | undefined, r: FieldValue | undefined, ctx: Ctx, lineNo: number | null, line?: { l?: LineSnapshot; r?: LineSnapshot }): ResultRow | null {
  const cmp = COMPARATORS[def.kind];
  if (cmp === null) return null; // identity fields are informational
  const row = base(def, ctx, l, r, lineNo);
  if (line?.r && line.l && line.r.lineNo !== line.l.lineNo) row.rightLineNo = line.r.lineNo;
  const lp = present(l);
  const rp = present(r);

  if (def.kind === "reference") {
    if (!rp) {
      if (ctx.stage === "RFQ_VS_QUOTATION" || ctx.stage === "REVISION_DIFF") return null;
      row.status = "MISSING_INFORMATION";
      row.leftValue = show(ctx.left.header.documentNumber);
      row.difference = `${nm(ctx.right.typeCode)} does not quote a reference to the ${nm(ctx.left.typeCode)}`;
      row.risk = "MEDIUM";
      return finalise(row, def, ctx);
    }
    cmp!(row, l ?? { text: null }, r!, ctx, def, line);
    if (lowConfidence(r, ctx.opts.minConfidence) && row.status === "MATCH") row.status = "NEEDS_HUMAN_REVIEW";
    return finalise(row, def, ctx);
  }

  if (!lp && !rp) {
    if (stageRequires(def, ctx.right.typeCode)) {
      row.status = "MISSING_INFORMATION";
      row.difference = `Not specified in either document`;
      return finalise(row, def, ctx);
    }
    return null; // nothing to compare - omit to keep the matrix readable
  }
  if (lp && !rp) {
    row.status = "MISSING_INFORMATION";
    row.difference = `Present in ${nm(ctx.left.typeCode)}, not specified in ${nm(ctx.right.typeCode)}`;
    if (def.kind === "product" || def.kind === "grade" || def.key === "casNumber") row.risk = def.kind === "product" ? "CRITICAL" : "HIGH";
    return finalise(row, def, ctx);
  }
  if (!lp && rp) {
    if (ctx.stage === "RFQ_VS_QUOTATION" && ["commercial", "conditions"].includes(def.section)) {
      // RFQs rarely state our commercial terms - informational, not a defect
      row.status = "ADDITIONAL_CONDITION";
      row.difference = `Specified in ${nm(ctx.right.typeCode)} only`;
      row.risk = def.kind === "condition" ? "LOW" : "LOW";
      return finalise(row, def, ctx);
    }
    row.status = def.section === "conditions" || def.kind === "condition" || def.section === "commercial" ? "ADDITIONAL_CONDITION" : "MISSING_INFORMATION";
    row.difference = row.status === "ADDITIONAL_CONDITION"
      ? `Introduced in ${nm(ctx.right.typeCode)}; not in ${nm(ctx.left.typeCode)}`
      : `Not specified in ${nm(ctx.left.typeCode)}`;
    return finalise(row, def, ctx);
  }

  cmp!(row, l!, r!, ctx, def, line);

  // A low-confidence / unreadable value is never a confirmed match.
  const lowL = lowConfidence(l, ctx.opts.minConfidence);
  const lowR = lowConfidence(r, ctx.opts.minConfidence);
  if ((lowL || lowR) && (row.status === "MATCH" || row.status === "SEMANTICALLY_EQUIVALENT")) {
    row.status = "NEEDS_HUMAN_REVIEW";
    row.explanation = `${row.explanation ? row.explanation + " " : ""}Low extraction confidence on ${[lowL && nm(ctx.left.typeCode), lowR && nm(ctx.right.typeCode)].filter(Boolean).join(" and ")} value - manual verification required.`;
    row.method = row.method;
  } else if (lowL || lowR) {
    row.explanation = `${row.explanation ? row.explanation + " " : ""}Note: low extraction confidence - confirm the values from the original document.`;
  }
  return finalise(row, def, ctx);
}

// ---------------------------------------------------------------------------
// line matching
// ---------------------------------------------------------------------------

export interface LinePair { l?: LineSnapshot; r?: LineSnapshot; matchedBy: "CAS" | "NAME" | "SYNONYM" | "POSITION" | "UNMATCHED" }

export function matchLines(left: LineSnapshot[], right: LineSnapshot[], synonyms: string[][] = []): LinePair[] {
  const pairs: LinePair[] = [];
  const usedR = new Set<number>();
  const canonical = (name: string | null) => {
    const k = productKey(name);
    const g = synonyms.findIndex((grp) => grp.some((s) => productKey(s) === k));
    return g >= 0 ? `syn:${g}` : k;
  };
  const passes: Array<[LinePair["matchedBy"], (l: LineSnapshot, r: LineSnapshot) => boolean]> = [
    ["CAS", (l, r) => { const a = normCas(show(l.fields.casNumber)); return !!a && a === normCas(show(r.fields.casNumber)); }],
    ["NAME", (l, r) => { const a = productKey(show(l.fields.productName)); return !!a && a === productKey(show(r.fields.productName)); }],
    ["SYNONYM", (l, r) => { const a = canonical(show(l.fields.productName)); return !!a && a.startsWith("syn:") && a === canonical(show(r.fields.productName)); }],
  ];
  const leftPending = [...left];
  for (const [by, pred] of passes) {
    for (const l of [...leftPending]) {
      const r = right.find((x) => !usedR.has(x.lineNo) && pred(l, x));
      if (r) {
        pairs.push({ l, r, matchedBy: by });
        usedR.add(r.lineNo);
        leftPending.splice(leftPending.indexOf(l), 1);
      }
    }
  }
  // single remaining line on each side -> pair by position, product comparator will flag a different product
  const rightPending = right.filter((r) => !usedR.has(r.lineNo));
  if (leftPending.length === 1 && rightPending.length === 1) {
    pairs.push({ l: leftPending[0], r: rightPending[0], matchedBy: "POSITION" });
  } else {
    for (const l of leftPending) pairs.push({ l, matchedBy: "UNMATCHED" });
    for (const r of rightPending) pairs.push({ r, matchedBy: "UNMATCHED" });
  }
  return pairs.sort((a, b) => (a.l?.lineNo ?? 1000 + (a.r?.lineNo ?? 0)) - (b.l?.lineNo ?? 1000 + (b.r?.lineNo ?? 0)));
}

// ---------------------------------------------------------------------------
// public API
// ---------------------------------------------------------------------------

export function reconcile(left: DocSnapshot, right: DocSnapshot, stage: ReconStage, options: EngineOptions = {}): ResultRow[] {
  const ctx: Ctx = { left, right, stage, opts: { minConfidence: options.minConfidence ?? DEFAULT_MIN_CONFIDENCE, ...options } };
  const rows: ResultRow[] = [];

  for (const def of HEADER_FIELDS) {
    const row = compareField(def, left.header[def.key], right.header[def.key], ctx, null);
    if (row) rows.push(row);
  }

  // Quotation validity vs PO date
  if (stage === "QUOTATION_VS_PO") {
    const qDate = parseDate(show(left.header.documentDate));
    const poDate = parseDate(show(right.header.documentDate));
    const validity = parseDuration(show(left.header.quotationValidity));
    if (qDate && poDate && validity && !validity.immediate) {
      const expiry = new Date(qDate.getTime() + validity.days * 86400000);
      const def = FIELD_MAP.quotationValidity;
      const row = base(def, ctx, left.header.quotationValidity, right.header.documentDate, null);
      row.parameter = "quotationValidity";
      row.parameterLabel = "Quotation validity vs PO date";
      row.rightValue = show(right.header.documentDate);
      if (poDate.getTime() > expiry.getTime()) {
        row.status = "MISMATCH";
        row.risk = "HIGH";
        row.difference = `PO dated ${poDate.toISOString().slice(0, 10)} after quotation expiry ${expiry.toISOString().slice(0, 10)}`;
        row.suggestedAction = "Quotation had expired when the PO was issued; re-confirm price and terms or issue a fresh quotation.";
      } else {
        row.status = "MATCH";
        row.explanation = `PO within validity (expires ${expiry.toISOString().slice(0, 10)})`;
      }
      rows.push(row);
    }
  }

  // line items
  const pairs = matchLines(left.lines, right.lines, options.productSynonyms);
  for (const p of pairs) {
    const lineNo = p.l?.lineNo ?? p.r!.lineNo;
    if (!p.l || !p.r) {
      const def = FIELD_MAP.productName;
      const row = base(def, ctx, p.l?.fields.productName, p.r?.fields.productName, lineNo);
      if (p.l) {
        row.status = "MISSING_INFORMATION";
        row.risk = "CRITICAL";
        row.difference = `Line ${p.l.lineNo} (${show(p.l.fields.productName) ?? "product"}) is not in the ${nm(right.typeCode)}`;
        row.suggestedAction = `Confirm whether the customer dropped this product; partial orders must be explicitly accepted.`;
      } else {
        row.status = right.typeCode === "SO" ? "CRITICAL_MISMATCH" : "ADDITIONAL_CONDITION";
        row.risk = right.typeCode === "SO" ? "CRITICAL" : "HIGH";
        row.difference = `${nm(right.typeCode)} line ${p.r!.lineNo} (${show(p.r!.fields.productName) ?? "product"}) has no counterpart in the ${nm(left.typeCode)}`;
        row.rightLineNo = p.r!.lineNo;
        row.suggestedAction = right.typeCode === "SO"
          ? "Remove the extra line from the Sales Order or obtain a PO amendment."
          : `Additional product not quoted; prepare a quotation for it before acceptance.`;
      }
      rows.push(row);
      continue;
    }
    for (const def of LINE_FIELDS) {
      const row = compareField(def, p.l.fields[def.key], p.r.fields[def.key], ctx, lineNo, p);
      if (row) {
        if (def.key === "productName" && p.matchedBy === "POSITION" && row.status === "CRITICAL_MISMATCH") {
          row.difference = `Product differs: "${row.leftValue}" vs "${row.rightValue}"`;
        }
        rows.push(row);
      }
    }
  }

  return rows;
}

const ISSUE: ReconStatus[] = ["MISMATCH", "CRITICAL_MISMATCH", "MISSING_INFORMATION", "ADDITIONAL_CONDITION", "SEMANTICALLY_EQUIVALENT", "NEEDS_HUMAN_REVIEW"];

export function isIssue(s: ReconStatus): boolean {
  return ISSUE.includes(s);
}

export function summarise(rows: ResultRow[]): ReconSummary {
  const byStatus = Object.fromEntries(
    ["MATCH", "MISMATCH", "CRITICAL_MISMATCH", "MISSING_INFORMATION", "ADDITIONAL_CONDITION", "SEMANTICALLY_EQUIVALENT", "NEEDS_HUMAN_REVIEW", "NOT_APPLICABLE"].map((s) => [s, 0]),
  ) as Record<ReconStatus, number>;
  const impact: Record<string, number> = {};
  for (const r of rows) {
    byStatus[r.status]++;
    if (r.financialImpact !== null && r.parameter !== "totalAmount" && r.parameter !== "lineAmount") {
      const c = r.impactCurrency ?? "UNKNOWN";
      impact[c] = round((impact[c] ?? 0) + r.financialImpact, 2);
    }
  }
  const critical = rows.filter((r) => r.status === "CRITICAL_MISMATCH" || r.risk === "CRITICAL" && isIssue(r.status)).length;
  const openIssues = rows.filter((r) => isIssue(r.status)).length;
  return {
    total: rows.length,
    byStatus,
    critical,
    openIssues,
    netFinancialImpact: impact,
    overall: critical > 0 ? "CRITICAL" : openIssues > 0 ? "ISSUES" : "CLEAN",
  };
}

export { FIELD_DEFS };
