/**
 * Deterministic normalisers used by the reconciliation engine.
 * Nothing here guesses: when a value cannot be parsed with confidence the
 * function returns null and the engine escalates to NEEDS HUMAN REVIEW.
 */

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

export function normText(v: string | null | undefined): string {
  return (v ?? "")
    .toLowerCase()
    .replace(/[‘’“”]/g, "'")
    .replace(/[^a-z0-9%.\/ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const COMPANY_SUFFIXES = [
  "private limited", "pvt limited", "pvt ltd", "pvt. ltd", "p ltd", "limited", "ltd", "llp", "inc", "incorporated",
  "corporation", "corp", "co", "company", "gmbh", "plc", "llc", "m/s", "messrs",
];

export function normParty(v: string | null | undefined): string {
  let s = normText(v).replace(/\./g, " ").replace(/\s+/g, " ");
  for (let i = 0; i < 3; i++) {
    for (const suf of COMPANY_SUFFIXES) {
      const re = new RegExp(`(^|\\s)${suf.replace(/[.\/]/g, (c) => "\\" + c)}(\\s|$)`, "g");
      s = s.replace(re, " ");
    }
  }
  return s.replace(/\s+/g, " ").trim();
}

export function normAddress(v: string | null | undefined): string {
  return normText(v)
    .replace(/\broad\b/g, "rd")
    .replace(/\bstreet\b/g, "st")
    .replace(/\bindustrial\b/g, "ind")
    .replace(/\bestate\b/g, "est")
    .replace(/\bplot no\b|\bplot number\b/g, "plot")
    .replace(/[,.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normExact(v: string | null | undefined): string {
  return (v ?? "").toUpperCase().replace(/[\s\-_.]/g, "");
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

/** Parse "1,00,000.50", "1,000", "1.5k" (no), "USD 12.5" -> number. */
export function parseNumber(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const m = v.replace(/,/g, "").match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

export function round(n: number, dp = 6): number {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

export function fmtNum(n: number, dp = 3): string {
  const r = round(n, dp);
  return r.toLocaleString("en-IN", { maximumFractionDigits: dp });
}

// ---------------------------------------------------------------------------
// Units
// ---------------------------------------------------------------------------

export type Dimension = "mass" | "volume" | "count" | "package";

export interface UnitInfo {
  code: string; // canonical code, e.g. KG
  dimension: Dimension;
  /** factor to the dimension's base unit (KG for mass, LTR for volume). */
  factor: number | null;
}

const UNIT_TABLE: Array<[RegExp, UnitInfo]> = [
  [/^(kg|kgs|kilo|kilos|kilogram|kilograms)$/, { code: "KG", dimension: "mass", factor: 1 }],
  [/^(g|gm|gms|gram|grams)$/, { code: "G", dimension: "mass", factor: 0.001 }],
  [/^(mg|milligram|milligrams)$/, { code: "MG", dimension: "mass", factor: 0.000001 }],
  [/^(mt|t|ton|tons|tonne|tonnes|metric ton|metric tons|metric tonne)$/, { code: "MT", dimension: "mass", factor: 1000 }],
  [/^(qtl|quintal|quintals)$/, { code: "QTL", dimension: "mass", factor: 100 }],
  [/^(l|lt|ltr|ltrs|litre|litres|liter|liters)$/, { code: "LTR", dimension: "volume", factor: 1 }],
  [/^(ml|millilitre|milliliter)$/, { code: "ML", dimension: "volume", factor: 0.001 }],
  [/^(kl|kilolitre|kiloliter|kilolitres|kiloliters)$/, { code: "KL", dimension: "volume", factor: 1000 }],
  [/^(nos|no|number|numbers|pcs|pc|piece|pieces|unit|units|ea|each)$/, { code: "NOS", dimension: "count", factor: 1 }],
  [/^(drum|drums|drm)$/, { code: "DRUM", dimension: "package", factor: null }],
  [/^(bag|bags)$/, { code: "BAG", dimension: "package", factor: null }],
  [/^(ibc|ibcs)$/, { code: "IBC", dimension: "package", factor: null }],
  [/^(tanker|tankers)$/, { code: "TANKER", dimension: "package", factor: null }],
  [/^(container|containers|fcl)$/, { code: "CONTAINER", dimension: "package", factor: null }],
  [/^(carboy|carboys|can|cans|box|boxes|carton|cartons)$/, { code: "PACKAGE", dimension: "package", factor: null }],
];

export function parseUnit(u: string | null | undefined): UnitInfo | null {
  if (!u) return null;
  const s = u.toLowerCase().replace(/^per\s+|^\/\s*/, "").replace(/[.\s]+$/g, "").replace(/\s+/g, " ").trim();
  for (const [re, info] of UNIT_TABLE) if (re.test(s)) return info;
  return null;
}

/** Convert a quantity to its dimension's base unit. null if not convertible. */
export function toBase(qty: number, unit: UnitInfo): number | null {
  return unit.factor === null ? null : qty * unit.factor;
}

export function convert(qty: number, from: UnitInfo, to: UnitInfo): number | null {
  if (from.dimension !== to.dimension || from.factor === null || to.factor === null) {
    return from.code === to.code ? qty : null;
  }
  return (qty * from.factor) / to.factor;
}

// ---------------------------------------------------------------------------
// Currency
// ---------------------------------------------------------------------------

const CURRENCY_ALIASES: Record<string, string> = {
  "inr": "INR", "rs": "INR", "rs.": "INR", "rupee": "INR", "rupees": "INR", "₹": "INR", "indian rupee": "INR",
  "usd": "USD", "us$": "USD", "$": "USD", "dollar": "USD", "us dollar": "USD", "dollars": "USD",
  "eur": "EUR", "euro": "EUR", "€": "EUR", "euros": "EUR",
  "gbp": "GBP", "£": "GBP", "pound": "GBP",
  "jpy": "JPY", "yen": "JPY", "cny": "CNY", "rmb": "CNY", "aed": "AED", "chf": "CHF",
};

export function normCurrency(v: string | null | undefined): string | null {
  if (!v) return null;
  const s = v.trim().toLowerCase();
  if (CURRENCY_ALIASES[s]) return CURRENCY_ALIASES[s];
  if (/^[a-z]{3}$/.test(s)) return s.toUpperCase();
  for (const [k, code] of Object.entries(CURRENCY_ALIASES)) {
    if (k.length > 1 && new RegExp(`(^|[^a-z])${k.replace(/[.$]/g, "\\$&")}([^a-z]|$)`).test(s)) return code;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Durations (credit period, delivery period, validity)
// ---------------------------------------------------------------------------

const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  fifteen: 15, twenty: 20, thirty: 30, forty: 40, "forty five": 45, "forty-five": 45, sixty: 60, ninety: 90,
};

export interface Duration {
  days: number;
  /** "working" days are not silently treated as calendar days. */
  basis: "calendar" | "working" | "unspecified";
  /** A range like "7-10 days" keeps the upper bound and flags it. */
  isRange: boolean;
  immediate?: boolean;
}

export function parseDuration(v: string | number | null | undefined): Duration | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return { days: v, basis: "unspecified", isRange: false };
  let s = v.toLowerCase();
  for (const [w, n] of Object.entries(WORD_NUMBERS)) s = s.replace(new RegExp(`\\b${w}\\b`, "g"), String(n));
  if (/\b(immediate|immediately|ready stock|ex[- ]stock|prompt)\b/.test(s)) {
    return { days: 0, basis: "unspecified", isRange: false, immediate: true };
  }
  const m = s.match(/(\d+(?:\.\d+)?)\s*(?:(?:-|to|–)\s*(\d+(?:\.\d+)?))?\s*(working days?|business days?|days?|d\b|weeks?|wks?|months?|mths?)/);
  if (!m) {
    const bare = s.match(/^\s*(\d+)\s*$/);
    return bare ? { days: Number(bare[1]), basis: "unspecified", isRange: false } : null;
  }
  const lo = Number(m[1]);
  const hi = m[2] ? Number(m[2]) : lo;
  const unit = m[3];
  let mult = 1;
  if (/^w/.test(unit)) mult = 7;
  else if (/^m/.test(unit)) mult = 30;
  const basis: Duration["basis"] = /working|business/.test(unit) ? "working" : /^d/.test(unit) ? "calendar" : "unspecified";
  return { days: hi * mult, basis: basis === "calendar" ? "unspecified" : basis, isRange: hi !== lo };
}

// ---------------------------------------------------------------------------
// Payment terms
// ---------------------------------------------------------------------------

export interface PaymentTerms {
  type: "CREDIT" | "ADVANCE" | "PART_ADVANCE" | "LC" | "CAD" | "AGAINST_DELIVERY" | "PDC";
  creditDays: number | null;
  advancePercent: number | null;
  /** event the credit period counts from */
  basis: "INVOICE" | "DELIVERY" | "DISPATCH" | "GRN" | "BL" | null;
}

export function parsePaymentTerms(v: string | null | undefined): PaymentTerms | null {
  if (!v) return null;
  const s = v.toLowerCase().replace(/\s+/g, " ");
  let basis: PaymentTerms["basis"] = null;
  if (/invoice|bill date|inv\b/.test(s)) basis = "INVOICE";
  else if (/\bgrn\b|receipt of (material|goods)/.test(s)) basis = "GRN";
  else if (/deliver/.test(s)) basis = "DELIVERY";
  else if (/dispatch|shipment|despatch/.test(s)) basis = "DISPATCH";
  else if (/\bb\/?l\b|bill of lading/.test(s)) basis = "BL";

  const pct = s.match(/(\d+(?:\.\d+)?)\s*%\s*(?:advance|adv)/) ?? s.match(/advance\s*(?:of\s*)?(\d+(?:\.\d+)?)\s*%/);
  const dur = parseDuration(s.replace(/(\d+(?:\.\d+)?)\s*%/g, " "));

  if (/\b(l\/?c|letter of credit)\b/.test(s)) {
    return { type: "LC", creditDays: dur?.days ?? null, advancePercent: null, basis };
  }
  if (/\bcad\b|cash against document/.test(s)) return { type: "CAD", creditDays: null, advancePercent: null, basis };
  if (/\bpdc\b|post[- ]dated cheque/.test(s)) return { type: "PDC", creditDays: dur?.days ?? null, advancePercent: null, basis };

  if (pct) {
    const p = Number(pct[1]);
    if (p >= 100) return { type: "ADVANCE", creditDays: null, advancePercent: 100, basis: null };
    return { type: "PART_ADVANCE", creditDays: dur?.days ?? null, advancePercent: p, basis };
  }
  if (/\b(100\s*%\s*)?advance\b|\bin advance\b|\bprepayment\b|\bpre-payment\b/.test(s) && !dur) {
    return { type: "ADVANCE", creditDays: null, advancePercent: 100, basis: null };
  }
  if (/against (delivery|dispatch)|\bcod\b|cash on delivery|on delivery/.test(s) && !dur) {
    return { type: "AGAINST_DELIVERY", creditDays: 0, advancePercent: null, basis };
  }
  if (dur && (/credit|within|net|days|from|after/.test(s))) {
    return { type: "CREDIT", creditDays: dur.days, advancePercent: null, basis };
  }
  return null;
}

export function describePaymentTerms(p: PaymentTerms): string {
  switch (p.type) {
    case "ADVANCE": return "100% advance";
    case "PART_ADVANCE": return `${p.advancePercent}% advance${p.creditDays !== null ? `, balance ${p.creditDays} days` : ""}`;
    case "CREDIT": return `${p.creditDays} days credit${p.basis ? ` from ${p.basis.toLowerCase()}` : ""}`;
    case "AGAINST_DELIVERY": return "against delivery";
    case "LC": return `LC${p.creditDays ? ` ${p.creditDays} days` : ""}`;
    case "CAD": return "cash against documents";
    case "PDC": return `PDC${p.creditDays ? ` ${p.creditDays} days` : ""}`;
  }
}

// ---------------------------------------------------------------------------
// Freight / insurance / loading inclusion terms
// ---------------------------------------------------------------------------

export type ChargeTerm = "INCLUDED" | "EXTRA" | "EXTRA_AT_ACTUALS" | "TO_PAY" | "NOT_APPLICABLE";

export function parseChargeTerm(v: string | null | undefined): { term: ChargeTerm; amount: number | null } | null {
  if (!v) return null;
  const s = v.toLowerCase();
  const amount = /\d/.test(s) && /(rs|inr|usd|₹|\$|\/-|per|amount|@)/.test(s) ? parseNumber(s) : null;
  if (/\b(n\/?a|not applicable)\b/.test(s)) return { term: "NOT_APPLICABLE", amount: null };
  if (/to[- ]pay/.test(s)) return { term: "TO_PAY", amount };
  if (/at actuals?|actual basis|as per actual/.test(s)) return { term: "EXTRA_AT_ACTUALS", amount };
  if (/\b(extra|additional|excluded|exclusive|not included|buyer'?s? (account|scope)|your (account|scope)|charged separately)\b/.test(s)) {
    return { term: "EXTRA", amount };
  }
  if (/\b(included|inclusive|incl|paid|free|f\.?o\.?r\.? destination|door delivery|our (account|scope)|seller'?s? (account|scope)|borne by (us|seller|supplier))\b/.test(s)) {
    return { term: "INCLUDED", amount };
  }
  if (/\bfor\b/.test(s) && /destination|site|your (works|plant|godown)/.test(s)) return { term: "INCLUDED", amount };
  return null;
}

// ---------------------------------------------------------------------------
// Incoterms
// ---------------------------------------------------------------------------

const INCOTERMS = ["EXW", "FCA", "FAS", "FOB", "CFR", "CIF", "CPT", "CIP", "DAP", "DPU", "DDP"];

export function parseIncoterm(v: string | null | undefined): { code: string; place: string } | null {
  if (!v) return null;
  const up = v.toUpperCase();
  const alias = up.replace(/EX[- ]?WORKS/, "EXW").replace(/C\s*&\s*F|CNF/, "CFR");
  for (const code of INCOTERMS) {
    const m = alias.match(new RegExp(`\\b${code}\\b\\s*(.*)`));
    if (m) return { code, place: normText(m[1].replace(/INCOTERMS?\s*\d{4}/, "")) };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Pharmacopoeial / chemical grades
// ---------------------------------------------------------------------------

const GRADE_PATTERNS: Array<[RegExp, string]> = [
  [/\b(ip|indian pharmacopoeia|indian pharmacopeia)\b/, "IP"],
  [/\b(bp|british pharmacopoeia|british pharmacopeia)\b/, "BP"],
  [/\b(usp|usp-nf|usp nf|united states pharmacopeia)\b/, "USP"],
  [/\b(ep|ph\.? ?eur|european pharmacopoeia)\b/, "EP"],
  [/\b(jp|japanese pharmacopoeia)\b/, "JP"],
  [/\b(nf)\b/, "NF"],
  [/\b(ar|analytical reagent|acs)\b/, "AR"],
  [/\b(lr|laboratory reagent)\b/, "LR"],
  [/\b(tech|technical)\b/, "TECHNICAL"],
  [/\b(food grade|fcc)\b/, "FOOD"],
  [/\b(in[- ]?house|ih)\b/, "IN-HOUSE"],
  [/\b(cosmetic grade)\b/, "COSMETIC"],
  [/\b(feed grade)\b/, "FEED"],
  [/\b(industrial grade)\b/, "INDUSTRIAL"],
];

/** Returns the sorted set of grade codes mentioned (e.g. "IP/BP" -> [BP, IP]). */
export function parseGrades(v: string | null | undefined): string[] | null {
  if (!v) return null;
  const s = v.toLowerCase().replace(/[\/,+&]/g, " ");
  const found = new Set<string>();
  for (const [re, code] of GRADE_PATTERNS) if (re.test(s)) found.add(code);
  return found.size ? [...found].sort() : null;
}

// ---------------------------------------------------------------------------
// Product names
// ---------------------------------------------------------------------------

const GRADE_WORDS = /\b(ip|bp|usp|ep|jp|nf|ar|lr|tech|technical|grade|pharma|pharmaceutical|api|powder|crystals?|crystalline|pure|extra pure|anhydrous|food|fcc|ph eur)\b/g;

/** Product identity without grade / form words, for line matching. */
export function productKey(name: string | null | undefined): string {
  return normText(name).replace(GRADE_WORDS, " ").replace(/\s+/g, " ").trim();
}

export function normCas(v: string | null | undefined): string | null {
  if (!v) return null;
  const m = v.match(/(\d{2,7})-(\d{2})-(\d)/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** CAS check-digit validation. */
export function isValidCas(cas: string): boolean {
  const m = cas.match(/^(\d{2,7})-(\d{2})-(\d)$/);
  if (!m) return false;
  const digits = (m[1] + m[2]).split("").reverse();
  const sum = digits.reduce((acc, d, i) => acc + Number(d) * (i + 1), 0);
  return sum % 10 === Number(m[3]);
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

export function parseDate(v: string | null | undefined): Date | null {
  if (!v) return null;
  const iso = v.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return new Date(Date.UTC(+iso[1], +iso[2] - 1, +iso[3]));
  const dmy = v.match(/(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/);
  if (dmy) {
    const y = dmy[3].length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
    return new Date(Date.UTC(y, Number(dmy[2]) - 1, Number(dmy[1]))); // Indian DD/MM/YYYY
  }
  return null;
}
