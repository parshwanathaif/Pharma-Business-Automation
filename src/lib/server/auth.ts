import "server-only";
import bcrypt from "bcryptjs";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "./db";
import { randomToken, sha256 } from "./crypto";
import { can, effectivePermissions, type Permission } from "./rbac";
import { audit } from "./audit";
import { AppError } from "./errors";

export const SESSION_COOKIE = "pls_session";
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

export class AuthError extends AppError {
  constructor(message: string, public status = 403) {
    super(message);
  }
}

function ttlHours() {
  return Math.max(1, Number(process.env.SESSION_TTL_HOURS ?? 12));
}

export async function clientIp(): Promise<string | null> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0].trim() ?? h.get("x-real-ip") ?? null;
}

export function validatePasswordPolicy(pw: string): string | null {
  if (pw.length < 10) return "Password must be at least 10 characters.";
  if (!/[A-Z]/.test(pw) || !/[a-z]/.test(pw) || !/\d/.test(pw)) return "Password must contain upper-case, lower-case and a digit.";
  return null;
}

export async function hashPassword(pw: string) {
  return bcrypt.hash(pw, 12);
}

export async function login(email: string, password: string): Promise<{ ok: true; mustReset: boolean } | { ok: false; error: string }> {
  const ip = await clientIp();
  const user = await db.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  const generic = "Invalid email or password.";
  if (!user) {
    await bcrypt.compare(password, "$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinv"); // timing equalisation
    await audit({ action: "auth.login_failed", entityType: "User", details: { email }, ip });
    return { ok: false, error: generic };
  }
  if (!user.isActive) return { ok: false, error: "This account is deactivated. Contact your administrator." };
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    return { ok: false, error: `Account locked after repeated failures. Try again after ${user.lockedUntil.toLocaleTimeString("en-IN")}.` };
  }
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) {
    const failed = user.failedLogins + 1;
    await db.user.update({
      where: { id: user.id },
      data: { failedLogins: failed, lockedUntil: failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60000) : null },
    });
    await audit({ actorId: user.id, action: "auth.login_failed", entityType: "User", entityId: user.id, ip });
    return { ok: false, error: generic };
  }
  const token = randomToken();
  const expiresAt = new Date(Date.now() + ttlHours() * 3600000);
  const h = await headers();
  await db.$transaction([
    db.session.create({ data: { tokenHash: sha256(token), userId: user.id, expiresAt, ipAddress: ip, userAgent: h.get("user-agent")?.slice(0, 300) } }),
    db.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } }),
  ]);
  await audit({ actorId: user.id, action: "auth.login", entityType: "User", entityId: user.id, ip });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: (process.env.APP_BASE_URL ?? "").startsWith("https://"),
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
  return { ok: true, mustReset: user.mustResetPassword };
}

export async function logout() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    const s = await db.session.findUnique({ where: { tokenHash: sha256(token) } });
    if (s) {
      await db.session.update({ where: { id: s.id }, data: { revokedAt: new Date() } });
      await audit({ actorId: s.userId, action: "auth.logout", entityType: "User", entityId: s.userId });
    }
  }
  jar.delete(SESSION_COOKIE);
}

export type CurrentUser = NonNullable<Awaited<ReturnType<typeof loadUser>>>;

async function loadUser(token: string) {
  const s = await db.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: { include: { permissions: true, verifierSlot: true } } },
  });
  if (!s || s.revokedAt || s.expiresAt < new Date() || !s.user.isActive) return null;
  const perms = effectivePermissions(s.user);
  return {
    id: s.user.id,
    email: s.user.email,
    name: s.user.name,
    roleCode: s.user.roleCode,
    isActive: s.user.isActive,
    mustResetPassword: s.user.mustResetPassword,
    verifierPosition: s.user.verifierSlot?.position ?? null,
    permissions: s.user.permissions,
    perms: [...perms],
    sessionId: s.id,
  };
}

/** Per-request cached current user (server components, actions, route handlers). */
export const getCurrentUser = cache(async () => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return loadUser(token);
});

/** For pages: redirect to /login when not authenticated. */
export async function requireUser(): Promise<CurrentUser> {
  const u = await getCurrentUser();
  if (!u) redirect("/login");
  if (u.mustResetPassword) redirect("/account/password?reset=1");
  return u;
}

export async function requirePagePermission(p: Permission): Promise<CurrentUser> {
  const u = await requireUser();
  if (!can(u, p)) redirect("/forbidden");
  return u;
}

/** For actions / API: throw instead of redirect. */
export async function assertPermission(p: Permission): Promise<CurrentUser> {
  const u = await getCurrentUser();
  if (!u) throw new AuthError("Not authenticated", 401);
  if (u.mustResetPassword) throw new AuthError("Password reset required", 403);
  if (!can(u, p)) throw new AuthError(`Permission denied: ${p}`, 403);
  return u;
}

export function hasPerm(u: CurrentUser | null, p: Permission): boolean {
  return !!u && u.perms.includes(p);
}
