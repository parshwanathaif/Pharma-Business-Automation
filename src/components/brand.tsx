import Link from "next/link";

export function BrandMark({ size = 40, withName = true }: { size?: number; withName?: boolean }) {
  return (
    <Link href="/" className="flex shrink-0 items-center gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/pls-logo.png" alt="Parshwanath Life Science" width={size} height={size} className="rounded-md" />
      {withName && (
        <span className="hidden leading-none sm:block">
          <span className="block text-[15px] font-extrabold tracking-tight text-pls-ink">Parshwanath</span>
          <span className="block text-[11px] font-semibold tracking-[0.18em] text-pls-red uppercase">Life Science</span>
        </span>
      )}
    </Link>
  );
}
