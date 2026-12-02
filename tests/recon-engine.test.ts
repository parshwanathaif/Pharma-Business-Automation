import { describe, expect, it } from "vitest";
import { reconcile, summarise, matchLines } from "../src/lib/recon/engine";
import { buildMatrix } from "../src/lib/recon/matrix";
import { doc, qty, rate } from "./helpers";
import type { ResultRow } from "../src/lib/recon/types";

const find = (rows: ResultRow[], p: string, lineNo: number | null = null) =>
  rows.find((r) => r.parameter === p && r.lineNo === lineNo)!;

const pregabalin = (over: Record<string, unknown> = {}) => ({
  productName: "Pregabalin",
  grade: "IP",
  casNumber: "148553-50-8",
  quantity: qty(1000, "KG"),
  rate: rate(2450, "INR", "KG"),
  ...over,
});

describe("Specification examples", () => {
  it("Example 1 - payment terms 45 vs 60 days credit is a MISMATCH", () => {
    const rows = reconcile(
      doc("QUOTATION", { paymentTerms: "45 days credit", currency: "INR" }),
      doc("PO", { paymentTerms: "60 days credit", currency: "INR" }),
      "QUOTATION_VS_PO",
    );
    const r = find(rows, "paymentTerms");
    expect(r.status).toBe("MISMATCH");
    expect(r.difference).toMatch(/45 days vs 60 days/);
    expect(r.risk).toBe("HIGH");
  });

  it("Example 2 - quantity 1,000 KG vs 950 KG is MISMATCH 50 KG less, with financial impact", () => {
    const rows = reconcile(
      doc("QUOTATION", { currency: "INR" }, [pregabalin()]),
      doc("PO", { currency: "INR" }, [pregabalin({ quantity: qty(950, "KG") })]),
      "QUOTATION_VS_PO",
    );
    const r = find(rows, "quantity", 1);
    expect(r.status).toBe("MISMATCH");
    expect(r.difference).toMatch(/^50 KG less/);
    expect(r.financialImpact).toBe(-122500);
    expect(r.impactCurrency).toBe("INR");
  });

  it("Example 3 - Pregabalin IP vs USP grade is a CRITICAL MISMATCH", () => {
    const rows = reconcile(
      doc("QUOTATION", { currency: "INR" }, [pregabalin({ productName: "Pregabalin IP", grade: "IP Grade" })]),
      doc("PO", { currency: "INR" }, [pregabalin({ productName: "Pregabalin USP", grade: "USP Grade" })]),
      "QUOTATION_VS_PO",
    );
    const g = find(rows, "grade", 1);
    expect(g.status).toBe("CRITICAL_MISMATCH");
    expect(g.difference).toMatch(/IP vs USP/);
    expect(g.risk).toBe("CRITICAL");
    // product identity is still matched (same line) rather than reported as a different product
    expect(find(rows, "productName", 1).status).toBe("SEMANTICALLY_EQUIVALENT");
    expect(summarise(rows).overall).toBe("CRITICAL");
  });

  it("Example 4 - delivery 7 vs 15 days is a DELIVERY CONDITION DIFFERENCE", () => {
    const rows = reconcile(
      doc("QUOTATION", { deliveryPeriod: "Delivery within 7 days" }),
      doc("PO", { deliveryPeriod: "Delivery within 15 days" }),
      "QUOTATION_VS_PO",
    );
    const r = find(rows, "deliveryPeriod");
    expect(r.status).toBe("MISMATCH");
    expect(r.difference).toMatch(/DELIVERY CONDITION DIFFERENCE: 7 days vs 15 days/);
  });

  it("Example 5 - freight included vs extra at actuals is a COMMERCIAL MISMATCH", () => {
    const rows = reconcile(
      doc("QUOTATION", { freight: "Freight included" }),
      doc("PO", { freight: "Freight extra at actuals" }),
      "QUOTATION_VS_PO",
    );
    const r = find(rows, "freight");
    expect(r.status).toBe("MISMATCH");
    expect(r.difference).toMatch(/COMMERCIAL MISMATCH/);
    expect(r.risk).toBe("HIGH");
  });

  it("Example 6 - equivalent payment wording is SEMANTICALLY EQUIVALENT (never a silent MATCH)", () => {
    const rows = reconcile(
      doc("QUOTATION", { paymentTerms: "Payment within 45 days from invoice" }),
      doc("PO", { paymentTerms: "45 days credit from invoice date" }),
      "QUOTATION_VS_PO",
    );
    const r = find(rows, "paymentTerms");
    expect(r.status).toBe("SEMANTICALLY_EQUIVALENT");
    expect(r.suggestedAction).toMatch(/verifier must confirm/);
  });
});

