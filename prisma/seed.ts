/**
 * Seed: reference data, initial super administrator and (optionally) sample
 * transactions for testing. Run: npm run db:seed
 * Sample data is clearly labelled "[SAMPLE]" and uses manually entered values
 * (origin MANUAL) - it never simulates AI output or email connections.
 */
import { PrismaClient, type RoleCode } from "@prisma/client";
import bcrypt from "bcryptjs";
import { ingestDocument, setFieldValue } from "../src/lib/server/documents";
import { createTransaction } from "../src/lib/server/transactions";
import { reconcileTransaction } from "../src/lib/server/reconciliation";
import { db } from "../src/lib/server/db";

const prisma: PrismaClient = db;

const ROLES: Array<{ code: RoleCode; name: string; description: string }> = [
  { code: "SUPER_ADMIN", name: "Super Administrator", description: "Complete access" },
  { code: "ADMIN", name: "Administrator", description: "User management and transaction control" },
  { code: "VERIFIER", name: "Verifier", description: "Document review and approval" },
  { code: "EMPLOYEE", name: "Employee", description: "Upload and prepare documents" },
  { code: "VIEWER", name: "Viewer", description: "Read-only access" },
];

const DOC_TYPES = [
  { code: "RFQ", label: "RFQ (Request for Quotation)", stage: 1, basisTypeCode: null, isPrimary: true },
  { code: "QUOTATION", label: "Quotation", stage: 2, basisTypeCode: "RFQ", isPrimary: true },
  { code: "PO", label: "Purchase Order", stage: 3, basisTypeCode: "QUOTATION", isPrimary: true },
  { code: "SO", label: "Sales Order", stage: 4, basisTypeCode: "PO", isPrimary: true },
  { code: "CO", label: "Confirmation Order", stage: 4, basisTypeCode: "PO", isPrimary: false },
  { code: "AMENDMENT", label: "Amendment", stage: 3, basisTypeCode: "PO", isPrimary: false },
];

const MASTER = [
  ...["KG", "G", "MG", "MT", "QTL", "LTR", "ML", "KL", "NOS"].map((c, i) => ({ category: "UNIT", code: c, label: c, sortOrder: i })),
  ...["DRUM", "BAG", "IBC", "TANKER", "CONTAINER", "CARBOY"].map((c, i) => ({ category: "PACKAGE_TYPE", code: c, label: c, sortOrder: i })),
  ...["IP", "BP", "USP", "EP", "JP", "AR", "LR", "TECHNICAL", "FOOD"].map((c, i) => ({ category: "GRADE", code: c, label: c, sortOrder: i })),
  ...["INR", "USD", "EUR", "GBP"].map((c, i) => ({ category: "CURRENCY", code: c, label: c, sortOrder: i })),
];

async function base() {
  for (const r of ROLES) await prisma.role.upsert({ where: { code: r.code }, create: r, update: { name: r.name, description: r.description } });
  for (const d of DOC_TYPES) await prisma.documentType.upsert({ where: { code: d.code }, create: d, update: d });
  for (const m of MASTER) await prisma.masterData.upsert({ where: { category_code: { category: m.category, code: m.code } }, create: m, update: { label: m.label } });
  const labels = ["First Check", "Second Check", "Final Check"];
  for (let p = 1; p <= 3; p++) await prisma.verifierSlot.upsert({ where: { position: p }, create: { position: p, label: labels[p - 1] }, update: {} });

  const email = (process.env.SEED_ADMIN_EMAIL ?? "admin@pls.local").toLowerCase();
  const pw = process.env.SEED_ADMIN_PASSWORD;
  if (!pw) throw new Error("Set SEED_ADMIN_PASSWORD to create the initial super administrator.");
  const existing = await prisma.user.findUnique({ where: { email } });
  if (!existing) {
    await prisma.user.create({ data: { email, name: "System Administrator", passwordHash: await bcrypt.hash(pw, 12), roleCode: "SUPER_ADMIN", mustResetPassword: process.env.NODE_ENV === "production" } });
    console.log(`Created super administrator ${email}`);
  }
}

// ---------------------------------------------------------------------------
// sample data
// ---------------------------------------------------------------------------

type V = string | { text: string; unit?: string; currency?: string; number?: number };
type DocSpec = { header: Record<string, V>; lines: Array<Record<string, V>> };

async function enterDoc(transactionId: string, typeCode: string, docNumber: string, spec: DocSpec, actorId: string, documentId?: string) {
  const r = await ingestDocument({ transactionId, typeCode, documentId, docNumber, source: "MANUAL_ENTRY", text: null, actorId });
  const set = (fieldKey: string, lineNo: number | null, v: V) =>
    setFieldValue({ versionId: r.versionId, fieldKey, lineNo, value: typeof v === "string" ? { text: v } : v, note: "[SAMPLE] manual entry", actorId });
  await set("documentNumber", null, docNumber);
  for (const [k, v] of Object.entries(spec.header)) await set(k, null, v);
  for (const [i, line] of spec.lines.entries()) for (const [k, v] of Object.entries(line)) await set(k, i + 1, v);
  await prisma.documentVersion.update({ where: { id: r.versionId }, data: { extractionStatus: "VERIFIED", rawText: `[SAMPLE] Manually entered ${typeCode} ${docNumber}` } });
  return r.versionId;
}

