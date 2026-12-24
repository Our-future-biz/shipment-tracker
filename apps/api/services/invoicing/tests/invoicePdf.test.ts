import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { PDFParse } from "pdf-parse";
import { czDate, docMoney, docQty, docRate, renderInvoicePdf, spdPayment, variableSymbol, yourReference, type InvoiceForPdf } from "../lib/invoicePdf";
import { loadPdfFonts, unprintable } from "../lib/pdfFonts";

async function textOf(bytes: Uint8Array): Promise<string> {
  const parser = new PDFParse({ data: bytes });
  await (parser as unknown as { load(): Promise<void> }).load();
  return (await parser.getText()).text;
}

/** Text extraction may split words across runs; compare without whitespace. */
const squash = (t: string) => t.replace(/\s+/g, "");

const base: InvoiceForPdf = {
  kind: "invoice",
  number: "INV2026CZ00000028-001",
  issueDate: "2026-10-13",
  duzp: "2026-10-14",
  dueDate: "2026-11-12",
  currency: "EUR",
  fxRate: "25.123400",
  fxWeek: "2026-W42",
  fxFixingDate: null,
  roePct: null,
  net: "1100.00",
  vat: "21.00",
  gross: "1121.00",
  netCzk: "27635.74",
  vatCzk: "527.59",
  grossCzk: "28163.33",
  vatSummary: [
    { vatCode: "S21", vatRate: 21, base: 100, vat: 21, baseCzk: 2512.34, vatCzk: 527.59 },
    { vatCode: "Z69", vatRate: 0, base: 1000, vat: 0, baseCzk: 25123.4, vatCzk: 0 },
  ],
  supplier: {
    companyName: "Příliš žluťoučký kůň s.r.o.",
    street: "Řeznická 12",
    city: "Praha 1",
    postalCode: "110 00",
    country: "CZ",
    ico: "12345679",
    dic: "CZ12345679",
    vatPayer: true,
    registerEntry: "C 12345 vedená u Městského soudu v Praze",
    email: "fakturace@example.cz",
    phone: "+420 123 456 789",
    web: "",
    logoData: "",
    footerNote: "Děkujeme za spolupráci.",
    bankAccount: { currency: "EUR", bankName: "Česká spořitelna", accountNumber: "", iban: "CZ6508000000192000145399", swift: "GIBACZPX" },
  },
  customer: {
    customerId: "c1",
    companyName: "Zákazník a.s.",
    address: "Jankovcova 1522/53, Praha, 17000",
    city: "Praha",
    country: "CZ",
    ico: "27082440",
    dic: "CZ27082440",
    paymentTerms: "30 days",
  },
  shipment: {
    jobNumber: "CZ00000028",
    jobYear: 2026,
    tradeDirection: "Import",
    shipper: "",
    consignee: "",
    bookingNumber: "BK123",
    containerNumber: "MSCU1234567",
    personalReference: "PO-9",
  },
  note: "",
  creditReason: "",
  correctsNumber: "",
  lines: [
    { description: "Ocean freight", qty: "1.00", unitPrice: "1000.00", unitCurrency: "EUR", net: "1000.00", vatCode: "Z69", vatRate: "0.00" },
    { description: "Customs clearance", qty: "1.00", unitPrice: "2512.34", unitCurrency: "CZK", net: "100.00", vatCode: "S21", vatRate: "21.00" },
  ],
};

describe("formatting", () => {
  it("formats money for both readers of the bilingual invoice and rates with a dot, dates the Czech way", () => {
    // thousands apart by a no-break space, a decimal point
    expect(docMoney("29999.5")).toBe("29\u00a0999.50");
    expect(docMoney(-1234567.891)).toBe("-1\u00a0234\u00a0567.89");
    expect(docMoney("0")).toBe("0.00");
    expect(docMoney("-0.001")).toBe("0.00");
    expect(docRate("25.123400")).toBe("25.123");
    // A currency worth less than a crown keeps the digits its CZK amounts were counted with.
    expect(docRate("0.141350")).toBe("0.14135");
    expect(docRate("0.064100")).toBe("0.0641");
    expect(docRate("0.500000")).toBe("0.500");
    expect(czDate("2026-10-03")).toBe("03.10.2026");
  });

  it("writes a whole quantity without decimals and any other one as money", () => {
    expect(docQty("1.00")).toBe("1");
    expect(docQty("-1.00")).toBe("-1");
    expect(docQty("1000.00")).toBe("1\u00a0000");
    expect(docQty("2.50")).toBe("2.50");
    expect(docQty("0.25")).toBe("0.25");
  });

  it("builds the variable symbol from the job number", () => {
    // the job number's digits: every invoice and credit note of a job shares the symbol
    expect(variableSymbol("CZ00000028")).toBe("00000028");
    expect(variableSymbol("CZ00123456")).toBe("00123456");
    expect(variableSymbol("RD-2026-0042")).toBe("20260042");
  });
});

