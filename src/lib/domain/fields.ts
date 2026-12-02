/**
 * Canonical commercial field catalogue.
 *
 * Every extracted value (AI, parser or manual) is stored against one of these
 * keys, and the reconciliation engine decides how to compare it from `kind`.
 */

export type FieldSection = "general" | "product" | "commercial" | "conditions";

export type FieldKind =
  | "identity" // document number / date - informational, not compared
  | "text" // free text, normalised comparison, differences need review
  | "party" // company name - normalised (Pvt Ltd, Limited ...)
  | "address"
  | "exact" // identifiers that must match exactly (GST no., CAS no.)
  | "reference" // reference document number (must point at basis doc)
  | "product"
  | "grade"
  | "quantity"
  | "packageCount"
  | "rate"
  | "money"
  | "percent"
  | "currency"
  | "paymentTerms"
  | "days" // credit period, delivery period, validity
  | "freight" // freight / insurance / loading inclusion terms
  | "incoterms"
  | "condition"; // contractual conditions (COA, MSDS, penalty ...)

export type Criticality = "critical" | "high" | "medium" | "low";

export interface FieldDef {
  key: string;
  label: string;
  section: FieldSection;
  kind: FieldKind;
  criticality: Criticality;
  /** Line-item level field (one value per product line). */
  line?: boolean;
  /** Should be present on POs / SOs; absence is MISSING INFORMATION. */
  requiredFrom?: Array<"QUOTATION" | "PO" | "SO">;
  hint?: string;
}