describe("Units and quantities", () => {
  it("normalises MT vs KG without losing original units", () => {
    const rows = reconcile(
      doc("QUOTATION", {}, [pregabalin({ quantity: qty(1, "MT") })]),
      doc("PO", {}, [pregabalin({ quantity: qty(1000, "KGS") })]),
      "QUOTATION_VS_PO",
    );
    const r = find(rows, "quantity", 1);
    expect(r.status).toBe("MATCH");
    expect(r.leftValue).toBe("1 MT");
    expect(r.rightValue).toBe("1000 KGS");
  });

  it("KL vs LTR partial quantity is a mismatch expressed in the basis unit", () => {
    const rows = reconcile(
      doc("QUOTATION", {}, [{ productName: "Isopropyl Alcohol", quantity: qty(20, "KL") }]),
      doc("PO", {}, [{ productName: "Isopropyl Alcohol", quantity: qty(18000, "LTR") }]),
      "QUOTATION_VS_PO",
    );
    const r = find(rows, "quantity", 1);
    expect(r.status).toBe("MISMATCH");
    expect(r.difference).toMatch(/^2 KL less/);
  });

  it("mass vs volume is never converted - needs human review", () => {
    const rows = reconcile(
      doc("QUOTATION", {}, [{ productName: "Glycerin", quantity: qty(1000, "KG") }]),
      doc("PO", {}, [{ productName: "Glycerin", quantity: qty(800, "LTR") }]),
      "QUOTATION_VS_PO",
    );
    expect(find(rows, "quantity", 1).status).toBe("NEEDS_HUMAN_REVIEW");
  });

  it("distinguishes product quantity from packaging quantity", () => {
    const rows = reconcile(
      doc("QUOTATION", {}, [pregabalin({ packageCount: { text: "40 drums", number: 40, unit: "DRUM" } })]),
      doc("PO", {}, [pregabalin({ packageCount: { text: "38 drums", number: 38, unit: "Drums" } })]),
      "QUOTATION_VS_PO",
    );
    expect(find(rows, "quantity", 1).status).toBe("MATCH");
    const p = find(rows, "packageCount", 1);
    expect(p.status).toBe("MISMATCH");
    expect(p.difference).toMatch(/2 DRUM fewer .*packaging quantity, not product quantity/);
  });

  it("quantity stated only in drums vs KG needs review (no pack size assumption)", () => {
    const rows = reconcile(
      doc("QUOTATION", {}, [{ productName: "Ethanol", quantity: qty(1000, "KG") }]),
      doc("PO", {}, [{ productName: "Ethanol", quantity: qty(5, "DRUM") }]),
      "QUOTATION_VS_PO",
    );
    expect(find(rows, "quantity", 1).status).toBe("NEEDS_HUMAN_REVIEW");
  });
});

