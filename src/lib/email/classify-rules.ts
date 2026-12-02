/**
 * Keyword-based email classifier. Used when no AI provider is configured and
 * as a cross-check. Rules never exceed 0.75 confidence, so their results are
 * always routed to a human before documents are created automatically.
 *
 * Tuned on real-world patterns seen in PLS's mailbox:
 *  - customer PO mails titled "PO - <product> - <qty>" with "PFA ... PO copy"
 *  - "PURCHASE INQUIRY NO", "Quotation require - <product>", "Request for best quotation"
 *  - procurement-portal notifications (validity date changes, "quotation sent",
 *    negotiations) that refer to an existing RFQ rather than opening a new one
 *  - replies on a PO thread about payment / dispatch / vehicle hand-over
 */
export type RuleClass =
  | "RFQ" | "QUOTATION" | "REVISED_QUOTATION" | "PURCHASE_ORDER" | "REVISED_PURCHASE_ORDER"
  | "SALES_ORDER" | "ORDER_CONFIRMATION" | "AMENDMENT" | "OTHER_CORRESPONDENCE";

export interface RuleResult {
  classification: RuleClass;
  confidence: number;
  reason: string;
  references: string[];
  /** true when the mail is about an existing document (follow-up, not a new one) */
  followUp: boolean;
}

export interface RuleInput {
  subject: string;
  body: string;
  attachmentNames?: string[];
  fromAddress?: string;
  /** PLS's own mailbox addresses: mail from these is internal */
  ownAddresses?: string[];
}

