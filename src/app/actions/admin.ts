"use server";
import { revalidatePath } from "next/cache";
import type { RoleCode } from "@prisma/client";
import { Prisma } from "@prisma/client";
import { assertPermission, hashPassword, validatePasswordPolicy } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { randomToken } from "@/lib/server/crypto";
import { canManageRole, PERMISSIONS } from "@/lib/server/rbac";
import { DocumentError } from "@/lib/server/documents";
import { NOTIFICATION_TYPES } from "@/lib/server/notify";
import { FIELD_MAP } from "@/lib/domain/fields";
import { act, str } from "./util";
import type { ActionResult } from "@/components/action-form";

const ROLES: RoleCode[] = ["SUPER_ADMIN", "ADMIN", "VERIFIER", "EMPLOYEE", "VIEWER"];
const list = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

function tempPassword() {
  return `Pls-${randomToken(9)}9a`;
}

export async function createUserAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("users.manage");
    const role = str(f, "roleCode") as RoleCode;
    if (!ROLES.includes(role)) throw new DocumentError("Invalid role.");
    if (!canManageRole(u.roleCode, role)) throw new DocumentError("Only a Super Administrator can create Super Administrators.");
    const email = str(f, "email").toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new DocumentError("Valid email required.");
    if (await db.user.findUnique({ where: { email } })) throw new DocumentError("A user with this email exists.");
    const pw = tempPassword();
    const created = await db.user.create({ data: { email, name: str(f, "name") || email, roleCode: role, passwordHash: await hashPassword(pw), mustResetPassword: true } });
    await audit({ actorId: u.id, action: "user.create", entityType: "User", entityId: created.id, details: { email, role } });
    revalidatePath("/users");
    return `User created. One-time password: ${pw} — share it securely; the user must change it at first sign-in. It will not be shown again.`;
  });
}

export async function updateUserAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("users.manage");
    const id = str(f, "id");
    const target = await db.user.findUniqueOrThrow({ where: { id } });
    const role = (str(f, "roleCode") || target.roleCode) as RoleCode;
    if (!ROLES.includes(role)) throw new DocumentError("Invalid role.");
    if (!canManageRole(u.roleCode, target.roleCode) || !canManageRole(u.roleCode, role)) throw new DocumentError("You cannot modify this user's role.");
    const isActive = str(f, "isActive") === "1";
    if (id === u.id && (!isActive || role !== target.roleCode)) throw new DocumentError("You cannot deactivate yourself or change your own role.");
    if (target.roleCode === "SUPER_ADMIN" && (!isActive || role !== "SUPER_ADMIN")) {
      const others = await db.user.count({ where: { roleCode: "SUPER_ADMIN", isActive: true, id: { not: id } } });
      if (!others) throw new DocumentError("At least one active Super Administrator is required.");
    }
    await db.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { name: str(f, "name") || target.name, roleCode: role, isActive } });
      if (!isActive) {
        await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
        await tx.verifierSlot.updateMany({ where: { userId: id }, data: { userId: null } });
      }
      await audit({ actorId: u.id, action: "user.update", entityType: "User", entityId: id, details: { before: { name: target.name, role: target.roleCode, active: target.isActive }, after: { name: str(f, "name"), role, active: isActive } } }, tx);
    });
    revalidatePath("/users");
    return "User updated.";
  });
}

export async function resetAccessAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("users.manage");
    const id = str(f, "id");
    const target = await db.user.findUniqueOrThrow({ where: { id } });
    if (!canManageRole(u.roleCode, target.roleCode)) throw new DocumentError("You cannot reset this user.");
    const pw = tempPassword();
    await db.$transaction([
      db.user.update({ where: { id }, data: { passwordHash: await hashPassword(pw), mustResetPassword: true, failedLogins: 0, lockedUntil: null } }),
      db.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await audit({ actorId: u.id, action: "user.reset_access", entityType: "User", entityId: id });
    revalidatePath("/users");
    return `Access reset; all sessions signed out. One-time password: ${pw}`;
  });
}

export async function setPermissionAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("users.manage");
    const userId = str(f, "userId");
    const permission = str(f, "permission");
    const mode = str(f, "mode");
    if (!(permission in PERMISSIONS)) throw new DocumentError("Unknown permission.");
    const target = await db.user.findUniqueOrThrow({ where: { id: userId } });
    if (!canManageRole(u.roleCode, target.roleCode)) throw new DocumentError("You cannot change this user's permissions.");
    if (mode === "default") await db.userPermission.deleteMany({ where: { userId, permission } });
    else await db.userPermission.upsert({ where: { userId_permission: { userId, permission } }, create: { userId, permission, granted: mode === "grant" }, update: { granted: mode === "grant" } });
    await audit({ actorId: u.id, action: "user.permission", entityType: "User", entityId: userId, details: { permission, mode } });
    revalidatePath("/users");
    return "Permission updated.";
  });
}

export async function assignVerifierAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("verifiers.assign");
    const position = Number(str(f, "position"));
    const userId = str(f, "userId") || null;
    const label = str(f, "label");
    if (![1, 2, 3].includes(position)) throw new DocumentError("Invalid position.");
    if (userId) {
      const target = await db.user.findUniqueOrThrow({ where: { id: userId } });
      if (!target.isActive) throw new DocumentError("User is inactive.");
      const other = await db.verifierSlot.findUnique({ where: { userId } });
      if (other && other.position !== position) throw new DocumentError(`${target.name} already holds position ${other.position}. One person cannot hold two verifier positions.`);
    }
    const before = await db.verifierSlot.findUniqueOrThrow({ where: { position } });
    await db.verifierSlot.update({ where: { position }, data: { userId, ...(label ? { label } : {}) } });
    await audit({ actorId: u.id, action: "verifier.assign", entityType: "VerifierSlot", entityId: String(position), details: { from: before.userId, to: userId, label } });
    revalidatePath("/users");
    return "Verifier position updated.";
  });
}