describe("QR Platba", () => {
  it("builds the payment string banking apps read", () => {
    expect(spdPayment({ iban: "CZ65 0800 0000 1920 0014 5399", swift: "GIBACZPX", amount: 2200, currency: "CZK", vs: "00000009", message: "INV2026CZ00000009-001" })).toBe(
      "SPD*1.0*ACC:CZ6508000000192000145399+GIBACZPX*AM:2200.00*CC:CZK*X-VS:00000009*MSG:INV2026CZ00000009-001",
    );
    // no IBAN or nothing to pay: no QR
    expect(spdPayment({ iban: "", amount: 100, currency: "CZK", vs: "1", message: "x" })).toBeNull();
    expect(spdPayment({ iban: "CZ6508000000192000145399", amount: 0, currency: "CZK", vs: "1", message: "x" })).toBeNull();
    // "*" separates fields and accents are dropped from the message
    expect(spdPayment({ iban: "CZ6508000000192000145399", amount: 1, currency: "eur", vs: "", message: "Faktura *č.* 1" })).toBe(
      "SPD*1.0*ACC:CZ6508000000192000145399*AM:1.00*CC:EUR*MSG:Faktura c. 1",
    );
  });

  it("leaves the QR off above 9,999,999.99: the SPD amount holds 10 characters at most", () => {
    const pay = (amount: number) => spdPayment({ iban: "CZ6508000000192000145399", amount, currency: "CZK", vs: "1", message: "x" });
    expect(pay(9_999_999.99)).toContain("*AM:9999999.99*");
    expect(pay(10_000_000)).toBeNull();
    // Rounds up to 10000000.00 when written: too long as well.
    expect(pay(9_999_999.996)).toBeNull();
  });
});