const RULES: Array<{ cls: RuleClass; re: RegExp; weight: number }> = [
  { cls: "REVISED_PURCHASE_ORDER", re: /\b(revised|amended|modified)\s+(p\.?o\.?|purchase order)\b|\bp\.?o\.?\s+(revision|amendment)\b/i, weight: 6 },
  { cls: "REVISED_QUOTATION", re: /\b(revised|updated)\s+(quotation|quote|offer)\b/i, weight: 5 },
  { cls: "PURCHASE_ORDER", re: /\b(purchase order|p\.?o\.?\s*(no|number|#|copy)|our order|order no\.?)\b/i, weight: 4 },
  { cls: "PURCHASE_ORDER", re: /^\s*(?:(?:re|fw|fwd)\s*:\s*)*p\.?o\.?\s*[-:–]/i, weight: 4 },
  { cls: "PURCHASE_ORDER", re: /\b(find (the )?attached|attached (is|herewith)|pfa|enclosed)\b[^.\n]{0,40}\b(purchase order|p\.?o\.?)\b/i, weight: 6 },
  { cls: "RFQ", re: /\b(rfq|request for (best )?quot(e|ation)|enquiry|inquiry|please quote|kindly quote|send (us )?(your )?(best )?(price|offer|quotation)|quotation require(d|ment)?|requirement (for|of))\b/i, weight: 4 },
  { cls: "RFQ", re: /\b(raw material|solvent)s?\s*(\/\s*\w+\s*)?requirement\b/i, weight: 3 },
  { cls: "ORDER_CONFIRMATION", re: /\b(order confirmation|confirm(ing|ed)? (the |our )?order|order acknowledg(e)?ment)\b/i, weight: 3 },
  { cls: "SALES_ORDER", re: /\b(sales order|s\.o\.? no)\b/i, weight: 3 },
  { cls: "AMENDMENT", re: /\b(amendment|addendum)\b/i, weight: 2 },
  { cls: "QUOTATION", re: /\b(quotation|our offer|price offer|proforma)\b/i, weight: 2 },
];

/** Portal / follow-up notifications about an existing RFQ or quotation. */
const FOLLOW_UP: Array<{ re: RegExp; cls: RuleClass; why: string }> = [
  { re: /\b(change in the validity date|validity (date )?(extended|changed|revised))\b/i, cls: "OTHER_CORRESPONDENCE", why: "validity change on an existing RFQ" },
  { re: /\b(quotation|offer|bid) (sent|submitted) to\b|\byou have sent\b/i, cls: "QUOTATION", why: "acknowledgement of a quotation PLS already sent" },
  { re: /\bnegotiation\b/i, cls: "OTHER_CORRESPONDENCE", why: "price negotiation on an existing quotation" },
];

const PAYMENT_OR_DISPATCH = /\b(payment (details|processed|advice|has been)|utr|neft|rtgs|tds|remittance|vehicle no|hand ?over|dispatch(ed)? (details|today)|lr no|e-?way bill|invoice no\.?|kindly send (us )?invoice|delivery (on|by)|require(d)? (the )?(material|delivery))\b/i;
/** an attachment that is itself an order / PO (not e.g. a payment advice) */
const ORDER_ATTACHED = /\b(pfa|attached|attachment|enclosed|find (the )?attached)\b[^.\n]{0,40}\b(purchase order|p\.?o\.?|order)\b/i;
const IS_REPLY = /^\s*(re|fw|fwd)\s*:/i;
const INTERNAL_REPORT = /\b(inquiry|enquiry)\s*&\s*rfq report\b/i;

// a document reference must contain a digit (avoids words like "Postal")
const REF_RE = /\b((?:PO|P\.O\.|RFQ|ENQ|Q|QT|QTN|SO|PLS|NEG)[\s\-\/#:.]*(?:NO\.?|NUMBER)?[\s\-\/#:.]*[A-Z0-9][A-Z0-9\-\/]{2,})/gi;
const PORTAL_REF_RE = /\b([A-Z]{2,10}\/[A-Za-z]+\/(?:RFQ|NEG|Neg|PO)-\d{2}-\d{2,6})\b/g;

function references(text: string): string[] {
  const refs = [...text.matchAll(PORTAL_REF_RE)].map((m) => m[1]);
  for (const m of text.matchAll(REF_RE)) if (/\d/.test(m[1])) refs.push(m[1].trim());
  const longNumbers = [...text.matchAll(/\b(?:no\.?|number|#)\s*[:.]?\s*([A-Z]{0,4}\d{6,})\b/gi)].map((m) => m[1]);
  return [...new Set([...refs, ...longNumbers])].slice(0, 10);
}

export function classifyByRules(input: RuleInput | string, bodyArg = "", attachmentArg: string[] = []): RuleResult {
  const i: RuleInput = typeof input === "string" ? { subject: input, body: bodyArg, attachmentNames: attachmentArg } : input;
  const subject = i.subject ?? "";
  const body = (i.body ?? "").slice(0, 5000);
  const att = (i.attachmentNames ?? []).join(" ");
  const refs = references(`${subject}\n${att}\n${body}`);

  const from = (i.fromAddress ?? "").toLowerCase();
  if (from && i.ownAddresses?.some((a) => a.toLowerCase() === from)) {
    return { classification: "OTHER_CORRESPONDENCE", confidence: 0.95, reason: "Sent from a PLS mailbox (internal)", references: refs, followUp: false };
  }
  if (INTERNAL_REPORT.test(subject)) {
    return { classification: "OTHER_CORRESPONDENCE", confidence: 0.9, reason: "Internal inquiry/RFQ summary report", references: refs, followUp: false };
  }
  for (const f of FOLLOW_UP) {
    if (f.re.test(subject) || f.re.test(body.slice(0, 600))) {
      return { classification: f.cls, confidence: 0.7, reason: `Follow-up: ${f.why}`, references: refs, followUp: true };
    }
  }

  const head = `${subject} ${att}`;
  const scores = new Map<RuleClass, number>();
  let subjectHit = false;
  // an RFQ phrase should not also count as a quotation
  const deQuoted = (s: string) => s.replace(/request for (best )?quot(e|ation)|quotation require(d|ment)?/gi, "rfq");
  for (const r of RULES) {
    if (r.re.test(r.cls === "QUOTATION" ? deQuoted(head) : head)) { scores.set(r.cls, (scores.get(r.cls) ?? 0) + r.weight * 2); subjectHit = true; }
    else if (r.re.test(r.cls === "QUOTATION" ? deQuoted(body) : body)) scores.set(r.cls, (scores.get(r.cls) ?? 0) + r.weight);
  }
  if (!scores.size) return { classification: "OTHER_CORRESPONDENCE", confidence: 0.4, reason: "No commercial keywords found", references: refs, followUp: false };

  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  let [top, topScore] = ranked[0];
  const second = ranked[1]?.[1] ?? 0;

  // replies on an order thread about payment / dispatch are correspondence, not a new PO / RFQ
  if (IS_REPLY.test(subject) && PAYMENT_OR_DISPATCH.test(body) && !ORDER_ATTACHED.test(body.slice(0, 400))) {
    return { classification: "OTHER_CORRESPONDENCE", confidence: 0.7, reason: `Follow-up on existing ${top === "RFQ" ? "enquiry" : "order"} (payment / dispatch / delivery)`, references: refs, followUp: true };
  }
  // a reply on an enquiry thread with no new attachment is discussion of the existing RFQ
  if (IS_REPLY.test(subject) && top === "RFQ" && !(i.attachmentNames ?? []).length && !ORDER_ATTACHED.test(body.slice(0, 400))) {
    return { classification: "OTHER_CORRESPONDENCE", confidence: 0.7, reason: "Follow-up on an existing enquiry (reply without a new document)", references: refs, followUp: true };
  }
  // a reply that explicitly attaches a PO is a PO, whatever the subject says
  if ((scores.get("PURCHASE_ORDER") ?? 0) >= 6 && /\b(find (the )?attached|pfa|enclosed)\b[^.\n]{0,40}\b(purchase order|p\.?o\.?)\b/i.test(body)) {
    top = "PURCHASE_ORDER";
    topScore = Math.max(topScore, scores.get("PURCHASE_ORDER")!);
  }
  const margin = (topScore - (top === ranked[0][0] ? second : ranked[0][1])) / topScore;
  let confidence = 0.45 + 0.3 * Math.max(0, margin) + (topScore >= 8 ? 0.05 : 0);
  if (!subjectHit) confidence = Math.min(confidence, 0.55); // body-only keywords are weak evidence
  confidence = Math.min(0.75, confidence);
  return { classification: top, confidence: Math.round(confidence * 100) / 100, reason: `Keyword rules (${ranked.map(([c, s]) => `${c}:${s}`).join(", ")})`, references: refs, followUp: false };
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
