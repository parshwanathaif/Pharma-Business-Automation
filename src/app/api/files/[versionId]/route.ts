import { NextResponse } from "next/server";
import { assertPermission, AuthError } from "@/lib/server/auth";
import { getVersionFile } from "@/lib/server/documents";
import { audit } from "@/lib/server/audit";

export async function GET(req: Request, { params }: { params: Promise<{ versionId: string }> }) {
  try {
    const u = await assertPermission("transactions.view");
    const { versionId } = await params;
    const f = await getVersionFile(versionId);
    if (!f) return NextResponse.json({ error: "No file" }, { status: 404 });
    const download = new URL(req.url).searchParams.get("download") === "1";
    if (download) await audit({ actorId: u.id, action: "document.download", entityType: "DocumentVersion", entityId: versionId });
    const inlineOk = !download && (f.mime === "application/pdf" || f.mime.startsWith("image/"));
    return new NextResponse(new Uint8Array(f.data), {
      headers: {
        "Content-Type": f.mime,
        "Content-Disposition": `${inlineOk ? "inline" : "attachment"}; filename="${encodeURIComponent(f.name)}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        // stored files are magic-byte validated (never HTML); sandbox everything except PDFs, which browsers refuse to render sandboxed
        ...(f.mime === "application/pdf" ? {} : { "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; sandbox" }),
        // allow the PDF to be embedded in our own document viewer only
        "X-Frame-Options": "SAMEORIGIN",
      },
    });
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
}
