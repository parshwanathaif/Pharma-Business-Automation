import { redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/server/auth";
import { PasswordForm } from "./password-form";

export default async function PasswordPage({ searchParams }: { searchParams: Promise<{ reset?: string }> }) {
  const u = await getCurrentUser();
  if (!u) redirect("/login");
  const { reset } = await searchParams;
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="card w-full max-w-sm p-6">
        <h1 className="h1">Change password</h1>
        {reset && <p className="mt-2 rounded bg-yellow-50 p-2 text-sm text-yellow-800">Your administrator requires you to set a new password before continuing.</p>}
        <PasswordForm />
        {!u.mustResetPassword && <Link href="/" className="mt-3 block text-center text-sm text-brand-700">Cancel</Link>}
      </div>
    </div>
  );
}
