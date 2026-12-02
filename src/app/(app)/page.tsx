import Link from "next/link";
import { requirePagePermission } from "@/lib/server/auth";
import { dashboardStats } from "@/lib/server/queries";
import { loadTxnCards } from "@/lib/server/cards";
import { ToneFilter, TxnCard } from "@/components/txn-card";

function Stat({ label, value, href, accent }: { label: string; value: number; href: string; accent?: boolean }) {
  return (
    <Link href={href} className="group rounded-2xl bg-stone-50 p-4 transition hover:bg-stone-100">
      <div className={`text-3xl font-extrabold tracking-tight ${accent && value > 0 ? "text-pls-red" : "text-pls-ink"}`}>{value}</div>
      <div className="mt-1 text-xs font-semibold text-stone-500 group-hover:text-pls-ink">{label}</div>
    </Link>
  );
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ tone?: string }> }) {
  const user = await requirePagePermission("transactions.view");
  const { tone } = await searchParams;
  const [s, cards] = await Promise.all([dashboardStats(), loadTxnCards({}, { take: 40, tone })]);
  const hour = Number(new Date().toLocaleString("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }));
  const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  return (
    <div className="space-y-10">
      <section>
        <p className="text-sm font-semibold text-pls-red">{greet}, {user.name.replace(/\[.*?\]\s*/g, "").split(" ")[0]}</p>
        <h1 className="mt-1 text-4xl font-extrabold tracking-tight text-pls-ink md:text-5xl">Every commercial document,<br className="hidden md:block" /> checked before it ships.</h1>
      </section>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Stat label="Total transactions" value={s.total} href="/transactions" />
        <Stat label="New RFQs" value={s.newRfqs} href="/transactions?status=RFQ_RECEIVED" />
        <Stat label="Quotations pending" value={s.quotationsPending} href="/transactions?status=QUOTATION_IN_PREPARATION" />
        <Stat label="POs received" value={s.posReceived} href="/transactions?status=PO_RECEIVED" />
        <Stat label="POs with discrepancies" value={s.poWithIssues} href="/reconciliation?stage=QUOTATION_VS_PO&open=1" accent />
        <Stat label="Sales Orders pending" value={s.soPending} href="/transactions?status=SO_IN_PREPARATION" />
        <Stat label="Reconciliation completed" value={s.reconCompleted} href="/transactions?tone=green" />
        <Stat label="Awaiting 3-person approval" value={s.awaitingApproval} href="/approvals" />
        <Stat label="Critical mismatches" value={s.critical} href="/reconciliation?critical=1" accent />
        <Stat label="Overdue actions" value={s.overdue} href="/transactions?overdue=1" accent />
      </section>

      <section className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-2xl font-extrabold tracking-tight text-pls-ink">Latest transactions</h2>
          <Link href="/transactions" className="text-sm font-semibold text-stone-500 hover:text-pls-ink">Browse all →</Link>
        </div>
        <ToneFilter current={tone} base="/" />
        {cards.length ? (
          <div className="columns-1 gap-5 sm:columns-2 lg:columns-3 2xl:columns-4">{cards.map((c) => <TxnCard key={c.id} t={c} />)}</div>
        ) : <p className="rounded-2xl bg-stone-50 p-8 text-center text-sm text-stone-500">No transactions in this colour.</p>}
      </section>
    </div>
  );
}
