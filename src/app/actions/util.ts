import "server-only";
import { AppError } from "@/lib/server/errors";
import type { ActionResult } from "@/components/action-form";

/** Convert expected errors into form messages; unexpected errors are logged and hidden. */
export async function act(fn: () => Promise<string | void>): Promise<ActionResult> {
  try {
    const ok = await fn();
    return { ok: ok || "Saved." };
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")) throw e;
    if (e instanceof AppError) return { error: e.message };
    // provider errors (Gmail / Yahoo / AI) carry useful operator messages but never internals of our DB
    const err = e as Error;
    console.error(err);
    if (err?.message && !/prisma|invalid `|database|ECONN|at \//i.test(err.message)) return { error: `Operation failed: ${err.message.slice(0, 300)}` };
    return { error: "Unexpected error. The incident was logged." };
  }
}

export const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v.trim() : "";
};
export const optNum = (f: FormData, k: string) => {
  const v = str(f, k);
  if (!v) return null;
  const n = Number(v.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};