export const FIELD_DEFS: FieldDef[] = [
  // A. General
  { key: "documentNumber", label: "Document number", section: "general", kind: "identity", criticality: "low" },
  { key: "documentDate", label: "Document date", section: "general", kind: "identity", criticality: "low", hint: "ISO date YYYY-MM-DD" },
  { key: "customerName", label: "Customer name", section: "general", kind: "party", criticality: "high", requiredFrom: ["QUOTATION", "PO", "SO"] },
  { key: "customerAddress", label: "Customer address", section: "general", kind: "address", criticality: "medium" },
  { key: "billingAddress", label: "Billing address", section: "general", kind: "address", criticality: "high" },
  { key: "deliveryAddress", label: "Delivery address", section: "general", kind: "address", criticality: "high", requiredFrom: ["PO", "SO"] },
  { key: "gstNumber", label: "GST number", section: "general", kind: "exact", criticality: "high" },
  { key: "contactPerson", label: "Contact person", section: "general", kind: "identity", criticality: "low" },
  { key: "referenceNumber", label: "Reference document number", section: "general", kind: "reference", criticality: "medium" },

  // B. Product (line level)
  { key: "productName", label: "Product name", section: "product", kind: "product", criticality: "critical", line: true, requiredFrom: ["QUOTATION", "PO", "SO"] },
  { key: "description", label: "Product description", section: "product", kind: "text", criticality: "low", line: true },
  { key: "grade", label: "Grade", section: "product", kind: "grade", criticality: "critical", line: true },
  { key: "quality", label: "Quality", section: "product", kind: "text", criticality: "high", line: true },
  { key: "specification", label: "Specification", section: "product", kind: "text", criticality: "high", line: true },
  { key: "manufacturer", label: "Manufacturer / origin", section: "product", kind: "text", criticality: "high", line: true },
  { key: "casNumber", label: "CAS number", section: "product", kind: "exact", criticality: "critical", line: true },
  { key: "quantity", label: "Quantity", section: "product", kind: "quantity", criticality: "high", line: true, requiredFrom: ["QUOTATION", "PO", "SO"] },
  { key: "packing", label: "Packing details", section: "product", kind: "text", criticality: "medium", line: true },
  { key: "packageCount", label: "Number of packages", section: "product", kind: "packageCount", criticality: "medium", line: true, hint: "unit = DRUM / BAG / IBC / TANKER / CONTAINER" },
  { key: "rate", label: "Basic rate", section: "commercial", kind: "rate", criticality: "critical", line: true, requiredFrom: ["QUOTATION", "PO", "SO"], hint: "unit = pricing unit, e.g. KG" },
  { key: "lineAmount", label: "Line amount", section: "commercial", kind: "money", criticality: "high", line: true },

  // C. Commercial (header)
  { key: "currency", label: "Currency", section: "commercial", kind: "currency", criticality: "critical", requiredFrom: ["QUOTATION", "PO", "SO"] },
  { key: "totalAmount", label: "Total amount", section: "commercial", kind: "money", criticality: "high" },
  { key: "gstPercent", label: "GST %", section: "commercial", kind: "percent", criticality: "high" },
  { key: "otherTaxes", label: "Other taxes", section: "commercial", kind: "text", criticality: "medium" },
  { key: "freight", label: "Freight", section: "commercial", kind: "freight", criticality: "high" },
  { key: "insurance", label: "Insurance", section: "commercial", kind: "freight", criticality: "medium" },
  { key: "loadingUnloading", label: "Loading / unloading charges", section: "commercial", kind: "freight", criticality: "medium" },
  { key: "otherCharges", label: "Other charges", section: "commercial", kind: "text", criticality: "medium" },
  { key: "paymentTerms", label: "Payment terms", section: "commercial", kind: "paymentTerms", criticality: "high", requiredFrom: ["PO", "SO"] },
  { key: "creditPeriod", label: "Credit period", section: "commercial", kind: "days", criticality: "high" },
  { key: "advancePayment", label: "Advance payment", section: "commercial", kind: "text", criticality: "high" },
  { key: "deliveryPeriod", label: "Delivery period", section: "commercial", kind: "days", criticality: "high" },
  { key: "dispatchLocation", label: "Dispatch location", section: "commercial", kind: "text", criticality: "medium" },
  { key: "destination", label: "Destination", section: "commercial", kind: "text", criticality: "high" },
  { key: "incoterms", label: "Incoterms", section: "commercial", kind: "incoterms", criticality: "high" },
  { key: "quotationValidity", label: "Quotation validity", section: "commercial", kind: "identity", criticality: "medium" },
  { key: "otherCommercialConditions", label: "Other commercial conditions", section: "commercial", kind: "condition", criticality: "medium" },

  // D. Additional conditions
  { key: "qualityDocumentation", label: "Quality documentation", section: "conditions", kind: "condition", criticality: "medium" },
  { key: "coaRequirement", label: "COA requirement", section: "conditions", kind: "condition", criticality: "medium" },
  { key: "msdsRequirement", label: "MSDS requirement", section: "conditions", kind: "condition", criticality: "medium" },
  { key: "retentionSamples", label: "Retention samples", section: "conditions", kind: "condition", criticality: "low" },
  { key: "inspectionRequirements", label: "Inspection requirements", section: "conditions", kind: "condition", criticality: "medium" },
  { key: "rejectionPolicy", label: "Rejection policy", section: "conditions", kind: "condition", criticality: "high" },
  { key: "shortagePolicy", label: "Shortage policy", section: "conditions", kind: "condition", criticality: "high" },
  { key: "forceMajeure", label: "Force majeure", section: "conditions", kind: "condition", criticality: "medium" },
  { key: "penaltyClauses", label: "Penalty clauses", section: "conditions", kind: "condition", criticality: "high" },
  { key: "otherConditions", label: "Other contractual conditions", section: "conditions", kind: "condition", criticality: "medium" },
];

export const FIELD_MAP: Record<string, FieldDef> = Object.fromEntries(FIELD_DEFS.map((f) => [f.key, f]));
export const HEADER_FIELDS = FIELD_DEFS.filter((f) => !f.line);
export const LINE_FIELDS = FIELD_DEFS.filter((f) => f.line);

export function fieldLabel(key: string): string {
  return FIELD_MAP[key]?.label ?? key;
}

export const PRIMARY_DOC_TYPES = ["RFQ", "QUOTATION", "PO", "SO"] as const;
export type PrimaryDocType = (typeof PRIMARY_DOC_TYPES)[number];

export const DOC_TYPE_LABEL: Record<string, string> = {
  RFQ: "RFQ",
  QUOTATION: "Quotation",
  PO: "Purchase Order",
  SO: "Sales Order",
  CO: "Confirmation Order",
  AMENDMENT: "Amendment",
};
