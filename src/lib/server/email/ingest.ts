import "server-only";
import { simpleParser, type ParsedMail } from "mailparser";
import type { EmailClassification } from "@prisma/client";
import { db } from "../db";
import { audit } from "../audit";
import { sha256 } from "../crypto";
import { storage, storageKeyFor } from "../storage";
import { sanitizeFileName, validateFile } from "../files";
import { ai, aiConfigured } from "../ai";
import { notifyRoles } from "../notify";
import { createTransaction } from "../transactions";
import { ingestDocument, runExtraction } from "../documents";
import { CLASS_TO_DOCTYPE, classifyByRules } from "../../email/classify-rules";
import { normExact } from "../../recon/normalize";

export interface IngestEmailResult {
  messageId: string | null;
  outcome: "NEW" | "ALREADY_IMPORTED" | "DUPLICATE";
}

const AUTO_CONFIDENCE = 0.8;

function addr(p: ParsedMail["from"]): { address: string; name: string | null } {
  const v = Array.isArray(p) ? p[0]?.value[0] : p?.value[0];
  return { address: (v?.address ?? "unknown").toLowerCase(), name: v?.name || null };
}

function toList(p: ParsedMail["to"]): string[] {
  const arr = Array.isArray(p) ? p : p ? [p] : [];
  return arr.flatMap((a) => a.value.map((v) => (v.address ?? "").toLowerCase())).filter(Boolean);
}

/**
 * Store one raw RFC822 message. Idempotent per (account, provider id); a
 * message already imported through another account (same Message-ID or same
 * content) is recorded as DUPLICATE and not processed again.
 */
export async function ingestRawEmail(accountId: string, providerMessageId: string, raw: Buffer, threadId: string | null): Promise<IngestEmailResult> {
  const existing = await db.emailMessage.findUnique({ where: { accountId_providerMessageId: { accountId, providerMessageId } } });
  if (existing) return { messageId: existing.id, outcome: "ALREADY_IMPORTED" };

  const mail = await simpleParser(raw, { skipHtmlToText: false });
  const from = addr(mail.from);
  const body = (mail.text ?? (typeof mail.html === "string" ? mail.html.replace(/<[^>]+>/g, " ") : "") ?? "").slice(0, 200_000);
  const attachments = (mail.attachments ?? []).filter((a) => a.contentDisposition !== "inline" || /pdf|sheet|word|image/.test(a.contentType));
  const attHashes = attachments.map((a) => sha256(a.content));
  const contentHash = sha256([from.address, mail.subject ?? "", body.replace(/\s+/g, " ").trim(), ...attHashes.sort()].join("|"));
  const rfcId = mail.messageId ?? null;

  const dup = await db.emailMessage.findFirst({
    where: { OR: [...(rfcId ? [{ rfc822MessageId: rfcId }] : []), { contentHash }], duplicateOfId: null },
    orderBy: { createdAt: "asc" },
  });

  const msg = await db.emailMessage.create({
    data: {
      accountId,
      providerMessageId,
      rfc822MessageId: rfcId,
      threadId,
      inReplyTo: mail.inReplyTo ?? null,
      fromAddress: from.address,
      fromName: from.name,
      toAddresses: toList(mail.to),
      subject: mail.subject?.slice(0, 500) ?? null,
      receivedAt: mail.date ?? new Date(),
      bodyText: body,
      contentHash,
      status: dup ? "DUPLICATE" : "AWAITING_CLASSIFICATION",
      duplicateOfId: dup?.id ?? null,
      transactionId: dup?.transactionId ?? null,
    },
  });

  for (const a of attachments) {
    const name = sanitizeFileName(a.filename ?? "attachment");
    const check = validateFile(name, a.content);
    const sha = sha256(a.content);
    const key = storageKeyFor(sha, check.ext ?? name.split(".").pop() ?? "bin");
    if (!(await storage().exists(key))) await storage().put(key, a.content);
    await db.emailAttachment.upsert({
      where: { messageId_sha256: { messageId: msg.id, sha256: sha } },
      create: { messageId: msg.id, fileName: name, mimeType: check.mimeType ?? a.contentType, fileSize: a.content.length, sha256: sha, storageKey: key },
      update: {},
    });
  }
  await audit({ action: "email.received", entityType: "EmailMessage", entityId: msg.id, details: { from: from.address, subject: mail.subject, attachments: attachments.length, duplicateOf: dup?.id } });
  if (dup) return { messageId: msg.id, outcome: "DUPLICATE" };

  try {
    await processEmail(msg.id);
  } catch (e) {
    await db.emailMessage.update({ where: { id: msg.id }, data: { status: "FAILED", processingError: (e as Error).message.slice(0, 1000) } });
    await notifyRoles(["ADMIN", "SUPER_ADMIN"], { type: "PROCESSING_FAILED", title: `Email processing failed: ${mail.subject ?? "(no subject)"}`, body: (e as Error).message, link: `/email/inbox` });
  }
  return { messageId: msg.id, outcome: "NEW" };
}

