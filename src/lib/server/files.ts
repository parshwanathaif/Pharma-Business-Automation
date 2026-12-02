import "server-only";
import net from "node:net";

export type FileKind = "pdf" | "image" | "xlsx" | "docx" | "text" | "xls" | "doc";

export interface FileCheck {
  ok: boolean;
  kind?: FileKind;
  mimeType?: string;
  ext?: string;
  error?: string;
}

const MAX = () => Number(process.env.MAX_UPLOAD_MB ?? 25) * 1024 * 1024;

/** Validate by magic bytes + extension; the client-supplied MIME type is ignored. */
export function validateFile(name: string, buf: Buffer): FileCheck {
  if (buf.length === 0) return { ok: false, error: "File is empty." };
  if (buf.length > MAX()) return { ok: false, error: `File exceeds ${process.env.MAX_UPLOAD_MB ?? 25} MB limit.` };
  const ext = (name.split(".").pop() ?? "").toLowerCase();
  const head = buf.subarray(0, 8);
  const hex = head.toString("hex");
  if (head.subarray(0, 5).toString() === "%PDF-") return { ok: true, kind: "pdf", mimeType: "application/pdf", ext: "pdf" };
  if (hex.startsWith("89504e47")) return { ok: true, kind: "image", mimeType: "image/png", ext: "png" };
  if (hex.startsWith("ffd8ff")) return { ok: true, kind: "image", mimeType: "image/jpeg", ext: "jpg" };
  if (hex.startsWith("52494646") && buf.subarray(8, 12).toString() === "WEBP") return { ok: true, kind: "image", mimeType: "image/webp", ext: "webp" };
  if (hex.startsWith("47494638")) return { ok: true, kind: "image", mimeType: "image/gif", ext: "gif" };
  if (hex.startsWith("504b0304")) {
    if (ext === "xlsx") return { ok: true, kind: "xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext };
    if (ext === "docx") return { ok: true, kind: "docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext };
    return { ok: false, error: "ZIP-based file must be .xlsx or .docx." };
  }
  if (hex.startsWith("d0cf11e0")) {
    if (ext === "xls") return { ok: true, kind: "xls", mimeType: "application/vnd.ms-excel", ext };
    if (ext === "doc") return { ok: true, kind: "doc", mimeType: "application/msword", ext };
    return { ok: false, error: "Unsupported legacy Office file." };
  }
  if (["txt", "csv", "eml"].includes(ext) && isProbablyText(buf)) return { ok: true, kind: "text", mimeType: ext === "csv" ? "text/csv" : "text/plain", ext };
  return { ok: false, error: "Unsupported file type. Allowed: PDF, PNG, JPEG, WEBP, GIF, XLSX, DOCX, TXT, CSV." };
}

function isProbablyText(buf: Buffer) {
  const sample = buf.subarray(0, 4096);
  let bad = 0;
  for (const b of sample) if (b === 0 || (b < 9) || (b > 13 && b < 32)) bad++;
  return bad / Math.max(1, sample.length) < 0.01;
}

export function sanitizeFileName(name: string) {
  return name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 200) || "document";
}

/**
 * Malware scan through a ClamAV daemon (clamd INSTREAM) when CLAMAV_HOST is
 * configured. Returns "not_configured" otherwise - callers record that the
 * file was not scanned rather than pretending it was.
 */
export async function scanForMalware(buf: Buffer): Promise<{ status: "clean" | "infected" | "not_configured" | "error"; detail?: string }> {
  const host = process.env.CLAMAV_HOST;
  if (!host) return { status: "not_configured" };
  const port = Number(process.env.CLAMAV_PORT ?? 3310);
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port }, () => {
      sock.write("zINSTREAM\0");
      for (let i = 0; i < buf.length; i += 64 * 1024) {
        const chunk = buf.subarray(i, i + 64 * 1024);
        const len = Buffer.alloc(4);
        len.writeUInt32BE(chunk.length);
        sock.write(len);
        sock.write(chunk);
      }
      sock.write(Buffer.alloc(4));
    });
    let out = "";
    sock.setTimeout(30000, () => { sock.destroy(); resolve({ status: "error", detail: "ClamAV timeout" }); });
    sock.on("data", (d) => (out += d.toString()));
    sock.on("error", (e) => resolve({ status: "error", detail: e.message }));
    sock.on("end", () => {
      if (/OK\0?$/.test(out.trim())) resolve({ status: "clean" });
      else if (/FOUND/.test(out)) resolve({ status: "infected", detail: out.trim() });
      else resolve({ status: "error", detail: out.trim() });
    });
  });
}
