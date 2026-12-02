import type { RoleCode } from "@prisma/client";

export const PERMISSIONS = {
  "transactions.view": "View transactions and documents",
  "transactions.create": "Create transactions",
  "transactions.edit": "Edit transaction details, status and assignment",
  "documents.upload": "Upload / enter / revise documents",
  "documents.correct": "Correct AI-extracted values",
  "documents.basis": "Select basis document version (e.g. quotation revision a PO accepts)",
  "recon.run": "Run reconciliation",
  "discrepancies.resolve": "Confirm equivalences / accept documented exceptions",
  "approvals.verify": "Record verification (must also hold a verifier position)",
  "email.view": "View email inbox",
  "email.manage": "Connect / disconnect email accounts, triage emails",
  "masters.manage": "Manage customers, products, master data and document types",
  "tolerances.manage": "Create / approve reconciliation tolerances",
  "users.manage": "Add, edit, deactivate users, reset access, assign roles",
  "verifiers.assign": "Assign the three verifier positions",
  "audit.view": "View audit logs",
  "reports.export": "Download PDF / Excel reports",
  "settings.manage": "Manage system settings",
} as const;

export type Permission = keyof typeof PERMISSIONS;
const ALL = Object.keys(PERMISSIONS) as Permission[];

export const ROLE_PERMISSIONS: Record<RoleCode, Permission[]> = {
  SUPER_ADMIN: ALL,
  ADMIN: ALL.filter((p) => p !== "approvals.verify" && p !== "settings.manage"),
  VERIFIER: ["transactions.view", "approvals.verify", "discrepancies.resolve", "email.view", "reports.export"],
  EMPLOYEE: [
    "transactions.view", "transactions.create", "transactions.edit", "documents.upload", "documents.correct",
    "documents.basis", "recon.run", "email.view", "reports.export",
  ],
  VIEWER: ["transactions.view", "reports.export"],
};

export const ROLE_LABEL: Record<RoleCode, string> = {
  SUPER_ADMIN: "Super Administrator",
  ADMIN: "Administrator",
  VERIFIER: "Verifier",
  EMPLOYEE: "Employee",
  VIEWER: "Viewer",
};

export interface PermissionSubject {
  roleCode: RoleCode;
  permissions?: Array<{ permission: string; granted: boolean }>;
  isActive: boolean;
}

export function effectivePermissions(u: PermissionSubject): Set<Permission> {
  if (!u.isActive) return new Set();
  const set = new Set<Permission>(ROLE_PERMISSIONS[u.roleCode]);
  for (const o of u.permissions ?? []) {
    if (!(o.permission in PERMISSIONS)) continue;
    // SUPER_ADMIN cannot be reduced below full access by overrides
    if (u.roleCode === "SUPER_ADMIN") continue;
    if (o.granted) set.add(o.permission as Permission);
    else set.delete(o.permission as Permission);
  }
  return set;
}

export function can(u: PermissionSubject, p: Permission): boolean {
  return effectivePermissions(u).has(p);
}

/** Admins may not create / modify super administrators. */
export function canManageRole(actor: RoleCode, target: RoleCode): boolean {
  if (actor === "SUPER_ADMIN") return true;
  if (actor === "ADMIN") return target !== "SUPER_ADMIN";
  return false;
}