describe("renderInvoicePdf", () => {
  it("prints every required field, Czech characters included", async () => {
    const bytes = await renderInvoicePdf(base, await loadPdfFonts());
    const raw = await textOf(bytes);
    // the totals keep their thousands apart: the no-break space is drawn as a space
    expect(raw).toMatch(/1[ \u00a0]121\.00 EUR/);
    expect(raw).toMatch(/28[ \u00a0]163\.33 CZK/);
    const text = squash(raw);
    for (const expected of [
      "FAKTURA–DAŇOVÝDOKLAD",
      "INV2026CZ00000028-001",
      "Příliš žluťoučký kůň s.r.o.",
      "Řeznická12",
      "IČO:12345679",
      "DIČ:CZ12345679",
      "Zákazníka.s.",
      "DIČ:CZ27082440",
      "13.10.2026", // issue date
      "14.10.2026", // DUZP
      "12.11.2026", // due date
      "00000028", // variable symbol = the job number's digits
      "CZ65 0800 0000 1920 0014 5399",
      "GIBACZPX",
      "MSCU1234567",
      "1 121.00 EUR", // total due
      "Celkem CZK / Total CZK 28 163.33 CZK", // total in CZK
      "1EUR=25.123CZK",
      "Osvobozeno od daně dle §69 ZDPH",
      "Děkujemezaspolupráci.",
      "Strana/Page1/1",
    ]) {
      expect(text).toContain(squash(expected));
    }
  });

  it("addresses the customer at its billing address instead of its seat when it has one", async () => {
    const customer = { ...base.customer, billingAddress: { label: "Účtárna", street: "Na Příkopě 10", postalCode: "110 00", city: "Praha 1", country: "CZ" } };
    const text = squash(await textOf(await renderInvoicePdf({ ...base, customer }, await loadPdfFonts())));
    for (const expected of ["Zákazník a.s.", "Účtárna", "Na Příkopě 10", "110 00 Praha 1", "DIČ: CZ27082440"]) {
      expect(text).toContain(squash(expected));
    }
    expect(text).not.toContain(squash("Jankovcova 1522/53"));
    // A street named after its city still gets its postcode and city line.
    const plzen = squash(await textOf(await renderInvoicePdf({ ...base, customer: { ...base.customer, billingAddress: { label: "", street: "Plzeňská 12", postalCode: "301 00", city: "Plzeň", country: "CZ" } } }, await loadPdfFonts())));
    expect(plzen).toContain(squash("Plzeňská 12"));
    expect(plzen).toContain(squash("301 00 Plzeň"));
  });

  it("words OUT for a customer outside the EU as a supply abroad, and as a disbursement for anyone else", async () => {
    const fonts = await loadPdfFonts();
    const outLines = [{ description: "Duty", qty: "1.00", unitPrice: "100.00", unitCurrency: "EUR", net: "100.00", vatCode: "OUT", vatRate: "0.00" }];
    const vatSummary = [{ vatCode: "OUT" as const, vatRate: 0, base: 100, vat: 0, baseCzk: 2512.3, vatCzk: 0 }];
    const japan = squash(await textOf(await renderInvoicePdf({ ...base, lines: outLines, vatSummary, customer: { ...base.customer, country: "JP" } }, fonts)));
    expect(japan).toContain(squash("Místo plnění mimo tuzemsko"));
    expect(japan).not.toContain("přefakturace");
    const czech = squash(await textOf(await renderInvoicePdf({ ...base, lines: outLines, vatSummary }, fonts)));
    expect(czech).toContain(squash("Mimo předmět daně – přefakturace"));
  });

  it("names the quote and the route when the invoice carries them, and leaves them out on older ones", async () => {
    const fonts = await loadPdfFonts();
    const shipment = { ...base.shipment, quoteNumber: "QCZ20261110003", routeFrom: "Hamburg (DEHAM)", routeTo: "Shanghai (CNSGH)" };
    const text = squash(await textOf(await renderInvoicePdf({ ...base, shipment }, fonts)));
    for (const expected of ["Nabídka / Quote", "QCZ20261110003", "Trasa / Routing", "Hamburg (DEHAM) → Shanghai (CNSGH)"]) {
      expect(text).toContain(squash(expected));
    }
    // one side unknown: a dash in its place
    const half = squash(await textOf(await renderInvoicePdf({ ...base, shipment: { ...base.shipment, routeFrom: "", routeTo: "Praha" } }, fonts)));
    expect(half).toContain(squash("— → Praha"));
    // an invoice issued before these were kept
    const older = squash(await textOf(await renderInvoicePdf(base, fonts)));
    expect(older).not.toContain("Nabídka");
    expect(older).not.toContain("Trasa");
  });

  it("prints the ČNB rate at DUZP with its fixing date, and the ROE note for converted lines", async () => {
    const cnbRated: InvoiceForPdf = {
      ...base,
      fxWeek: "",
      fxFixingDate: "2026-10-13",
      roePct: "102.000",
      lines: [{ ...base.lines[0]!, unitCurrency: "USD" }, ...base.lines.slice(1)],
    };
    const text = squash(await textOf(await renderInvoicePdf(cnbRated, await loadPdfFonts())));
    expect(text).toContain(squash("Kurz ČNB k DUZP / CNB rate at tax date: 1 EUR = 25.123 CZK (fixing 13.10.2026)"));
    expect(text).toContain(squash("Položky v jiné měně přepočteny kurzem ČNB k DUZP + 2 %"));
    expect(text).not.toContain("2026-W42");
  });

  it("titles a credit note, refers to the invoice and shows the refund", async () => {
    const bytes = await renderInvoicePdf(
      {
        ...base,
        kind: "credit_note",
        number: "CN2026CZ00000028-001",
        correctsNumber: "INV2026CZ00000028-001",
        creditReason: "Špatná sazba",
        net: "-1100.00",
        vat: "-21.00",
        gross: "-1121.00",
        lines: base.lines.map((l) => ({ ...l, qty: `-${l.qty}`, net: `-${l.net}` })),
      },
      await loadPdfFonts(),
    );
    const text = squash(await textOf(bytes));
    expect(text).toContain("OPRAVNÝDAŇOVÝDOKLAD");
    expect(text).toContain("INV2026CZ00000028-001");
    expect(text).toContain("Špatnásazba");
    expect(text).toContain("KVRÁCENÍ");
    expect(text).toContain(squash("1 121.00 EUR"));
  });

  const creditNote = {
    ...base,
    kind: "credit_note",
    number: "CN2026CZ00000028-001",
    correctsNumber: "INV2026CZ00000028-001",
    creditReason: "Sleva",
    net: "-100.00",
    vat: "0.00",
    gross: "-100.00",
    lines: [{ ...base.lines[0]!, qty: "-1.00", net: "-100.00", unitPrice: "100.00" }],
  };

  it("says a credit note of an invoice not paid lowers what is due, and to what (B15)", async () => {
    const bytes = await renderInvoicePdf({ ...creditNote, creditEffect: { reducedTo: 1021, refund: 0 } }, await loadPdfFonts());
    const text = squash(await textOf(bytes));
    expect(text).toContain(squash("SNIŽUJE ÚHRADU / REDUCES THE AMOUNT DUE"));
    expect(text).not.toContain("KVRÁCENÍ");
    expect(text).toContain(squash("100.00 EUR"));
    expect(text).toContain(squash("Faktura INV2026CZ00000028-001 nově / Invoice now"));
    expect(text).toContain(squash("1 021.00 EUR"));
  });

  it("keeps To be refunded for what was paid beyond the new total, with that amount (B15)", async () => {
    const bytes = await renderInvoicePdf({ ...creditNote, creditEffect: { reducedTo: 1021, refund: 60 } }, await loadPdfFonts());
    const text = squash(await textOf(bytes));
    expect(text).toContain(squash("K VRÁCENÍ / TO BE REFUNDED"));
    expect(text).toContain(squash("60.00 EUR"));
    expect(text).not.toContain("SNIŽUJEÚHRADU");
    // Mock council S8-4: the other 40 of the 100 credited lowers what is due, on its own row.
    expect(text).toContain(squash("Snižuje úhradu / Reduces the amount due"));
    expect(text).toContain(squash("40.00 EUR"));
  });

  it("states no reduction row when the whole credit note is refunded (S8-4)", async () => {
    const text = squash(await textOf(await renderInvoicePdf({ ...creditNote, creditEffect: { reducedTo: 1021, refund: 100 } }, await loadPdfFonts())));
    expect(text).toContain(squash("K VRÁCENÍ / TO BE REFUNDED"));
    expect(text).not.toContain(squash("Snižuje úhradu / Reduces the amount due"));
  });

  it("prints the customer's own reference as Your ref., never the Personal Reference; an older invoice as it did (B17)", async () => {
    const fonts = await loadPdfFonts();
    const now = squash(await textOf(await renderInvoicePdf({ ...base, shipment: { ...base.shipment, customerReference: "TEST UC-BILL" } }, fonts)));
    expect(now).toContain(squash("Vaše ref. / Your ref."));
    expect(now).toContain("TESTUC-BILL");
    expect(now).not.toContain("PO-9");
    // Issued before the Customer Reference was kept: the Personal Reference, as that invoice always printed it.
    expect(yourReference({ personalReference: "PO-9" })).toBe("PO-9");
    // Newer, with no Customer Reference: no "Your ref." at all, the Personal Reference may be internal.
    expect(yourReference({ personalReference: "PO-9", customerReference: " " })).toBe("");
    expect(yourReference({ personalReference: "PO-9", customerReference: "" })).toBe("");
    expect(yourReference({ personalReference: "", customerReference: "" })).toBe("");
    const none = squash(await textOf(await renderInvoicePdf({ ...base, shipment: { ...base.shipment, customerReference: "" } }, fonts)));
    expect(none).not.toContain(squash("Vaše ref. / Your ref."));
    expect(none).not.toContain("PO-9");
  });

  it("continues long invoices on further pages and keeps the same output", async () => {
    const many = { ...base, lines: Array.from({ length: 70 }, (_, i) => ({ ...base.lines[0]!, description: `Line ${i + 1} with a rather long description that has to wrap onto a second row` })) };
    const fonts = await loadPdfFonts();
    const a = await renderInvoicePdf(many, fonts);
    const doc = await PDFDocument.load(a);
    expect(doc.getPageCount()).toBeGreaterThan(1);
    const text = squash(await textOf(a));
    expect(text).toContain("Line70");
    expect(text).toContain(`Strana/Page${doc.getPageCount()}/${doc.getPageCount()}`);
    // same snapshot -> same content (bytes differ only in the random font-subset tag)
    const b = await renderInvoicePdf(many, fonts);
    expect(squash(await textOf(b))).toBe(text);
  });

  it("is no tax document, with no tax point date, of a company that pays no VAT", async () => {
    const fonts = await loadPdfFonts();
    const supplier = { ...base.supplier, vatPayer: false, dic: "" };
    const text = squash(await textOf(await renderInvoicePdf({ ...base, supplier }, fonts)));
    expect(text).toContain("FAKTURA");
    expect(text).not.toContain(squash("DAŇOVÝ DOKLAD"));
    expect(text).not.toContain(squash("DUZP / Tax point date"));
    const credit = squash(await textOf(await renderInvoicePdf({ ...creditNote, supplier }, fonts)));
    expect(credit).toContain("DOBROPIS");
    expect(credit).not.toContain(squash("DAŇOVÝ DOKLAD"));
    // In another currency the ČNB rate names no DUZP either.
    const lines = [{ ...base.lines[0]!, unitCurrency: "USD" }];
    const rated = squash(await textOf(await renderInvoicePdf({ ...base, supplier, lines, fxFixingDate: "2026-10-13", roePct: "102.000" }, fonts)));
    expect(rated).toContain(squash("Kurz ČNB / CNB rate: 1 EUR = 25.123 CZK (fixing 13.10.2026)"));
    expect(rated).toContain(squash("Items in other currencies converted at the CNB rate + 2 %"));
    expect(rated).not.toMatch(/DUZP|taxdate/);
  });

  it("has a QR payment only when it is certain which IBAN the account number has", async () => {
    const fonts = await loadPdfFonts();
    const hasQr = async (accountNumber: string, swift: string) => {
      const supplier = { ...base.supplier, bankAccount: { currency: "EUR", bankName: "", accountNumber, iban: "", swift } };
      return squash(await textOf(await renderInvoicePdf({ ...base, supplier }, fonts))).includes("QRPlatba");
    };
    expect(await hasQr("000019-0002000145399 / 0800", "")).toBe(true);
    expect(await hasQr("1110000006/0900", "GIBASKBX")).toBe(true);
    expect(await hasQr("1110000006/0900", "")).toBe(false);
    expect(await hasQr("19-2000145399/0800", "COBADEFF")).toBe(false);
  });

  it("marks a cancelled invoice on every page and asks for no payment", async () => {
    const fonts = await loadPdfFonts();
    const text = squash(await textOf(await renderInvoicePdf({ ...base, cancelled: true }, fonts)));
    expect(text).toContain(squash("ZRUŠENO / CANCELLED"));
    expect(text).not.toContain(squash("QR Platba"));
    expect(text).not.toContain(squash("K ÚHRADĚ"));
    expect(squash(await textOf(await renderInvoicePdf(base, fonts)))).toContain(squash("QR Platba"));
  });

  it("prints the whole footer note, however long", async () => {
    const footerNote = `${"Zapsáno u rejstříkového soudu, platby prosíme jen na uvedený účet. ".repeat(12)}KONEC`;
    const text = squash(await textOf(await renderInvoicePdf({ ...base, supplier: { ...base.supplier, footerNote } }, await loadPdfFonts())));
    expect(text).toContain("KONEC");
    const lines = Array.from({ length: 60 }, (_, i) => `řádek${i}`).join("\n");
    expect(squash(await textOf(await renderInvoicePdf({ ...base, supplier: { ...base.supplier, footerNote: lines } }, await loadPdfFonts())))).toContain("řádek59");
  });

  it("prints the largest amounts whole, and a buffer below the ČNB rate with its minus", async () => {
    const big = "999999999999.99";
    const vatSummary = [{ vatCode: "S21" as const, vatRate: 21, base: Number(big), vat: Number(big), baseCzk: Number(big), vatCzk: Number(big) }];
    const lines = [{ ...base.lines[0]!, unitPrice: big, net: big, unitCurrency: "USD" }];
    const text = squash(await textOf(await renderInvoicePdf({ ...base, net: big, gross: big, netCzk: big, grossCzk: big, vatSummary, lines, fxFixingDate: "2026-10-13", roePct: "98.500" }, await loadPdfFonts())));
    expect(text).toContain("999999999999.99EUR");
    expect(text).toContain(squash("k DUZP − 1.5 %"));
  });

  it("survives a broken logo", async () => {
    const bytes = await renderInvoicePdf({ ...base, supplier: { ...base.supplier, logoData: "data:image/png;base64,AAAA" } }, await loadPdfFonts());
    expect(bytes.length).toBeGreaterThan(1000);
  });
});

describe("unprintable", () => {
  it("gives the characters the PDF's font has no picture for, each once", async () => {
    expect(await unprintable(["Příliš žluťoučký kůň €", "Łódź → Αθήνα Москва"])).toBe("");
    expect(await unprintable(["東京 東", "ok"])).toBe("東京");
  });
});
