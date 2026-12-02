import { requirePagePermission, hasPerm } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { ActionForm } from "@/components/action-form";
import { GenericBadge } from "@/components/badges";
import { assignVerifierAction, createUserAction, resetAccessAction, setPermissionAction, updateUserAction } from "@/app/actions/admin";
import { PERMISSIONS, ROLE_LABEL, ROLE_PERMISSIONS, canManageRole } from "@/lib/server/rbac";
import { fmtDateTime } from "@/lib/format";

const ROLES = Object.keys(ROLE_LABEL) as Array<keyof typeof ROLE_LABEL>;

export default async function Users() {
  const me = await requirePagePermission("users.manage");
  const [users, slots] = await Promise.all([
    db.user.findMany({ orderBy: [{ isActive: "desc" }, { name: "asc" }], include: { permissions: true, verifierSlot: true } }),
    db.verifierSlot.findMany({ orderBy: { position: "asc" }, include: { user: true } }),
  ]);
  const roleOptions = ROLES.filter((r) => canManageRole(me.roleCode, r));
  return (
    <div className="space-y-5">
      <h1 className="h1">User Master</h1>

      <section className="card p-4">
        <h2 className="h2">Verification positions</h2>
        <p className="mt-1 text-xs text-slate-500">Exactly one person per position; a person cannot hold two positions. Each verifier must sign in with their own account – approvals are bound to the signed-in user.</p>
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          {slots.map((s) => (
            <ActionForm key={s.position} action={assignVerifierAction} className="rounded-md border border-slate-200 p-3">
              <input type="hidden" name="position" value={s.position} />
              <div className="text-xs font-semibold text-slate-500 uppercase">Verifier {s.position}</div>
              <input name="label" defaultValue={s.label} className="input mt-1" disabled={!hasPerm(me, "verifiers.assign")} />
              <select name="userId" defaultValue={s.userId ?? ""} className="input mt-2" disabled={!hasPerm(me, "verifiers.assign")}>
                <option value="">— unassigned —</option>
                {users.filter((u) => u.isActive && u.roleCode !== "VIEWER").map((u) => <option key={u.id} value={u.id}>{u.name} ({ROLE_LABEL[u.roleCode]})</option>)}
              </select>
              {hasPerm(me, "verifiers.assign") && <button className="btn-primary mt-2">Save</button>}
            </ActionForm>
          ))}
        </div>
      </section>

      <details className="card p-4">
        <summary className="cursor-pointer font-semibold text-brand-700">+ Add user</summary>
        <ActionForm action={createUserAction} className="mt-3 grid gap-3 md:grid-cols-4" resetOnSuccess>
          <div><label className="label">Full name</label><input name="name" className="input" required /></div>
          <div><label className="label">Email (login)</label><input name="email" type="email" className="input" required /></div>
          <div><label className="label">Role</label><select name="roleCode" className="input" defaultValue="EMPLOYEE">{roleOptions.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></div>
          <div className="flex items-end"><button className="btn-primary">Create user</button></div>
        </ActionForm>
      </details>

      <section className="card divide-y divide-slate-100">
        {users.map((u) => {
          const editable = canManageRole(me.roleCode, u.roleCode);
          return (
            <details key={u.id} className="p-3">
              <summary className="flex cursor-pointer flex-wrap items-center gap-3 text-sm">
                <b>{u.name}</b><span className="text-slate-500">{u.email}</span><GenericBadge tone="blue">{ROLE_LABEL[u.roleCode]}</GenericBadge>
                {u.verifierSlot && <GenericBadge tone="green">Verifier {u.verifierSlot.position}</GenericBadge>}
                {!u.isActive && <GenericBadge tone="red">deactivated</GenericBadge>}
                {u.mustResetPassword && <GenericBadge tone="yellow">must reset password</GenericBadge>}
                {u.lockedUntil && u.lockedUntil > new Date() && <GenericBadge tone="red">locked</GenericBadge>}
                <span className="text-xs text-slate-500">last login {fmtDateTime(u.lastLoginAt)}</span>
              </summary>
              {editable ? (
                <div className="mt-3 space-y-3">
                  <ActionForm action={updateUserAction} className="grid gap-3 md:grid-cols-4">
                    <input type="hidden" name="id" value={u.id} />
                    <div><label className="label">Name</label><input name="name" defaultValue={u.name} className="input" /></div>
                    <div><label className="label">Role</label><select name="roleCode" defaultValue={u.roleCode} className="input">{roleOptions.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></div>
                    <div><label className="label">Status</label><select name="isActive" defaultValue={u.isActive ? "1" : "0"} className="input"><option value="1">Active</option><option value="0">Deactivated</option></select></div>
                    <div className="flex items-end"><button className="btn-primary">Save</button></div>
                  </ActionForm>
                  <ActionForm action={resetAccessAction} confirm={`Reset access for ${u.name}? All their sessions will be signed out.`}><input type="hidden" name="id" value={u.id} /><button className="btn-secondary">Reset access (one-time password)</button></ActionForm>
                  {u.roleCode !== "SUPER_ADMIN" && (
                    <details><summary className="cursor-pointer text-sm text-brand-700">Permissions ({u.permissions.length} override{u.permissions.length === 1 ? "" : "s"})</summary>
                      <table className="mt-2 w-full text-xs"><tbody>
                        {Object.entries(PERMISSIONS).map(([p, desc]) => {
                          const o = u.permissions.find((x) => x.permission === p);
                          const def = ROLE_PERMISSIONS[u.roleCode].includes(p as keyof typeof PERMISSIONS);
                          const eff = o ? o.granted : def;
                          return (
                            <tr key={p}><td className="td font-mono">{p}</td><td className="td">{desc}</td><td className="td">{eff ? <GenericBadge tone="green">allowed</GenericBadge> : <GenericBadge>denied</GenericBadge>}{o && <span className="ml-1 text-slate-500">(override)</span>}</td>
                              <td className="td"><ActionForm action={setPermissionAction} className="flex gap-1"><input type="hidden" name="userId" value={u.id} /><input type="hidden" name="permission" value={p} />
                                <select name="mode" defaultValue={o ? (o.granted ? "grant" : "deny") : "default"} className="input !py-0.5 text-xs"><option value="default">Role default ({def ? "allow" : "deny"})</option><option value="grant">Grant</option><option value="deny">Deny</option></select><button className="btn-secondary !py-0.5 text-xs">Set</button></ActionForm></td></tr>
                          );
                        })}
                      </tbody></table>
                    </details>
                  )}
                </div>
              ) : <p className="mt-2 text-xs text-slate-500">Only a Super Administrator can modify this account.</p>}
            </details>
          );
        })}
      </section>
    </div>
  );
}
