"use client";
import { useActionState } from "react";
import { changePasswordAction } from "@/app/actions/auth";

export function PasswordForm() {
  const [state, action, pending] = useActionState(changePasswordAction, null);
  return (
    <form action={action} className="mt-4 space-y-3">
      <div><label className="label">Current password</label><input className="input" type="password" name="current" required autoComplete="current-password" /></div>
      <div><label className="label">New password</label><input className="input" type="password" name="next" required autoComplete="new-password" /></div>
      <div><label className="label">Confirm new password</label><input className="input" type="password" name="confirm" required autoComplete="new-password" /></div>
      <p className="text-xs text-slate-500">Minimum 10 characters with upper-case, lower-case and a digit.</p>
      {state?.error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{state.error}</p>}
      <button className="btn-primary w-full" disabled={pending}>Update password</button>
    </form>
  );
}
