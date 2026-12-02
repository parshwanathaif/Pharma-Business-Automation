"use client";
import { useActionState, useEffect, useRef } from "react";

export type ActionResult = { ok?: string; error?: string } | null;

export function ActionForm({
  action, children, className, resetOnSuccess, confirm,
}: {
  action: (prev: ActionResult, form: FormData) => Promise<ActionResult>;
  children: React.ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
  confirm?: string;
}) {
  const [state, run, pending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state?.ok && resetOnSuccess) ref.current?.reset(); }, [state, resetOnSuccess]);
  return (
    <form
      ref={ref}
      action={run}
      className={className}
      onSubmit={(e) => { if (confirm && !window.confirm(confirm)) e.preventDefault(); }}
    >
      <fieldset disabled={pending} className="contents">{children}</fieldset>
      {pending && <p className="mt-1 text-xs text-slate-500">Working…</p>}
      {state?.error && <p className="mt-2 rounded bg-red-50 p-2 text-sm text-red-700">{state.error}</p>}
      {state?.ok && <p className="mt-2 rounded bg-emerald-50 p-2 text-sm text-emerald-800">{state.ok}</p>}
    </form>
  );
}