describe("Rates and currency", () => {
  it("never converts currency - INR vs USD rate is CRITICAL", () => {
    const rows = reconcile(
      doc("QUOTATION", { currency: "INR" }, [pregabalin()]),
      doc("PO", { currency: "USD" }, [pregabalin({ rate: rate(29.5, "USD", "KG") })]),
      "QUOTATION_VS_PO",
    );
    expect(find(rows, "currency").status).toBe("CRITICAL_MISMATCH");
    const r = find(rows, "rate", 1);
    expect(r.status).toBe("CRITICAL_MISMATCH");
    expect(r.difference).toMatch(/no exchange conversion/);
    expect(r.financialImpact).toBeNull();
  });

  it("rate per MT vs per KG is normalised", () => {
    const rows = reconcile(
      doc("QUOTATION", { currency: "INR" }, [{ productName: "Sodium Chloride", quantity: qty(10, "MT"), rate: rate(42, "INR", "KG") }]),
      doc("PO", { currency: "INR" }, [{ productName: "Sodium Chloride", quantity: qty(10, "MT"), rate: rate(42000, "INR", "MT") }]),
      "QUOTATION_VS_PO",
    );
    expect(find(rows, "rate", 1).status).toBe("MATCH");
  });

  it("lower PO rate is a mismatch with impact = delta x PO quantity", () => {
    const rows = reconcile(
      doc("QUOTATION", { currency: "INR" }, [pregabalin()]),
      doc("PO", { currency: "INR" }, [pregabalin({ rate: rate(2400, "INR", "KG") })]),
      "QUOTATION_VS_PO",
    );
    const r = find(rows, "rate", 1);
    expect(r.status).toBe("MISMATCH");
    expect(r.risk).toBe("CRITICAL");
    expect(r.financialImpact).toBe(-50000);
  });

  it("tolerance applies only when explicitly configured", () => {
    const L = doc("QUOTATION", {}, [pregabalin()]);
    const R = doc("PO", {}, [pregabalin({ quantity: qty(990, "KG") })]);
    expect(find(reconcile(L, R, "QUOTATION_VS_PO"), "quantity", 1).status).toBe("MISMATCH");
    const withTol = find(
      reconcile(L, R, "QUOTATION_VS_PO", { tolerances: [{ parameter: "quantity", kind: "PERCENT", value: 2, reason: "±2% bulk loading" }] }),
      "quantity",
      1,
    );
    expect(withTol.status).toBe("MATCH");
    expect(withTol.method).toBe("RULE+TOLERANCE");
    expect(withTol.difference).toMatch(/10 KG less/);
  });
});

describe("Missing, additional and low-confidence values", () => {
  it("term in quotation but missing in PO is MISSING INFORMATION", () => {
    const rows = reconcile(doc("QUOTATION", { paymentTerms: "30 days credit" }), doc("PO", { paymentTerms: null }), "QUOTATION_VS_PO");
    expect(find(rows, "paymentTerms").status).toBe("MISSING_INFORMATION");
  });

  it("new penalty clause in PO is an ADDITIONAL CONDITION", () => {
    const rows = reconcile(doc("QUOTATION", {}), doc("PO", { penaltyClauses: "0.5% per week of delay, max 5%" }), "QUOTATION_VS_PO");
    const r = find(rows, "penaltyClauses");
    expect(r.status).toBe("ADDITIONAL_CONDITION");
  });

  it("low-confidence equal values are NOT a confirmed match", () => {
    const rows = reconcile(
      doc("QUOTATION", { paymentTerms: "45 days credit" }),
      doc("PO", { paymentTerms: { text: "45 days credit", confidence: 0.4 } }),
      "QUOTATION_VS_PO",
    );
    expect(find(rows, "paymentTerms").status).toBe("NEEDS_HUMAN_REVIEW");
  });

  it("field flagged unreadable is not a match even with high confidence", () => {
    const rows = reconcile(
      doc("QUOTATION", { gstPercent: 18 }),
      doc("PO", { gstPercent: { text: "18", number: 18, needsReview: true } }),
      "QUOTATION_VS_PO",
    );
    expect(find(rows, "gstPercent").status).toBe("NEEDS_HUMAN_REVIEW");
  });

  it("required field absent on both sides is MISSING INFORMATION", () => {
    const rows = reconcile(doc("QUOTATION", {}), doc("PO", {}), "QUOTATION_VS_PO");
    expect(find(rows, "currency").status).toBe("MISSING_INFORMATION");
    expect(find(rows, "paymentTerms").status).toBe("MISSING_INFORMATION");
  });

  it("RFQ without commercial terms makes quotation terms ADDITIONAL (low risk), not mismatches", () => {
    const rows = reconcile(doc("RFQ", {}), doc("QUOTATION", { paymentTerms: "45 days", freight: "Included" }), "RFQ_VS_QUOTATION");
    expect(find(rows, "paymentTerms").status).toBe("ADDITIONAL_CONDITION");
    expect(find(rows, "paymentTerms").risk).toBe("LOW");
  });
});