const q = (n: number, unit: string) => ({ text: `${n.toLocaleString("en-IN")} ${unit}`, number: n, unit });
const rate = (n: number, currency: string, unit: string) => ({ text: `${currency} ${n.toLocaleString("en-IN")} / ${unit}`, number: n, currency, unit });

async function sample() {
  const pw = await bcrypt.hash(process.env.SEED_ADMIN_PASSWORD!, 12);
  const users: Array<[string, string, RoleCode]> = [
    ["admin2@pls.local", "Rohit Shah (Admin)", "ADMIN"],
    ["verifier1@pls.local", "Anita Desai", "VERIFIER"],
    ["verifier2@pls.local", "Vikram Patel", "VERIFIER"],
    ["verifier3@pls.local", "Meera Joshi", "VERIFIER"],
    ["employee@pls.local", "Suresh Kumar", "EMPLOYEE"],
    ["viewer@pls.local", "Audit Viewer", "VIEWER"],
  ];
  for (const [email, name, roleCode] of users) {
    await prisma.user.upsert({ where: { email }, create: { email, name: `[SAMPLE] ${name}`, passwordHash: pw, roleCode }, update: {} });
  }
  for (let p = 1; p <= 3; p++) {
    const u = await prisma.user.findUniqueOrThrow({ where: { email: `verifier${p}@pls.local` } });
    await prisma.verifierSlot.update({ where: { position: p }, data: { userId: u.id } });
  }
  const employee = await prisma.user.findUniqueOrThrow({ where: { email: "employee@pls.local" } });

  if (await prisma.transaction.count()) return console.log("Transactions exist - skipping sample transactions.");

  const sunrise = await prisma.customer.upsert({
    where: { code: "CUST-0001" },
    create: { code: "CUST-0001", name: "[SAMPLE] Sunrise Pharmaceuticals Pvt. Ltd.", gstNumber: "27AABCS1234F1Z5", billingAddress: "Plot 12, MIDC Tarapur, Boisar, Maharashtra 401506", deliveryAddress: "Plot 12, MIDC Tarapur, Boisar, Maharashtra 401506", contactPerson: "Mr. Amit Rao", contactEmail: "purchase@sunrise-pharma.example", emailDomains: ["sunrise-pharma.example"] },
    update: {},
  });
  const medilab = await prisma.customer.upsert({
    where: { code: "CUST-0002" },
    create: { code: "CUST-0002", name: "[SAMPLE] Medilab Formulations Limited", gstNumber: "24AACCM5678K1Z2", billingAddress: "Survey 45, GIDC Ankleshwar, Gujarat 393002", deliveryAddress: "Survey 45, GIDC Ankleshwar, Gujarat 393002", contactPerson: "Ms. Kavita Shah", emailDomains: ["medilab.example"] },
    update: {},
  });
  const products: Array<[string, string, string | null, string, string[]]> = [
    ["PRD-0001", "Pregabalin", "148553-50-8", "IP", []],
    ["PRD-0002", "Metformin Hydrochloride", "1115-70-4", "IP", ["Metformin HCl"]],
    ["PRD-0003", "Paracetamol", "103-90-2", "IP", ["Acetaminophen"]],
    ["PRD-0004", "Isopropyl Alcohol", "67-63-0", "IP", ["IPA", "2-Propanol"]],
  ];
  for (const [code, name, cas, grade, synonyms] of products) {
    await prisma.product.upsert({ where: { code }, create: { code, name, casNumber: cas, grade, synonyms, defaultUnit: "KG" }, update: {} });
  }

  // ---- Transaction 1: discrepancies (spec examples) + revised quotation
  const t1 = await createTransaction({ title: "[SAMPLE] Pregabalin IP – Sunrise", customerId: sunrise.id, assignedToId: employee.id }, employee.id);
  const common = { customerName: "Sunrise Pharmaceuticals Pvt. Ltd.", deliveryAddress: "Plot 12, MIDC Tarapur, Boisar, Maharashtra 401506", gstNumber: "27AABCS1234F1Z5" };
  const preg = { productName: "Pregabalin IP", grade: "IP", casNumber: "148553-50-8", packing: "25 kg HDPE drum", packageCount: { text: "40 Drums", number: 40, unit: "DRUM" } };
  await enterDoc(t1.id, "RFQ", "SPPL/ENQ/2026/118", {
    header: { ...common, documentDate: "2026-10-01" },
    lines: [{ ...preg, quantity: q(1000, "KG") }],
  }, employee.id);
  const qBody = (r: number): DocSpec => ({
    header: { ...common, documentDate: "2026-10-03", referenceNumber: "SPPL/ENQ/2026/118", currency: "INR", gstPercent: "12", paymentTerms: "45 days credit from invoice date", freight: "Freight included (FOR destination)", deliveryPeriod: "Delivery within 7 days", quotationValidity: "30 days", coaRequirement: "COA with every batch" },
    lines: [{ ...preg, quantity: q(1000, "KG"), rate: rate(r, "INR", "KG") }],
  });
  const q0 = await enterDoc(t1.id, "QUOTATION", "PLS/Q/2026/101", qBody(2450), employee.id);
  const qDoc = await prisma.documentVersion.findUniqueOrThrow({ where: { id: q0 } });
  const q1Spec = qBody(2420);
  q1Spec.header.documentNumber = "PLS/Q/2026/101-R1";
  await enterDoc(t1.id, "QUOTATION", "PLS/Q/2026/101-R1", q1Spec, employee.id, qDoc.documentId);
  await enterDoc(t1.id, "PO", "SPPL/PO/2026/0456", {
    header: { ...common, documentDate: "2026-10-10", referenceNumber: "PLS/Q/2026/101-R1", currency: "INR", gstPercent: "12", paymentTerms: "60 days credit", freight: "Freight extra at actuals", deliveryPeriod: "Delivery within 15 days", coaRequirement: "COA with every batch", penaltyClauses: "0.5% per week of delay, maximum 5%" },
    lines: [{ ...preg, productName: "Pregabalin USP", grade: "USP", quantity: q(950, "KG"), rate: rate(2420, "INR", "KG"), packageCount: { text: "38 Drums", number: 38, unit: "DRUM" } }],
  }, employee.id);
  await reconcileTransaction(t1.id, employee.id);

  // ---- Transaction 2: clean multi-product transaction ready for three-person verification
  const t2 = await createTransaction({ title: "[SAMPLE] Metformin + Paracetamol – Medilab", customerId: medilab.id, assignedToId: employee.id }, employee.id);
  const c2 = { customerName: "Medilab Formulations Limited", deliveryAddress: "Survey 45, GIDC Ankleshwar, Gujarat 393002", gstNumber: "24AACCM5678K1Z2" };
  const lines2 = [
    { productName: "Metformin Hydrochloride IP", grade: "IP", casNumber: "1115-70-4", quantity: q(500, "KG"), rate: rate(310, "INR", "KG"), packing: "25 kg bags", packageCount: { text: "20 Bags", number: 20, unit: "BAG" } },
    { productName: "Paracetamol IP", grade: "IP", casNumber: "103-90-2", quantity: q(2, "MT"), rate: rate(380, "INR", "KG"), packing: "25 kg bags", packageCount: { text: "80 Bags", number: 80, unit: "BAG" } },
  ];
  const terms = { currency: "INR", gstPercent: "18", paymentTerms: "30 days credit from invoice date", freight: "Freight included", deliveryPeriod: "10 days", coaRequirement: "COA required" };
  await enterDoc(t2.id, "RFQ", "MFL/RFQ/889", { header: { ...c2, documentDate: "2026-11-02" }, lines: lines2.map(({ rate: _r, ...l }) => l) }, employee.id);
  await enterDoc(t2.id, "QUOTATION", "PLS/Q/2026/140", { header: { ...c2, documentDate: "2026-11-03", referenceNumber: "MFL/RFQ/889", quotationValidity: "30 days", ...terms }, lines: lines2 }, employee.id);
  await enterDoc(t2.id, "PO", "MFL/PO/2026/3321", { header: { ...c2, documentDate: "2026-11-08", referenceNumber: "PLS/Q/2026/140", ...terms }, lines: [lines2[1], { ...lines2[0], productName: "Metformin HCl IP", quantity: q(0.5, "MT") }] }, employee.id);
  await enterDoc(t2.id, "SO", "PLS/SO/2026/077", { header: { ...c2, documentDate: "2026-11-09", referenceNumber: "MFL/PO/2026/3321", ...terms }, lines: lines2 }, employee.id);
  await reconcileTransaction(t2.id, employee.id);

  // ---- Transaction 3: foreign currency quotation answered by an INR PO
  const t3 = await createTransaction({ title: "[SAMPLE] IPA export enquiry", customerId: null, assignedToId: employee.id }, employee.id);
  await enterDoc(t3.id, "QUOTATION", "PLS/Q/2026/155", { header: { customerName: "Global Chem Trading LLC", currency: "USD", paymentTerms: "100% advance", incoterms: "CIF Jebel Ali", quotationValidity: "15 days", documentDate: "2026-11-01" }, lines: [{ productName: "Isopropyl Alcohol IP", grade: "IP", quantity: q(20, "KL"), rate: rate(1.35, "USD", "LTR") }] }, employee.id);
  await enterDoc(t3.id, "PO", "GCT-PO-7781", { header: { customerName: "Global Chem Trading LLC", currency: "INR", paymentTerms: "LC at 60 days", incoterms: "FOB Nhava Sheva", documentDate: "2026-11-25", referenceNumber: "PLS/Q/2026/155" }, lines: [{ productName: "IPA", grade: "IP", quantity: q(18000, "LTR"), rate: rate(112, "INR", "LTR") }] }, employee.id);
  await reconcileTransaction(t3.id, employee.id);
  console.log("Sample transactions created.");
}

base()
  .then(async () => { if (process.env.SEED_SAMPLE_DATA === "true") await sample(); })
  .then(() => console.log("Seed complete"))
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
