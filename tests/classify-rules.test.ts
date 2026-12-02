/**
 * Email classification regression cases modelled on real mailbox traffic
 * (company names, people and numbers anonymised).
 */
import { describe, expect, it } from "vitest";
import { classifyByRules } from "../src/lib/email/classify-rules";

const c = (subject: string, body = "", extra: { from?: string; own?: string[]; att?: string[] } = {}) =>
  classifyByRules({ subject, body, attachmentNames: extra.att, fromAddress: extra.from, ownAddresses: extra.own });

describe("new commercial documents", () => {
  it.each([
    ["PO - Iso Propyl Myristate 350 Kg", "Dear sir, Good Day! PFA. Iso Propyl Myristate 350 Kg (2 Drum x 175 kg) PO Copy.", "PURCHASE_ORDER"],
    ["PO - Hbr 48% - 45MT", "Dear Sir, As discussed. Pfa Purchase Order of Hbr 48% for the 45 MT qty.", "PURCHASE_ORDER"],
    ["PURCHASE ORDER : No. 0140000001 for ACME ENTERPRISE", "Please find attached the soft copy of our Po along with our specifications", "PURCHASE_ORDER"],
    ["PURCHASE INQUIRY NO - 02/12/2026", "Greetings from Example Pharmaceutical Works Ltd! We invite you to quote", "RFQ"],
    ["Request for quotation", "Kindly send us your offer for the below material along with the CoA", "RFQ"],
    ["RFQ- Dimethyl Formamide (DMF Grade)- 1000 KG", "We kindly request your best quotation", "RFQ"],
    ["RFQ(26-951) for Methanol from Example Rasayan Limited", "You have received an RFQ", "RFQ"],
    ["Solvent / Raw Material Requirement", "We are consuming below listed solvent / raw material regularly. If you are interested please send offer", "RFQ"],
    ["Revised PO No. ABC/PO/2026/0456", "Please find revised purchase order attached", "REVISED_PURCHASE_ORDER"],
  ])("%s -> %s", (subject, body, expected) => {
    const r = c(subject, body);
    expect(r.classification).toBe(expected);
    expect(r.followUp).toBe(false);
    expect(r.confidence).toBeLessThanOrEqual(0.75); // rules always go to human review
  });

  it("a reply that attaches the PO is a PO even if the subject says quotation", () => {
    expect(c("RE: Quotation require-Acetonitrile-11.2MT Unit-1", "Dear Sir/Madam, Please find the attached Purchase Order (PO No.RM10000510 dated 28-11-2026)").classification).toBe("PURCHASE_ORDER");
  });
  it("a reply on an enquiry that attaches a new document is still classified as that document", () => {
    expect(c("Re: RFQ for Methanol", "Please find revised requirement", { att: ["rfq-revised.pdf"] }).followUp).toBe(false);
  });
  it("'Quotation require - <product>' is an enquiry", () => {
    expect(c("Quotation require-Acetonitrile-11.2MT Unit-1-5600KGS", "Dear sir, please quote").classification).toBe("RFQ");
  });
});

describe("follow-ups and non-commercial mail never open new transactions", () => {
  it.each([
    ["Change in the Validity date for RFQ (EXR/Buyer/RFQ-26-935) for Raw Materials from Example Rasayan", "The validity date for RFQ EXR/Buyer/RFQ-26-935 has been changed", "OTHER_CORRESPONDENCE"],
    ["Quotation sent to Example Rasayan Limited for RFQ(EXR/Buyer/RFQ-26-940) of Raw Materials", "You have sent your quotation", "QUOTATION"],
    ["Negotiation for Raw Materials from Example Rasayan Limited", "You have received a negotiation request", "OTHER_CORRESPONDENCE"],
    ["Re: PO - Sodium Benzoate - 5000 Kgs", "Dear sir, PFA. Payment details. We wish to inform you that Rs. 556370 has been processed", "OTHER_CORRESPONDENCE"],
    ["Re: PO - SODIUM HYDROXIDE PELLETS 500 KG", "Dear sir, Please hand over SODIUM HYDROXIDE PELLETS - 500 kg Vehicle No: GJ00XX0000", "OTHER_CORRESPONDENCE"],
    ["RE: RFQ(26-943) for Ethylene Dichloride from Example Rasayan Limited", "Dear Sir, we require delivery on 7-12-26.", "OTHER_CORRESPONDENCE"],
    ["Re: RFQ / New project evaluation // Meglumine CAS [6284-40-8]", "Dear Madam, Is the price quoted on CIF Air basis? Please confirm.", "OTHER_CORRESPONDENCE"],
  ])("%s", (subject, body, expected) => {
    const r = c(subject, body);
    expect(r.classification).toBe(expected);
    expect(r.followUp).toBe(true);
  });

  it("portal references are extracted for transaction matching", () => {
    expect(c("Change in the Validity date for RFQ (EXR/Buyer/RFQ-26-935)", "").references).toContain("EXR/Buyer/RFQ-26-935");
  });

  it("mail sent from a PLS mailbox is internal", () => {
    const r = c("Inquiry list for today", "RFQ summary", { from: "Sales@PLS.example", own: ["sales@pls.example"] });
    expect(r.classification).toBe("OTHER_CORRESPONDENCE");
    expect(r.reason).toMatch(/internal/);
  });
  it("internal inquiry/RFQ reports are not customer RFQs", () => {
    expect(c("FINAL Inquiry & RFQ Report – 30-Nov-2026 | Example Life Science", "Covers all mail").classification).toBe("OTHER_CORRESPONDENCE");
  });
  it("body-only keywords are weak evidence and words like 'Postal' are not PO numbers", () => {
    const r = c("Example Infrastructure Limited - Postal Ballot Notice", "For any enquiry please contact the registrar.");
    expect(r.confidence).toBeLessThanOrEqual(0.55);
    expect(r.references).not.toContain("Postal");
  });
  it.each([["Introducing Example Life Science – GMP Certified Supplier", "Pharma Intermediates • Solvents"], ["Invoice Required", "Kindly send us invoice no. TX/26-27/0218"]])("%s is not a commercial document", (s, b) => {
    expect(["OTHER_CORRESPONDENCE"]).toContain(c(s, b).classification);
  });
});