/** PLS's own addresses: connected mailboxes plus ALLOWED_MAILBOXES. */
async function ownAddresses() {
  const accts = await db.emailAccount.findMany({ select: { emailAddress: true } });
  const env = (process.env.ALLOWED_MAILBOXES ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return [...new Set([...accts.map((a) => a.emailAddress.toLowerCase()), ...env])];
}

async function classify(m: { subject: string | null; fromAddress: string; bodyText: string | null }, attachmentNames: string[]) {
  const rules = classifyByRules({ subject: m.subject ?? "", body: m.bodyText ?? "", attachmentNames, fromAddress: m.fromAddress, ownAddresses: await ownAddresses() });
  const base = { references: rules.references, followUp: rules.followUp };
  // internal mail and follow-ups on existing documents are decided deterministically
  if (rules.followUp || rules.reason.startsWith("Sent from a PLS mailbox") || rules.reason.startsWith("Internal")) {
    return { ...base, classification: rules.classification, confidence: Math.max(rules.confidence, AUTO_CONFIDENCE), reason: rules.reason };
  }
  if (!aiConfigured()) return { ...base, classification: rules.classification, confidence: rules.confidence, reason: rules.reason + " (AI not configured)" };
  try {
    const r = await ai().classifyEmail({ subject: m.subject ?? "", from: m.fromAddress, body: m.bodyText ?? "", attachmentNames });
    return { ...base, classification: r.data.classification, confidence: r.data.confidence, reason: `AI: ${r.data.reason}`, references: [...new Set([...r.data.referencedDocumentNumbers, ...rules.references])] };
  } catch (e) {
    return { ...base, classification: rules.classification, confidence: Math.min(rules.confidence, 0.6), reason: `${rules.reason} (AI failed: ${(e as Error).message.slice(0, 100)})` };
  }
}

/** Find the transaction an email belongs to. Returns null when not certain. */
async function matchTransaction(msgId: string, references: string[]): Promise<{ id: string; how: string } | null> {
  const m = await db.emailMessage.findUniqueOrThrow({ where: { id: msgId } });
  // 1. same thread / reply chain
  const thread = await db.emailMessage.findFirst({
    where: {
      id: { not: msgId },
      transactionId: { not: null },
      OR: [...(m.threadId ? [{ threadId: m.threadId, accountId: m.accountId }] : []), ...(m.inReplyTo ? [{ rfc822MessageId: m.inReplyTo }] : [])],
    },
    orderBy: { receivedAt: "desc" },
  });
  if (thread?.transactionId) return { id: thread.transactionId, how: "email thread" };
  // 2. referenced document numbers
  const refs = references.map(normExact).filter((r) => r.length >= 4);
  if (refs.length) {
    const docs = await db.document.findMany({ where: { docNumber: { not: null } }, select: { docNumber: true, transactionId: true } });
    const hits = new Set(docs.filter((d) => refs.some((r) => r.includes(normExact(d.docNumber)) && normExact(d.docNumber).length >= 4)).map((d) => d.transactionId));
    if (hits.size === 1) return { id: [...hits][0], how: "referenced document number" };
  }
  // 3. customer domain with exactly one open transaction
  const domain = m.fromAddress.split("@")[1];
  if (domain && !/^(gmail|yahoo|outlook|hotmail|rediffmail)\./.test(domain)) {
    const cust = await db.customer.findMany({ where: { emailDomains: { has: domain } } });
    if (cust.length === 1) {
      const open = await db.transaction.findMany({ where: { customerId: cust[0].id, status: { notIn: ["FINAL_APPROVED", "CANCELLED", "REJECTED"] } }, select: { id: true } });
      if (open.length === 1) return { id: open[0].id, how: "customer domain (single open transaction)" };
    }
  }
  return null;
}

async function customerFor(fromAddress: string) {
  const domain = fromAddress.split("@")[1];
  if (!domain) return null;
  const byDomain = await db.customer.findMany({ where: { emailDomains: { has: domain } } });
  if (byDomain.length === 1) return byDomain[0];
  const byEmail = await db.customer.findFirst({ where: { contactEmail: fromAddress } });
  return byEmail;
}

/** Turn an email into documents on a transaction (attachments, or the body if there are none). */
export async function attachEmailToTransaction(msgId: string, transactionId: string, typeCode: string, revisionOf: string | null, actorId: string | null) {
  const m = await db.emailMessage.findUniqueOrThrow({ where: { id: msgId }, include: { attachments: true } });
  const created: string[] = [];
  const docs = m.attachments;
  for (const a of docs) {
    const data = await storage().get(a.storageKey);
    if (!validateFile(a.fileName, data).ok) continue;
    let documentId = revisionOf;
    if (!documentId) {
      // a revised PO / quotation of an existing document becomes its next revision
      const existing = await db.document.findFirst({ where: { transactionId, typeCode }, orderBy: { createdAt: "desc" } });
      if (existing && ["REVISED_QUOTATION", "REVISED_PURCHASE_ORDER", "AMENDMENT"].includes(m.classification)) documentId = existing.id;
    }
    const r = await ingestDocument({ transactionId, typeCode, documentId, source: "EMAIL_ATTACHMENT", file: { name: a.fileName, data }, emailMessageId: m.id, actorId });
    await db.emailAttachment.update({ where: { id: a.id }, data: { documentVersionId: r.versionId } });
    if (!r.duplicate) created.push(r.versionId);
  }
  if (!created.length && !m.attachments.length && m.bodyText?.trim()) {
    const r = await ingestDocument({
      transactionId, typeCode, documentId: revisionOf, source: "EMAIL_BODY",
      text: `From: ${m.fromAddress}\nDate: ${m.receivedAt.toISOString()}\nSubject: ${m.subject ?? ""}\n\n${m.bodyText}`,
      emailMessageId: m.id, actorId,
    });
    if (!r.duplicate) created.push(r.versionId);
  }
  await db.emailMessage.update({ where: { id: m.id }, data: { transactionId, status: "MATCHED" } });
  await audit({ actorId, action: "email.attached", entityType: "EmailMessage", entityId: m.id, details: { transactionId, typeCode, versions: created } });
  for (const v of created) await runExtraction(v, actorId);
  return created;
}

export async function processEmail(msgId: string) {
  const m = await db.emailMessage.findUniqueOrThrow({ where: { id: msgId }, include: { attachments: true } });
  const c = await classify(m, m.attachments.map((a) => a.fileName));
  await db.emailMessage.update({
    where: { id: msgId },
    data: { classification: c.classification as EmailClassification, classificationConfidence: c.confidence, classificationReason: c.reason.slice(0, 1000) },
  });
  const map = CLASS_TO_DOCTYPE[c.classification as keyof typeof CLASS_TO_DOCTYPE];
  if (!map || c.followUp) {
    // correspondence about an existing RFQ / order: link it to its transaction, never create documents from it
    const match = c.classification === "OTHER_CORRESPONDENCE" && c.reason.includes("PLS mailbox") ? null : await matchTransaction(msgId, c.references);
    if (match) {
      await db.emailMessage.update({ where: { id: msgId }, data: { transactionId: match.id, status: "MATCHED" } });
      await audit({ action: "email.correspondence_linked", entityType: "EmailMessage", entityId: msgId, details: { transactionId: match.id, how: match.how, reason: c.reason } });
      return;
    }
    await db.emailMessage.update({ where: { id: msgId }, data: { status: c.followUp ? "UNMATCHED" : c.confidence >= AUTO_CONFIDENCE ? "IGNORED" : "AWAITING_REVIEW" } });
    return;
  }
  if (c.classification === "RFQ") await notifyRoles(["ADMIN", "SUPER_ADMIN", "EMPLOYEE"], { type: "RFQ_RECEIVED", title: `New RFQ: ${m.subject ?? m.fromAddress}`, body: `From ${m.fromAddress}`, link: `/email/inbox` });
  if (c.classification === "PURCHASE_ORDER" || c.classification === "REVISED_PURCHASE_ORDER") await notifyRoles(["ADMIN", "SUPER_ADMIN", "EMPLOYEE"], { type: "PO_RECEIVED", title: `${c.classification === "REVISED_PURCHASE_ORDER" ? "Revised" : "New"} PO: ${m.subject ?? m.fromAddress}`, body: `From ${m.fromAddress}`, link: `/email/inbox` });

  if (c.confidence < AUTO_CONFIDENCE) {
    await db.emailMessage.update({ where: { id: msgId }, data: { status: "AWAITING_REVIEW" } });
    return;
  }
  const match = await matchTransaction(msgId, c.references);
  if (match) {
    await attachEmailToTransaction(msgId, match.id, map.type, null, null);
    await audit({ action: "email.auto_matched", entityType: "EmailMessage", entityId: msgId, details: { transactionId: match.id, how: match.how } });
    return;
  }
  if (c.classification === "RFQ") {
    // a new enquiry opens a new transaction (recording only - nothing is sent)
    const cust = await customerFor(m.fromAddress);
    const t = await createTransaction({ title: (m.subject ?? `RFQ from ${m.fromAddress}`).slice(0, 200), customerId: cust?.id ?? null }, null);
    await attachEmailToTransaction(msgId, t.id, "RFQ", null, null);
    await audit({ action: "email.rfq_transaction_created", entityType: "EmailMessage", entityId: msgId, details: { transactionId: t.id } });
    return;
  }
  await db.emailMessage.update({ where: { id: msgId }, data: { status: "UNMATCHED" } });
}
