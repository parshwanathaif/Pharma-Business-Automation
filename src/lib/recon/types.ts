export type ReconStatus =
  | "MATCH"
  | "MISMATCH"
  | "CRITICAL_MISMATCH"
  | "MISSING_INFORMATION"
  | "ADDITIONAL_CONDITION"
  | "SEMANTICALLY_EQUIVALENT"
  | "NEEDS_HUMAN_REVIEW"
  | "NOT_APPLICABLE";

export type RiskLevel = "NONE" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export type ReconStage = "RFQ_VS_QUOTATION" | "QUOTATION_VS_PO" | "PO_VS_SO" | "REVISION_DIFF";

/** One extracted value with provenance, as seen by the engine. */
export interface FieldValue {
  text: string | null;
  number?: number | null;
  unit?: string | null;
  currency?: string | null;
  page?: number | null;
  location?: string | null;
  confidence?: number | null;
  needsReview?: boolean;
  /** Explicitly "NOT SPECIFIED" in the document or not found. */
  missing?: boolean;
}

export interface LineSnapshot {
  lineNo: number;
  fields: Record<string, FieldValue>;
}

export interface DocSnapshot {
  versionId: string;
  typeCode: string; // RFQ | QUOTATION | PO | SO | ...
  label: string; // "Quotation Q-001 Rev 1"
  header: Record<string, FieldValue>;
  lines: LineSnapshot[];
}

export interface Tolerance {
  parameter: string;
  kind: "ABSOLUTE" | "PERCENT";
  value: number;
  reason?: string;
}

export interface EngineOptions {
  /** Explicitly approved tolerances only. Default: exact matching. */
  tolerances?: Tolerance[];
  /** Fields below this confidence are never treated as a confirmed match. */
  minConfidence?: number;
  /** Product synonyms from the product master: each array is one product. */
  productSynonyms?: string[][];
}

export interface ResultRow {
  parameter: string;
  parameterLabel: string;
  section: string;
  lineNo: number | null;
  /** line number on the right-hand document when lines were re-ordered */
  rightLineNo?: number | null;
  leftValue: string | null;
  rightValue: string | null;
  status: ReconStatus;
  difference: string | null;
  financialImpact: number | null;
  impactCurrency: string | null;
  risk: RiskLevel;
  leftSource: string | null;
  rightSource: string | null;
  suggestedAction: string | null;
  explanation: string | null;
  method: "RULE" | "RULE+TOLERANCE" | "AI_SEMANTIC";
}

export interface ReconSummary {
  total: number;
  byStatus: Record<ReconStatus, number>;
  critical: number;
  openIssues: number;
  netFinancialImpact: Record<string, number>;
  overall: "CLEAN" | "ISSUES" | "CRITICAL";
}
