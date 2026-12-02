"use server";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import { getCurrentUser, hashPassword, login, logout, validatePasswordPolicy } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";

export async function loginAction(_: unknown, form: FormData) {
  const email = String(form.get("email") ?? "");
  const password = String(form.get("password") ?? "");
  const next = String(form.get("next") ?? "/");
  if (!email || !password) return { error: "Enter email and password." };
  const r = await login(email, password);
  if (!r.ok) return { error: r.error };
  redirect(r.mustReset ? "/account/password?reset=1" : next.startsWith("/") && !next.startsWith("//") ? next : "/");
}

export async function logoutAction() {
  await logout();
  redirect("/login");
}

export async function changePasswordAction(_: unknown, form: FormData) {
  const u = await getCurrentUser();
  if (!u) redirect("/login");
  const current = String(form.get("current") ?? "");
  const next = String(form.get("next") ?? "");
  if (next !== String(form.get("confirm") ?? "")) return { error: "New passwords do not match." };
  const policy = validatePasswordPolicy(next);
  if (policy) return { error: policy };
  const user = await db.user.findUniqueOrThrow({ where: { id: u.id } });
  if (!(await bcrypt.compare(current, user.passwordHash))) return { error: "Current password is incorrect." };
  await db.$transaction([
    db.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(next), mustResetPassword: false } }),
    db.session.updateMany({ where: { userId: u.id, id: { not: u.sessionId }, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
  await audit({ actorId: u.id, action: "auth.password_changed", entityType: "User", entityId: u.id });
  redirect("/");
}