export async function saveCustomerAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("masters.manage");
    const id = str(f, "id");
    const data = {
      name: str(f, "name"), gstNumber: str(f, "gstNumber") || null, billingAddress: str(f, "billingAddress") || null, deliveryAddress: str(f, "deliveryAddress") || null,
      contactPerson: str(f, "contactPerson") || null, contactEmail: str(f, "contactEmail") || null, contactPhone: str(f, "contactPhone") || null,
      emailDomains: list(str(f, "emailDomains")).map((d) => d.toLowerCase().replace(/^@/, "")), aliases: list(str(f, "aliases")), isActive: str(f, "isActive") !== "0",
    };
    if (!data.name) throw new DocumentError("Name is required.");
    if (id) await db.customer.update({ where: { id }, data });
    else {
      const n = (await db.counter.upsert({ where: { key: "CUST" }, create: { key: "CUST", value: (await db.customer.count()) + 1 }, update: { value: { increment: 1 } } })).value;
      await db.customer.create({ data: { ...data, code: `CUST-${String(n).padStart(4, "0")}` } });
    }
    await audit({ actorId: u.id, action: id ? "customer.update" : "customer.create", entityType: "Customer", entityId: id || null, details: data });
    revalidatePath("/masters/customers");
    return "Customer saved.";
  });
}

export async function saveProductAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("masters.manage");
    const id = str(f, "id");
    const data = { name: str(f, "name"), grade: str(f, "grade") || null, casNumber: str(f, "casNumber") || null, defaultUnit: str(f, "defaultUnit") || null, specification: str(f, "specification") || null, synonyms: list(str(f, "synonyms")), isActive: str(f, "isActive") !== "0" };
    if (!data.name) throw new DocumentError("Name is required.");
    if (id) await db.product.update({ where: { id }, data });
    else {
      const n = (await db.counter.upsert({ where: { key: "PRD" }, create: { key: "PRD", value: (await db.product.count()) + 1 }, update: { value: { increment: 1 } } })).value;
      await db.product.create({ data: { ...data, code: `PRD-${String(n).padStart(4, "0")}` } });
    }
    await audit({ actorId: u.id, action: id ? "product.update" : "product.create", entityType: "Product", entityId: id || null, details: data });
    revalidatePath("/masters/products");
    return "Product saved.";
  });
}

export async function saveToleranceAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("tolerances.manage");
    const id = str(f, "id");
    if (id) {
      await db.toleranceRule.update({ where: { id }, data: { isActive: false } });
      await audit({ actorId: u.id, action: "tolerance.deactivate", entityType: "ToleranceRule", entityId: id });
    } else {
      const parameter = str(f, "parameter");
      if (!FIELD_MAP[parameter] || !["quantity", "rate", "money"].includes(FIELD_MAP[parameter].kind)) throw new DocumentError("Tolerances apply to quantity, rate and amount parameters only.");
      const value = Number(str(f, "value"));
      if (!(value > 0)) throw new DocumentError("Tolerance must be positive.");
      if (!str(f, "reason")) throw new DocumentError("A business reason is required.");
      const kind = str(f, "kind") === "ABSOLUTE" ? "ABSOLUTE" : "PERCENT";
      const t = await db.toleranceRule.create({ data: { parameter, kind, value: new Prisma.Decimal(value), reason: str(f, "reason"), customerId: str(f, "customerId") || null, approvedById: u.id } });
      await audit({ actorId: u.id, action: "tolerance.create", entityType: "ToleranceRule", entityId: t.id, details: { parameter, kind, value, reason: str(f, "reason"), customerId: t.customerId } });
    }
    revalidatePath("/settings");
    return "Tolerance saved. Re-run reconciliation for it to apply.";
  });
}

export async function saveDocTypeAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("masters.manage");
    const code = str(f, "code").toUpperCase().replace(/[^A-Z0-9_]/g, "");
    if (!code) throw new DocumentError("Code required.");
    if (["RFQ", "QUOTATION", "PO", "SO"].includes(code) && str(f, "isActive") === "0") throw new DocumentError("Primary types cannot be deactivated.");
    const data = { label: str(f, "label") || code, stage: Number(str(f, "stage")) || 4, basisTypeCode: str(f, "basisTypeCode") || null, isActive: str(f, "isActive") !== "0" };
    await db.documentType.upsert({ where: { code }, create: { code, ...data, isPrimary: false }, update: data });
    await audit({ actorId: u.id, action: "doctype.save", entityType: "DocumentType", entityId: code, details: data });
    revalidatePath("/settings");
    return "Document type saved.";
  });
}

export async function savePrefsAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("transactions.view");
    for (const type of Object.keys(NOTIFICATION_TYPES)) {
      const on = f.get(`n_${type}`) === "1";
      await db.notificationPreference.upsert({ where: { userId_type: { userId: u.id, type } }, create: { userId: u.id, type, inApp: on }, update: { inApp: on } });
    }
    revalidatePath("/settings");
    return "Preferences saved.";
  });
}

export async function markNotificationsAction(_: ActionResult, f: FormData): Promise<ActionResult> {
  return act(async () => {
    const u = await assertPermission("transactions.view");
    const id = str(f, "id");
    await db.notification.updateMany({ where: { userId: u.id, readAt: null, ...(id ? { id } : {}) }, data: { readAt: new Date() } });
    revalidatePath("/notifications");
    return "Marked as read.";
  });
}

export { validatePasswordPolicy };
