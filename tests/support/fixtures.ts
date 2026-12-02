import bcrypt from "bcryptjs";
import type { RoleCode } from "@prisma/client";
import { db } from "../../src/lib/server/db";
import { ingestDocument, setFieldValue } from "../../src/lib/server/documents";
import type { CurrentUser } from "../../src/lib/server/auth";
import { effectivePermissions } from "../../src/lib/server/rbac";

export async function resetDb() {
  const dbName = new URL(process.env.DATABASE_URL!).pathname.slice(1);
  if (!dbName.endsWith("_test")) throw new Error(`Refusing to truncate non-test database ${dbName}`);
  const tables = await db.$queryRawUnsafe<Array<{ tablename: string }>>(`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`);
  await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
  for (const [code, name] of [["SUPER_ADMIN", "Super"], ["ADMIN", "Admin"], ["VERIFIER", "Verifier"], ["EMPLOYEE", "Employee"], ["VIEWER", "Viewer"]] as const) {
    await db.role.create({ data: { code, name, description: name } });
  }
  await db.documentType.createMany({ data: [
    { code: "RFQ", label: "RFQ", stage: 1, basisTypeCode: null, isPrimary: true },
    { code: "QUOTATION", label: "Quotation", stage: 2, basisTypeCode: "RFQ", isPrimary: true },
    { code: "PO", label: "PO", stage: 3, basisTypeCode: "QUOTATION", isPrimary: true },
    { code: "SO", label: "SO", stage: 4, basisTypeCode: "PO", isPrimary: true },
    { code: "AMENDMENT", label: "Amendment", stage: 3, basisTypeCode: "PO", isPrimary: false },
  ] });
  for (let p = 1; p <= 3; p++) await db.verifierSlot.create({ data: { position: p, label: ["First Check", "Second Check", "Final Check"][p - 1] } });
}

const hash = bcrypt.hashSync("Test-Password-1", 4);
export async function makeUser(email: string, roleCode: RoleCode, slot?: number) {
  const u = await db.user.create({ data: { email, name: email.split("@")[0], roleCode, passwordHash: hash } });
  if (slot) await db.verifierSlot.update({ where: { position: slot }, data: { userId: u.id } });
  return u;
}

export async function asCurrent(userId: string): Promise<CurrentUser> {
  const u = await db.user.findUniqueOrThrow({ where: { id: userId }, include: { permissions: true, verifierSlot: true } });
  return { id: u.id, email: u.email, name: u.name, roleCode: u.roleCode, isActive: true as const, mustResetPassword: false, verifierPosition: u.verifierSlot?.position ?? null, permissions: u.permissions, perms: [...effectivePermissions(u)], sessionId: "test" };
}

type V = string | { text: string; unit?: string; currency?: string };
export async function manualDoc(transactionId: string, typeCode: string, docNumber: string, header: Record<string, V>, lines: Array<Record<string, V>>, actorId: string, documentId?: string) {
  const r = await ingestDocument({ transactionId, typeCode, docNumber, documentId, source: "MANUAL_ENTRY", text: null, actorId });
  const set = (k: string, ln: number | null, v: V) => setFieldValue({ versionId: r.versionId, fieldKey: k, lineNo: ln, value: typeof v === "string" ? { text: v } : v, note: "test", actorId });
  await set("documentNumber", null, docNumber);
  for (const [k, v] of Object.entries(header)) await set(k, null, v);
  for (const [i, l] of lines.entries()) for (const [k, v] of Object.entries(l)) await set(k, i + 1, v);
  await db.documentVersion.update({ where: { id: r.versionId }, data: { extractionStatus: "VERIFIED" } });
  return r.versionId;
}

export const kg = (n: number) => ({ text: `${n} KG`, unit: "KG" });
export const inr = (n: number) => ({ text: `INR ${n}/KG`, unit: "KG", currency: "INR" });
