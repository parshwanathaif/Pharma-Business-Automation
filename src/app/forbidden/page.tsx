import Link from "next/link";
export default function Forbidden() {
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="card max-w-md p-8 text-center">
        <h1 className="h1">Access denied</h1>
        <p className="mt-2 text-sm text-slate-600">Your role does not permit this page. Contact an administrator if you need access.</p>
        <Link href="/" className="btn-primary mt-4">Back to dashboard</Link>
      </div>
    </div>
  );
}
