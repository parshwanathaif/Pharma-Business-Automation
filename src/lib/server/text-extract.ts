import "server-only";
import type { FileKind } from "./files";

export interface TextExtraction {
  text: string;
  pageCount: number | null;
  /** true when the file has no usable text layer (scanned PDF / image) */
  needsVision: boolean;
  warnings: string[];
}

/** Deterministic text extraction. Page markers let the AI cite page numbers. */
export async function extractText(kind: FileKind, buf: Buffer): Promise<TextExtraction> {
  switch (kind) {
    case "pdf": {
      const { extractText: pdfText, getDocumentProxy } = await import("unpdf");
      const pdf = await getDocumentProxy(new Uint8Array(buf));
      const { totalPages, text } = await pdfText(pdf, { mergePages: false });
      const pages = text as string[];
      const joined = pages.map((t, i) => `=== PAGE ${i + 1} ===\n${t.trim()}`).join("\n\n");
      const chars = pages.reduce((n, t) => n + t.replace(/\s/g, "").length, 0);
      const needsVision = chars < 40 * Math.max(1, totalPages);
      return { text: joined, pageCount: totalPages, needsVision, warnings: needsVision ? ["PDF has little or no text layer (scanned); OCR via AI vision required."] : [] };
    }
    case "xlsx": {
      const ExcelJS = (await import("exceljs")).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf as unknown as ArrayBuffer);
      const parts: string[] = [];
      wb.eachSheet((ws) => {
        parts.push(`=== SHEET ${ws.name} ===`);
        ws.eachRow({ includeEmpty: false }, (row, r) => {
          const cells: string[] = [];
          row.eachCell({ includeEmpty: true }, (cell) => {
            const v = cell.value as unknown;
            let s = "";
            if (v === null || v === undefined) s = "";
            else if (v instanceof Date) s = v.toISOString().slice(0, 10);
            else if (typeof v === "object" && v && "result" in (v as object)) s = String((v as { result: unknown }).result ?? "");
            else if (typeof v === "object" && v && "richText" in (v as object)) s = (v as { richText: Array<{ text: string }> }).richText.map((t) => t.text).join("");
            else if (typeof v === "object" && v && "text" in (v as object)) s = String((v as { text: unknown }).text);
            else s = String(v);
            cells.push(s.replace(/\s+/g, " ").trim());
          });
          if (cells.some((c) => c)) parts.push(`R${r}\t${cells.join("\t")}`);
        });
      });
      return { text: parts.join("\n"), pageCount: wb.worksheets.length, needsVision: false, warnings: [] };
    }
    case "docx": {
      const mammoth = (await import("mammoth")).default;
      const res = await mammoth.extractRawText({ buffer: buf });
      return { text: res.value, pageCount: null, needsVision: false, warnings: res.messages.map((m) => m.message).slice(0, 5) };
    }
    case "text":
      return { text: buf.toString("utf8"), pageCount: 1, needsVision: false, warnings: [] };
    case "image":
      return { text: "", pageCount: 1, needsVision: true, warnings: ["Image document; OCR via AI vision required."] };
    case "xls":
    case "doc":
      return { text: "", pageCount: null, needsVision: false, warnings: [`Legacy .${kind} format cannot be parsed; please save as .${kind}x and re-upload.`] };
  }
}
