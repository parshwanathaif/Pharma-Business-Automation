import type { DocumentExtractionT, EmailClassificationT, EquivalenceT } from "./schema";

export interface ExtractionInput {
  fileName: string | null;
  mimeType: string | null;
  /** original bytes - sent for PDFs / images so the model can read layout and scans */
  file: Buffer | null;
  /** deterministic text (pdf text layer, spreadsheet cells, docx text, email body, manual entry) */
  text: string | null;
  expectedType: string;
}

export interface ProviderResult<T> {
  data: T;
  raw: unknown;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
}

export interface AiProvider {
  readonly name: string;
  readonly model: string;
  extractDocument(input: ExtractionInput): Promise<ProviderResult<DocumentExtractionT>>;
  classifyEmail(input: { subject: string; from: string; body: string; attachmentNames: string[] }): Promise<ProviderResult<EmailClassificationT>>;
  judgeEquivalence(input: { parameter: string; left: string; right: string; leftDoc: string; rightDoc: string }): Promise<ProviderResult<EquivalenceT>>;
}

export class AiNotConfiguredError extends Error {
  constructor() {
    super("AI provider not configured: set ANTHROPIC_API_KEY to enable AI document reading.");
  }
}
