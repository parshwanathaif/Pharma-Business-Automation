import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/server/auth";
import { LoginForm } from "./login-form";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (await getCurrentUser()) redirect("/");
  const { next } = await searchParams;
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-900 to-brand-700 p-4">
      <div className="w-full max-w-sm rounded-xl bg-white p-8 shadow-xl">
        <div className="mb-6 text-center">
          <div className="text-xs font-bold tracking-[0.2em] text-brand-700">PARSHWANATH LIFE SCIENCE</div>
          <h1 className="mt-1 text-lg font-semibold text-slate-900">PLS SMART COMMERCIAL CONTROL</h1>
          <p className="mt-1 text-xs text-slate-500">Authorised personnel only. Every action is logged.</p>
        </div>
        <LoginForm next={next ?? "/"} />
      </div>
    </div>
  );
}
