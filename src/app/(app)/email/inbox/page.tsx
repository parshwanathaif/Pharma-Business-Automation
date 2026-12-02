import Link from "next/link";
import type { EmailClassification, EmailProcessingStatus, Prisma } from "@prisma/client";
import { requirePagePermission } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { GenericBadge } from "@/components/badges";
import { fmtDateTime } from "@/lib/format";

const STATUS_TONE: Record<string, "green" | "red" | "yellow" | "slate" | "blue" | "orange"> = { MATCHED: "green", FAILED: "red", AWAITING_REVIEW: "yellow", AWAITING_CLASSIFICATION: "yellow", UNMATCHED: "orange", DUPLICATE: "slate", IGNORED: "slate", RECEIVED: "blue" };

export default async function Inbox({ searchParams }: { searchParams: Promise<{ status?: string; cls?: string }> }) {
  await requirePagePermission("email.view");
  const sp = await searchParams;
  const since = new Date(Date.now() - 7 * 86400000);
  const [newRfq, newPo, awaitingClass, awaitingReview, unmatched, failed] = await Promise.all([
    db.emailMessage.count({ where: { classification: "RFQ", receivedAt: { gte: since }, duplicateOfId: null } }),
    db.emailMessage.count({ where: { classification: { in: ["PURCHASE_ORDER", "REVISED_PURCHASE_ORDER"] }, receivedAt: { gte: since }, duplicateOfId: null } }),
    db.emailMessage.count({ where: { status: "AWAITING_CLASSIFICATION" } }),
    db.emailMessage.count({ where: { status: "AWAITING_REVIEW" } }),
    db.emailMessage.count({ where: { status: "UNMATCHED" } }),
    db.emailMessage.count({ where: { status: "FAILED" } }),
  ]);
  const where: Prisma.EmailMessageWhereInput = { ...(sp.status ? { status: sp.status as EmailProcessingStatus } : {}), ...(sp.cls ? { classification: { in: sp.cls.split(",") as EmailClassification[] } } : {}) };
  const msgs = await db.emailMessage.findMany({ where, orderBy: { receivedAt: "desc" }, take: 200, include: { account: true, transaction: true, _count: { select: { attachments: true } } } });
  const Tile = ({ label, n, href, tone }: { label: string; n: number; href: string; tone: string }) => <Link href={href} className={`card border-l-4 p-3 ${tone}`}><div className="text-xs font-semibold text-slate-500 uppercase">{label}</div><div className="text-2xl font-bold">{n}</div></Link>;
  return (
    <div className="space-y-4">
      <h1 className="h1">RFQ &amp; Order Inbox</h1>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile label="New RFQs (7 days)" n={newRfq} href="?cls=RFQ" tone="border-l-brand-600" />
        <Tile label="New POs (7 days)" n={newPo} href="?cls=PURCHASE_ORDER,REVISED_PURCHASE_ORDER" tone="border-l-violet-500" />
        <Tile label="Awaiting classification" n={awaitingClass} href="?status=AWAITING_CLASSIFICATION" tone="border-l-yellow-400" />
        <Tile label="Awaiting review" n={awaitingReview} href="?status=AWAITING_REVIEW" tone="border-l-yellow-400" />
        <Tile label="Unmatched emails" n={unmatched} href="?status=UNMATCHED" tone="border-l-orange-500" />
        <Tile label="Processing failures" n={failed} href="?status=FAILED" tone="border-l-red-600" />
      </div>
      <div className="card overflow-x-auto">
        <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2"><h2 className="h2">Messages {sp.status || sp.cls ? <Link href="/email/inbox" className="ml-2 text-xs font-normal text-brand-700">clear filter</Link> : null}</h2></div>
        <table className="w-full">
          <thead><tr><th className="th">Received</th><th className="th">From</th><th className="th">Subject</th><th className="th">Classification</th><th className="th">Status</th><th className="th">Transaction</th></tr></thead>
          <tbody>
            {msgs.map((m) => (
              <tr key={m.id} className="hover:bg-slate-50">
                <td className="td text-xs whitespace-nowrap">{fmtDateTime(m.receivedAt)}<div className="text-slate-400">{m.account.emailAddress}</div></td>
                <td className="td text-sm">{m.fromName ?? ""}<div className="text-xs text-slate-500">{m.fromAddress}</div></td>
                <td className="td"><Link className="text-brand-700" href={`/email/inbox/${m.id}`}>{m.subject ?? "(no subject)"}</Link>{m._count.attachments > 0 && <span className="ml-1 text-xs text-slate-500">📎{m._count.attachments}</span>}</td>
                <td className="td text-xs">{m.classification.replace(/_/g, " ")}{m.classificationConfidence !== null && <span className="text-slate-500"> ({Math.round(m.classificationConfidence * 100)}%)</span>}</td>
                <td className="td"><GenericBadge tone={STATUS_TONE[m.status]}>{m.status.replace(/_/g, " ")}</GenericBadge></td>
                <td className="td">{m.transaction ? <Link className="text-brand-700" href={`/transactions/${m.transaction.id}`}>{m.transaction.txnNumber}</Link> : "—"}</td>
              </tr>
            ))}
            {!msgs.length && <tr><td className="td text-slate-500" colSpan={6}>No messages. Connect an account under Email Integration.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
