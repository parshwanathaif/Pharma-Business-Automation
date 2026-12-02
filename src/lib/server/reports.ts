import "server-only";
import PDFDocument from "pdfkit";
import ExcelJS from "exceljs";
import { loadWorkspace } from "./workspace";
import { STAGE_LABEL, fmtDateTime } from "../format";
import { DOC_TYPE_LABEL } from "../domain/fields";

type WS = NonNullable<Awaited<ReturnType<typeof loadWorkspace>>>;

const COMPANY = "PARSHWANATH LIFE SCIENCE";
const APP = "PLS SMART COMMERCIAL CONTROL";

const STATUS_COLOR: Record<string, string> = {
  MATCH: "#047857", CRITICAL_MISMATCH: "#b91c1c", MISMATCH: "#c2410c", MISSING_INFORMATION: "#a16207",
  NEEDS_HUMAN_REVIEW: "#a16207", ADDITIONAL_CONDITION: "#1d4ed8", SEMANTICALLY_EQUIVALENT: "#1d4ed8", NOT_APPLICABLE: "#64748b",
};

function money(n: number, c: string | null) {
  return `${c ?? ""} ${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim();
}

function reportData(ws: WS) {
  const issues = ws.runs.flatMap((r) => r.results.map((x) => ({ ...x, stage: r.stage })));
  const docRefs = (["RFQ", "QUOTATION", "PO", "SO"] as const).map((t) => {
    const docs = ws.txn.documents.filter((d) => d.typeCode === t);
    const accepted = t === "QUOTATION" ? docs.flatMap((d) => d.versions).find((v) => v.isAccepted) : null;
    const latest = docs.at(-1)?.versions.at(-1);
    const v = accepted ?? latest;
    return { type: DOC_TYPE_LABEL[t], ref: v ? `${docs.find((d) => d.id === v.documentId)?.docNumber ?? "(no number)"} – ${v.revisionLabel}${accepted ? " (accepted by PO)" : ""}` : "Not received" };
  });
  const impact = new Map<string, number>();
  for (const i of issues) if (i.financialImpact !== null && i.parameter !== "totalAmount" && i.parameter !== "lineAmount") impact.set(i.impactCurrency ?? "?", (impact.get(i.impactCurrency ?? "?") ?? 0) + Number(i.financialImpact));
  const products = [...new Set(ws.matrix.filter((m) => m.parameter === "productName").map((m) => Object.values(m.values).filter(Boolean)[0] ?? m.product))].filter(Boolean) as string[];
  return {
    issues,
    docRefs,
    impact,
    products,
    matches: issues.filter((i) => i.status === "MATCH"),
    mismatches: issues.filter((i) => i.status === "MISMATCH"),
    critical: issues.filter((i) => i.status === "CRITICAL_MISMATCH" || (i.risk === "CRITICAL" && i.status !== "MATCH")),
    missing: issues.filter((i) => i.status === "MISSING_INFORMATION" || i.status === "NEEDS_HUMAN_REVIEW"),
    other: issues.filter((i) => i.status === "ADDITIONAL_CONDITION" || i.status === "SEMANTICALLY_EQUIVALENT"),
  };
}

export async function buildPdfReport(transactionId: string, generatedBy: string): Promise<Buffer | null> {
  const ws = await loadWorkspace(transactionId);
  if (!ws) return null;
  const d = reportData(ws);
  const doc = new PDFDocument({ size: "A4", margin: 40, bufferPages: true, info: { Title: `Commercial discrepancy report ${ws.txn.txnNumber}`, Author: COMPANY } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on("end", () => res(Buffer.concat(chunks))));
  const W = doc.page.width - 80;

  doc.rect(0, 0, doc.page.width, 70).fill("#0c2742");
  doc.fillColor("#7dd3fc").fontSize(9).text(COMPANY, 40, 18, { characterSpacing: 2 });
  doc.fillColor("#ffffff").fontSize(15).text("Commercial Discrepancy Report", 40, 32);
  doc.fontSize(8).text(APP, 40, 52);
  doc.fillColor("#000000").moveDown(2);
  doc.y = 85;

  const kv = (k: string, v: string) => { doc.font("Helvetica-Bold").fontSize(9).text(`${k}: `, { continued: true }).font("Helvetica").text(v); };
  kv("Transaction ID", ws.txn.txnNumber);
  kv("Title", ws.txn.title);
  kv("Customer", ws.txn.customer?.name ?? "Not set");
  kv("Status", ws.txn.status.replace(/_/g, " "));
  kv("Products", d.products.join("; ") || "—");
  kv("Generated", `${fmtDateTime(new Date())} by ${generatedBy}`);
  doc.moveDown(0.5);

  const heading = (t: string) => { if (doc.y > doc.page.height - 120) doc.addPage(); doc.moveDown(0.6).font("Helvetica-Bold").fontSize(11).fillColor("#123a61").text(t).fillColor("#000000").font("Helvetica").fontSize(9).moveDown(0.2); };

  heading("Document references");
  for (const r of d.docRefs) kv(r.type, r.ref);

  heading("Reconciliation summary");
  if (!ws.runs.length) doc.text("Reconciliation has not been run.");
  for (const r of ws.runs) {
    const s = r.summary as { overall: string; byStatus: Record<string, number> };
    kv(STAGE_LABEL[r.stage], `${s.overall} – ${Object.entries(s.byStatus).filter(([, n]) => n).map(([k, n]) => `${k.replace(/_/g, " ").toLowerCase()} ${n}`).join(", ")}${r.staleReason ? " (OUT OF DATE: " + r.staleReason + ")" : ""}`);
  }
  kv("Net financial impact", d.impact.size ? [...d.impact.entries()].map(([c, v]) => money(v, c)).join("; ") : "None calculable");

  const table = (title: string, rows: typeof d.issues, withAction = true) => {
    heading(`${title} (${rows.length})`);
    if (!rows.length) { doc.text("None."); return; }
    for (const r of rows) {
      if (doc.y > doc.page.height - 110) doc.addPage();
      const y0 = doc.y;
      doc.rect(40, y0, 3, 10).fill(STATUS_COLOR[r.status] ?? "#64748b").fillColor("#000000");
      doc.font("Helvetica-Bold").fontSize(9).text(`${STAGE_LABEL[r.stage]} · ${r.parameterLabel}${r.lineNo ? ` (line ${r.lineNo})` : ""} · ${r.status.replace(/_/g, " ")} · risk ${r.risk}`, 48, y0, { width: W - 8 });
      doc.font("Helvetica").fontSize(8.5);
      doc.text(`Basis: ${r.leftValue ?? "not specified"}   |   Compared: ${r.rightValue ?? "not specified"}`, 48, doc.y, { width: W - 8 });
      if (r.difference) doc.text(`Difference: ${r.difference}`, { width: W - 8 });
      if (r.financialImpact !== null) doc.text(`Financial impact: ${money(Number(r.financialImpact), r.impactCurrency)}`, { width: W - 8 });
      const src = [r.leftSource, r.rightSource].filter(Boolean).join(" | ");
      if (src) doc.fillColor("#475569").text(`Source: ${src}`, { width: W - 8 }).fillColor("#000000");
      if (withAction && r.suggestedAction) doc.text(`Corrective action: ${r.suggestedAction}`, { width: W - 8 });
      if (r.discrepancy) doc.fillColor("#475569").text(`Resolution: ${r.discrepancy.status.replace(/_/g, " ")}${r.discrepancy.resolvedBy ? ` by ${r.discrepancy.resolvedBy.name}` : ""}${r.discrepancy.resolutionNote ? ` – ${r.discrepancy.resolutionNote}` : ""}`, { width: W - 8 }).fillColor("#000000");
      doc.moveDown(0.4);
      doc.x = 40;
    }
  };
  table("Critical issues", d.critical);
  table("Mismatching fields", d.mismatches.filter((m) => !d.critical.includes(m)));
  table("Missing information / human review", d.missing);
  table("Additional conditions / equivalences", d.other);

  heading(`Matching fields (${d.matches.length})`);
  doc.fontSize(8).text(d.matches.map((m) => `${STAGE_LABEL[m.stage]}: ${m.parameterLabel}${m.lineNo ? ` (L${m.lineNo})` : ""}`).join(" · ") || "None.", { width: W });

  heading("Three-person verification status");
  for (const s of ws.verification.slots) {
    kv(`Verifier ${s.position} – ${s.label}`, s.record ? `${s.record.decision} by ${s.record.verifierName} at ${fmtDateTime(s.record.decidedAt)}${s.record.comments ? ` – "${s.record.comments}"` : ""}` : `Pending (${s.userName ?? "unassigned"})`);
  }
  doc.font("Helvetica-Bold").fontSize(10).fillColor(ws.verification.isFinal ? "#047857" : "#a16207").text(ws.verification.isFinal ? "FINAL APPROVED" : `NOT FINAL – ${ws.verification.approvedCount} of 3 approvals`).fillColor("#000000");
  doc.font("Helvetica").fontSize(7.5).fillColor("#64748b").text(`Approval snapshot hash: ${ws.snapshotHash}`);

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    doc.fontSize(7).fillColor("#64748b").text(`${COMPANY} · ${ws.txn.txnNumber} · Confidential · Page ${i + 1} of ${range.count}`, 40, doc.page.height - 30, { width: W, align: "center", lineBreak: false });
  }
  doc.end();
  return done;
}

export async function buildExcelReport(transactionId: string, generatedBy: string): Promise<Buffer | null> {
  const ws = await loadWorkspace(transactionId);
  if (!ws) return null;
  const d = reportData(ws);
  const wb = new ExcelJS.Workbook();
  wb.creator = COMPANY;
  wb.created = new Date();
  const fill = (hex: string) => ({ type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FF" + hex } });
  const ROW_FILL: Record<string, string> = { MATCH: "D1FAE5", CRITICAL_MISMATCH: "FEE2E2", MISMATCH: "FFEDD5", MISSING_INFORMATION: "FEF9C3", NEEDS_HUMAN_REVIEW: "FEF9C3", ADDITIONAL_CONDITION: "DBEAFE", SEMANTICALLY_EQUIVALENT: "DBEAFE" };

  const s = wb.addWorksheet("Summary");
  s.columns = [{ width: 32 }, { width: 90 }];
  s.addRow([COMPANY]).font = { bold: true, size: 14 };
  s.addRow(["Commercial Discrepancy Report"]).font = { bold: true };
  const rows: Array<[string, string]> = [
    ["Transaction ID", ws.txn.txnNumber], ["Title", ws.txn.title], ["Customer", ws.txn.customer?.name ?? ""], ["Status", ws.txn.status], ["Products", d.products.join("; ")],
    ...d.docRefs.map((r) => [r.type, r.ref] as [string, string]),
    ...ws.runs.map((r) => [STAGE_LABEL[r.stage], `${(r.summary as { overall: string }).overall}${r.staleReason ? " (out of date)" : ""}`] as [string, string]),
    ["Critical issues", String(d.critical.length)], ["Mismatches", String(d.mismatches.length)], ["Missing / review", String(d.missing.length)],
    ["Net financial impact", [...d.impact.entries()].map(([c, v]) => money(v, c)).join("; ") || "—"],
    ...ws.verification.slots.map((v) => [`Verifier ${v.position} – ${v.label}`, v.record ? `${v.record.decision} by ${v.record.verifierName} at ${fmtDateTime(v.record.decidedAt)}` : "Pending"] as [string, string]),
    ["Final status", ws.verification.isFinal ? "FINAL APPROVED" : "NOT FINAL"], ["Generated", `${fmtDateTime(new Date())} by ${generatedBy}`],
  ];
  for (const r of rows) s.addRow(r).getCell(1).font = { bold: true };

  const det = wb.addWorksheet("Reconciliation detail");
  det.columns = [
    { header: "Stage", key: "stage", width: 18 }, { header: "Parameter", key: "param", width: 26 }, { header: "Line", key: "line", width: 6 },
    { header: "Basis value", key: "left", width: 34 }, { header: "Compared value", key: "right", width: 34 }, { header: "Status", key: "status", width: 22 },
    { header: "Difference", key: "diff", width: 44 }, { header: "Financial impact", key: "impact", width: 16 }, { header: "Currency", key: "cur", width: 9 },
    { header: "Risk", key: "risk", width: 10 }, { header: "Source (basis)", key: "ls", width: 30 }, { header: "Source (compared)", key: "rs", width: 30 },
    { header: "Suggested action", key: "action", width: 50 }, { header: "Resolution", key: "res", width: 22 }, { header: "Resolution note", key: "note", width: 40 }, { header: "Method", key: "method", width: 14 },
  ];
  det.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  det.getRow(1).fill = fill("123A61");
  for (const i of d.issues) {
    const row = det.addRow({
      stage: STAGE_LABEL[i.stage], param: i.parameterLabel, line: i.lineNo ?? "", left: i.leftValue ?? "", right: i.rightValue ?? "", status: i.status, diff: i.difference ?? "",
      impact: i.financialImpact === null ? null : Number(i.financialImpact), cur: i.impactCurrency ?? "", risk: i.risk, ls: i.leftSource ?? "", rs: i.rightSource ?? "",
      action: i.suggestedAction ?? "", res: i.discrepancy?.status ?? "", note: i.discrepancy?.resolutionNote ?? "", method: i.method,
    });
    if (ROW_FILL[i.status]) row.fill = fill(ROW_FILL[i.status]);
  }
  det.autoFilter = { from: "A1", to: "P1" };
  det.views = [{ state: "frozen", ySplit: 1 }];

  const mx = wb.addWorksheet("Four-stage matrix");
  mx.columns = [{ header: "Product", key: "p", width: 26 }, { header: "Parameter", key: "k", width: 26 }, { header: "RFQ", key: "rfq", width: 28 }, { header: "Quotation", key: "q", width: 28 }, { header: "Purchase Order", key: "po", width: 28 }, { header: "Sales Order", key: "so", width: 28 }, { header: "Status", key: "s", width: 22 }];
  mx.getRow(1).font = { bold: true };
  for (const m of ws.matrix) {
    const row = mx.addRow({ p: m.product ?? "", k: m.parameterLabel, rfq: m.values.RFQ ?? "", q: m.values.QUOTATION ?? "", po: m.values.PO ?? "", so: m.values.SO ?? "", s: m.status });
    if (ROW_FILL[m.status]) row.fill = fill(ROW_FILL[m.status]);
  }

  const ap = wb.addWorksheet("Approvals");
  ap.columns = [{ header: "Position", width: 10 }, { header: "Verifier", width: 26 }, { header: "Decision", width: 12 }, { header: "Timestamp", width: 28 }, { header: "Comments", width: 50 }, { header: "Snapshot hash", width: 66 }, { header: "Invalidated", width: 28 }, { header: "Reason", width: 50 }];
  ap.getRow(1).font = { bold: true };
  for (const a of ws.allApprovals) ap.addRow([a.position, a.verifierName, a.decision, fmtDateTime(a.decidedAt), a.comments ?? "", a.snapshotHash, a.invalidatedAt ? fmtDateTime(a.invalidatedAt) : "", a.invalidatedReason ?? ""]);

  return Buffer.from(await wb.xlsx.writeBuffer());
}