describe("Multiple products and line matching", () => {
  const quote = doc("QUOTATION", { currency: "INR" }, [
    pregabalin(),
    { productName: "Metformin Hydrochloride", grade: "IP", casNumber: "1115-70-4", quantity: qty(500, "KG"), rate: rate(310, "INR", "KG") },
    { productName: "Paracetamol", grade: "IP", casNumber: "103-90-2", quantity: qty(2, "MT"), rate: rate(380, "INR", "KG") },
  ]);

  it("matches re-ordered lines by CAS / name and flags dropped products", () => {
    const po = doc("PO", { currency: "INR" }, [
      { productName: "Metformin HCl IP", grade: "IP", casNumber: "1115-70-4", quantity: qty(500, "KG"), rate: rate(310, "INR", "KG") },
      pregabalin(),
    ]);
    const rows = reconcile(quote, po, "QUOTATION_VS_PO");
    const metformin = rows.filter((r) => r.lineNo === 2);
    expect(metformin.find((r) => r.parameter === "quantity")!.status).toBe("MATCH");
    expect(metformin.find((r) => r.parameter === "rate")!.status).toBe("MATCH");
    const dropped = find(rows, "productName", 3);
    expect(dropped.status).toBe("MISSING_INFORMATION");
    expect(dropped.risk).toBe("CRITICAL");
    expect(dropped.difference).toMatch(/Paracetamol/);
  });

  it("an extra product on the Sales Order is CRITICAL", () => {
    const po = doc("PO", { currency: "INR" }, [pregabalin()]);
    const so = doc("SO", { currency: "INR" }, [pregabalin(), { productName: "Lactose Monohydrate", quantity: qty(100, "KG") }]);
    const rows = reconcile(po, so, "PO_VS_SO");
    const extra = rows.find((r) => r.status === "CRITICAL_MISMATCH" && r.parameter === "productName")!;
    expect(extra.difference).toMatch(/Lactose/);
  });

  it("a single different product on each side is a CRITICAL product mismatch", () => {
    const rows = reconcile(
      doc("QUOTATION", {}, [{ productName: "Pregabalin", quantity: qty(10, "KG") }]),
      doc("PO", {}, [{ productName: "Gabapentin", quantity: qty(10, "KG") }]),
      "QUOTATION_VS_PO",
    );
    expect(find(rows, "productName", 1).status).toBe("CRITICAL_MISMATCH");
  });

  it("uses product-master synonyms", () => {
    const pairs = matchLines(
      doc("Q", {}, [{ productName: "Acetaminophen" }]).lines,
      doc("P", {}, [{ productName: "Paracetamol" }, { productName: "Other" }]).lines,
      [["Paracetamol", "Acetaminophen"]],
    );
    expect(pairs[0].matchedBy).toBe("SYNONYM");
  });

  it("different CAS is a critical mismatch (different substance)", () => {
    const rows = reconcile(
      doc("QUOTATION", {}, [{ productName: "Pregabalin", casNumber: "148553-50-8" }]),
      doc("PO", {}, [{ productName: "Pregabalin", casNumber: "148553-51-9" }]),
      "QUOTATION_VS_PO",
    );
    expect(find(rows, "casNumber", 1).status).toBe("CRITICAL_MISMATCH");
  });
});

