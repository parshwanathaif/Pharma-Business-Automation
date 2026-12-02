import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/server/auth";
import { LoginForm } from "./login-form";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (await getCurrentUser()) redirect("/");
  const { next } = await searchParams;
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="flex flex-col justify-between bg-white p-8 md:p-14">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/pls-logo.png" alt="Parshwanath Life Science" width={48} height={48} />
          <div className="leading-none"><div className="text-lg font-extrabold tracking-tight text-pls-ink">Parshwanath</div><div className="text-xs font-semibold tracking-[0.18em] text-pls-red uppercase">Life Science</div></div>
        </div>
        <div className="mx-auto w-full max-w-sm py-12">
          <h1 className="text-4xl font-extrabold tracking-tight text-pls-ink">Sign in</h1>
          <p className="mt-2 text-sm text-stone-500">PLS Smart Commercial Control. Authorised personnel only — every action is logged.</p>
          <div className="mt-8"><LoginForm next={next ?? "/"} /></div>
        </div>
        <p className="text-xs text-stone-400">© Parshwanath Life Science</p>
      </div>
      <div className="relative hidden overflow-hidden bg-pls-ink lg:block">
        <div className="absolute inset-y-0 left-0 w-1/2 bg-pls-red" />
        <div className="absolute inset-0 flex items-end p-14">
          <p className="max-w-md text-4xl leading-tight font-extrabold text-white">RFQ → Quotation → PO → Sales Order.<br /><span className="text-white/60">Every value traced. Every mismatch visible.</span></p>
        </div>
      </div>
    </div>
  );
}
