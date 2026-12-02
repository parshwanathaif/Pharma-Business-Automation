import { NextResponse } from "next/server";
import { assertPermission, AuthError } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { buildExcelReport, buildPdfReport } from "@/lib/server/reports";

export async function GET(_: Request, { params }: { params: Promise<{ id: string; format: string }> }) {
  try {
    const u = await assertPermission("reports.export");
    const { id, format } = await params;
    const t = await db.transaction.findUnique({ where: { id } });
    if (!t) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const pdf = format === "pdf";
    if (!pdf && format !== "xlsx") return NextResponse.json({ error: "Unknown format" }, { status: 404 });
    const buf = pdf ? await buildPdfReport(id, u.name) : await buildExcelReport(id, u.name);
    if (!buf) return NextResponse.json({ error: "Not found" }, { status: 404 });
    await audit({ actorId: u.id, action: `report.${format}`, entityType: "Transaction", entityId: id });
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "Content-Type": pdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${t.txnNumber}-discrepancy-report.${format}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
