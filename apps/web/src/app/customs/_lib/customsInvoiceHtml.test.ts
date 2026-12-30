import { describe, expect, it } from "vitest";
import { customsTotal, type InvoicedShipment } from "./customsInvoice";
import { customsInvoiceHtml, invoiceIssueDate } from "./customsInvoiceHtml";

const shipment = { jobNumber: "CZ00000001", customer: "Alfa <s.r.o.>", pol: "Hamburg (DEHAM)", pod: "" } as InvoicedShipment;
const DUTY = { category: "Duty", currency: "CZK", value: 1250.5 };
const conversion = { currency: "CZK", rates: [{ currency: "CZK", czk: 1 }, { currency: "EUR", czk: 25 }], rateDate: "2026-12-23", roePct: 102, kept: false, problem: "", warning: "" };
const doc = ({ lines = [DUTY], ...over }: { lines?: (typeof DUTY)[] } = {}) => ({ shipment, issuedNumber: "FV-1", lines, total: customsTotal(lines, conversion), withoutValue: 0, numberAlsoOn: [], ...over });

describe("customsInvoiceHtml", () => {
  it("prints the number, the day, the lines and their total, what was typed as text", () => {
    const html = customsInvoiceHtml(doc());
    for (const text of ["FV-1", `Issued ${invoiceIssueDate()}`, "Job CZ00000001", "Alfa &lt;s.r.o.&gt;", "1,250.50", "CZK 1,250.50"]) expect(html).toContain(text);
  });

  it("prints the total once, after the lines: a table foot would stand on every page (N37)", () => {
    const html = customsInvoiceHtml(doc());
    expect(html).not.toMatch(/<tfoot/);
    expect(html.match(/>Total</g)).toHaveLength(1);
    expect(customsInvoiceHtml(doc({ lines: [] }))).not.toContain(">Total<");
  });

  it("prints its dark header as shown (N36) and keeps a long value in its own column (N38)", () => {
    const html = customsInvoiceHtml(doc());
    expect(html).toContain("print-color-adjust: exact");
    expect(html).toContain('<div class="value">Hamburg (DEHAM) → —</div>');
  });

  it("wraps only the category: an amount or a currency is never broken over two lines", () => {
    const html = customsInvoiceHtml(doc());
    expect(html).toMatch(/th, td \{[^}]*white-space: nowrap/);
    expect(html).toContain('<td class="category">Duty</td>');
    expect(html).toMatch(/td\.category \{[^}]*overflow-wrap: anywhere/);
  });

  it("prints one total in one currency, with the rate and the converted amount of each line", () => {
    const html = customsInvoiceHtml(doc({ lines: [{ category: "Customs clearance", currency: "CZK", value: 15000 }, { category: "Duty", currency: "EUR", value: 200 }] }));
    expect(html.match(/class="totals"/g)).toHaveLength(1);
    for (const text of [">CZK 20,100.00<", ">In CZK<", ">Rate<", ">200.00<", ">25.500<", ">5,100.00<", "ČNB rate of 23.12.2026 + 2 %"]) expect(html).toContain(text);
    expect(html).not.toContain("EUR 200.00");
    // All in the invoice's own currency: no rate to show.
    expect(customsInvoiceHtml(doc())).not.toMatch(/>Rate<|class="note"/);
  });
});
