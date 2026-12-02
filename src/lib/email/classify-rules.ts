/**
 * Keyword-based email classifier. Used when no AI provider is configured and
 * as a cross-check. Low confidence results are routed to human review.
 */
export type RuleClass =
  | "RFQ" | "QUOTATION" | "REVISED_QUOTATION" | "PURCHASE_ORDER" | "REVISED_PURCHASE_ORDER"
  | "SALES_ORDER" | "ORDER_CONFIRMATION" | "AMENDMENT" | "OTHER_CORRESPONDENCE";

export interface RuleResult {
  classification: RuleClass;
  confidence: number;
  reason: string;
  references: string[];
}

const RULES: Array<{ cls: RuleClass; re: RegExp; weight: number }> = [
  { cls: "REVISED_PURCHASE_ORDER", re: /\b(revised|amended|modified)\s+(p\.?o\.?|purchase order)\b|\bp\.?o\.?\s+(revision|amendment)\b/i, weight: 5 },
  { cls: "REVISED_QUOTATION", re: /\b(revised|updated)\s+(quotation|quote|offer)\b/i, weight: 5 },
  { cls: "PURCHASE_ORDER", re: /\b(purchase order|p\.?o\.?\s*(no|number|#)|our order|order no\.?|please find (attached )?(our )?(po|purchase order))\b/i, weight: 4 },
  { cls: "RFQ", re: /\b(rfq|request for quot(e|ation)|enquiry|inquiry|please quote|kindly quote|send (us )?(your )?(best )?(price|offer|quotation)|requirement for)\b/i, weight: 4 },
  { cls: "ORDER_CONFIRMATION", re: /\b(order confirmation|confirm(ing|ed)? (the |our )?order|order acknowledg(e)?ment)\b/i, weight: 3 },
  { cls: "SALES_ORDER", re: /\b(sales order|s\.o\.? no)\b/i, weight: 3 },
  { cls: "AMENDMENT", re: /\b(amendment|addendum)\b/i, weight: 2 },
  { cls: "QUOTATION", re: /\b(quotation|our offer|price offer|proforma)\b/i, weight: 2 },
];

const REF_RE = /\b((?:PO|P\.O\.|RFQ|ENQ|Q|QT|QTN|SO|PLS)[\s\-\/#:.]*(?:NO\.?|NUMBER)?[\s\-\/#:.]*[A-Z0-9][A-Z0-9\-\/]{2,})/gi;

export function classifyByRules(subject: string, body: string, attachmentNames: string[] = []): RuleResult {
  const hay = `${subject}\n${attachmentNames.join(" ")}\n${body.slice(0, 5000)}`;
  const subj = `${subject} ${attachmentNames.join(" ")}`;
  const scores = new Map<RuleClass, number>();
  for (const r of RULES) {
    if (r.re.test(subj)) scores.set(r.cls, (scores.get(r.cls) ?? 0) + r.weight * 2);
    else if (r.re.test(hay)) scores.set(r.cls, (scores.get(r.cls) ?? 0) + r.weight);
  }
  const references = [...new Set([...hay.matchAll(REF_RE)].map((m) => m[1].trim()))].slice(0, 10);
  if (!scores.size) return { classification: "OTHER_CORRESPONDENCE", confidence: 0.4, reason: "No commercial keywords found", references };
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  const [top, topScore] = ranked[0];
  const second = ranked[1]?.[1] ?? 0;
  const margin = (topScore - second) / topScore;
  const confidence = Math.min(0.75, 0.45 + 0.3 * margin + (topScore >= 8 ? 0.05 : 0)); // rules never exceed 0.75
  return { classification: top, confidence: Math.round(confidence * 100) / 100, reason: `Keyword rules (${ranked.map(([c, s]) => `${c}:${s}`).join(", ")})`, references };
}

export const CLASS_TO_DOCTYPE: Partial<Record<RuleClass, { type: string; revision: boolean }>> = {
  RFQ: { type: "RFQ", revision: false },
  QUOTATION: { type: "QUOTATION", revision: false },
  REVISED_QUOTATION: { type: "QUOTATION", revision: true },
  PURCHASE_ORDER: { type: "PO", revision: false },
  REVISED_PURCHASE_ORDER: { type: "PO", revision: true },
  SALES_ORDER: { type: "SO", revision: false },
  ORDER_CONFIRMATION: { type: "CO", revision: false },
  AMENDMENT: { type: "AMENDMENT", revision: true },
};