describe("Other commercial checks", () => {
  it("PO received after quotation validity expired", () => {
    const rows = reconcile(
      doc("QUOTATION", { documentDate: "2026-10-01", quotationValidity: "15 days" }),
      doc("PO", { documentDate: "2026-10-25" }),
      "QUOTATION_VS_PO",
    );
    const r = rows.find((x) => x.parameterLabel === "Quotation validity vs PO date")!;
    expect(r.status).toBe("MISMATCH");
  });

  it("PO reference must point to the quotation number", () => {
    const L = doc("QUOTATION", { documentNumber: "PLS/Q/2026/101-R1" });
    expect(find(reconcile(L, doc("PO", { referenceNumber: "Your quotation PLS/Q/2026/101-R1 dated 02.10.2026" }), "QUOTATION_VS_PO"), "referenceNumber").status).toBe("MATCH");
    expect(find(reconcile(L, doc("PO", { referenceNumber: "PLS/Q/2026/101" }), "QUOTATION_VS_PO"), "referenceNumber").status).toBe("NEEDS_HUMAN_REVIEW");
  });

  it("company suffix differences are semantically equivalent", () => {
    const rows = reconcile(doc("QUOTATION", { customerName: "Sunrise Pharma Pvt. Ltd." }), doc("PO", { customerName: "SUNRISE PHARMA PRIVATE LIMITED" }), "QUOTATION_VS_PO");
    expect(find(rows, "customerName").status).toBe("SEMANTICALLY_EQUIVALENT");
  });

  it("GST % difference is a mismatch", () => {
    const rows = reconcile(doc("QUOTATION", { gstPercent: 12 }), doc("PO", { gstPercent: 18 }), "QUOTATION_VS_PO");
    expect(find(rows, "gstPercent").status).toBe("MISMATCH");
  });

  it("advance vs credit payment structure mismatch", () => {
    const rows = reconcile(doc("QUOTATION", { paymentTerms: "100% advance" }), doc("PO", { paymentTerms: "30 days credit" }), "QUOTATION_VS_PO");
    expect(find(rows, "paymentTerms").difference).toMatch(/structure differs/);
  });

  it("Incoterm and named place", () => {
    expect(find(reconcile(doc("QUOTATION", { incoterms: "CIF Nhava Sheva" }), doc("PO", { incoterms: "FOB Nhava Sheva" }), "QUOTATION_VS_PO"), "incoterms").status).toBe("MISMATCH");
    expect(find(reconcile(doc("QUOTATION", { incoterms: "CIF Hamburg" }), doc("PO", { incoterms: "CIF Hamburg, Incoterms 2020" }), "QUOTATION_VS_PO"), "incoterms").status).toBe("MATCH");
  });

  it("PIN code change in delivery address is a mismatch", () => {
    const rows = reconcile(
      doc("PO", { deliveryAddress: "Plot 12, MIDC, Tarapur 401506" }),
      doc("SO", { deliveryAddress: "Plot 12, MIDC Tarapur 401501" }),
      "PO_VS_SO",
    );
    expect(find(rows, "deliveryAddress").status).toBe("MISMATCH");
  });

  it("a clean PO vs SO yields CLEAN summary", () => {
    const h = { currency: "INR", paymentTerms: "45 days credit", freight: "Included", deliveryAddress: "Plot 12 MIDC Tarapur 401506", customerName: "Sunrise Pharma Pvt Ltd" };
    const rows = reconcile(doc("PO", { ...h, documentNumber: "PO-77" }, [pregabalin()]), doc("SO", { ...h, referenceNumber: "PO-77" }, [pregabalin()]), "PO_VS_SO");
    const s = summarise(rows);
    expect(s.overall).toBe("CLEAN");
    expect(rows.every((r) => r.status === "MATCH")).toBe(true);
  });
});

describe("Four-stage transaction matrix", () => {
  it("shows all four values and the worst status per parameter", () => {
    const rfq = doc("RFQ", {}, [{ productName: "Pregabalin", grade: "IP", quantity: qty(1000, "KG") }]);
    const q = doc("QUOTATION", { currency: "INR", paymentTerms: "45 days credit" }, [pregabalin()]);
    const po = doc("PO", { currency: "INR", paymentTerms: "60 days credit" }, [pregabalin({ quantity: qty(950, "KG") })]);
    const so = doc("SO", { currency: "INR", paymentTerms: "60 days credit" }, [pregabalin({ quantity: qty(950, "KG") })]);
    const stages = [
      { stage: "RFQ_VS_QUOTATION" as const, left: rfq, right: q, rows: reconcile(rfq, q, "RFQ_VS_QUOTATION") },
      { stage: "QUOTATION_VS_PO" as const, left: q, right: po, rows: reconcile(q, po, "QUOTATION_VS_PO") },
      { stage: "PO_VS_SO" as const, left: po, right: so, rows: reconcile(po, so, "PO_VS_SO") },
    ];
    const m = buildMatrix({ RFQ: rfq, QUOTATION: q, PO: po, SO: so }, stages);
    const qtyRow = m.find((r) => r.parameter === "quantity")!;
    expect(qtyRow.values).toEqual({ RFQ: "1000 KG", QUOTATION: "1000 KG", PO: "950 KG", SO: "950 KG" });
    expect(qtyRow.status).toBe("MISMATCH");
    expect(qtyRow.differences[0].stage).toBe("QUOTATION_VS_PO");
    const pay = m.find((r) => r.parameter === "paymentTerms")!;
    expect(pay.status).toBe("MISMATCH");
  });
});
