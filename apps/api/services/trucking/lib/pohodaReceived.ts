import { POHODA_APPLICATION, POHODA_ENCODING, POHODA_NS, Xml, cut } from "../../../lib/pohoda";

// Approved haulier invoices and credit notes as a Pohoda (Stormware) XML import of received documents (přijaté
// faktury; Owl Council 3, D13): one dat:dataPack, an inv:invoice per document, the same shape as the issued
// invoices' file (services/invoicing/lib/pohodaXml) - read from Stormware's invoice.xsd: invoiceType
// receivedInvoice / receivedCreditNotice, originalDocument (the haulier's own number), symVar, date (received),
// dateTax (DUZP), dateAccounting, dateDue, partnerIdentity, paymentType draft, items with rateVAT, and the summary
// in CZK (homeCurrency) with the foreign total (foreignCurrency). Pure: the same documents give the same file.
//
// To confirm with the accountant on a test import (not decided here): the Členění DPH of a received invoice (none is
// set: Pohoda's default applies - a foreign haulier's reverse charge is booked there), a credit note as a
// receivedCreditNotice with negative amounts, and Pohoda's own number series for received documents (no number is
// requested: Pohoda gives the next one; the haulier's number is the original document).

const MAX = { symVar: 20, original: 32, text: 240, itemText: 90, company: 255, street: 64, city: 45, zip: 15, ico: 15, dic: 18 } as const;

export interface ReceivedParty {
  name: string;
  street: string;
  city: string;
  zip: string;
  ico: string;
  dic: string;
  /** ISO 3166 alpha-2 */
  country: string;
}

/** One approved haulier invoice or credit note, as the file needs it. */
export interface ReceivedDoc {
  id: string;
  kind: "INVOICE" | "CREDIT_NOTE";
  /** The haulier's own number */
  invoiceNumber: string;
  /** A credit note: the number of the haulier's invoice it gives back on */
  creditsInvoiceNumber: string;
  issueDate: string;
  duzp: string | null;
  receivedOn: string | null;
  dueDate: string | null;
  currency: "CZK" | "EUR";
  /** CZK for 1 EUR, ČNB, of the DUZP (null in CZK) */
  rate: number | null;
  net: number;
  vat: number;
  gross: number;
  partner: ReceivedParty;
  /** What it charges for, each net in its currency (the trips and deliveries) */
  lines: { text: string; net: number }[];
  /** Why it must not be paid for now, said first in the internal note (Test Council S10-02); absent when it may */
  doNotPay?: string;
}

/** The haulier's sanctions screening found a (possible) match: the document is booked, and marked so nobody pays it from the bank (Test Council S10-02). */
export const DO_NOT_PAY_SCREENING = "NEPLATIT – sankční kontrola";

const cents = (n: number) => Math.round(n * 100);
const money = (n: number) => {
  const c = cents(n);
  return (c === 0 ? 0 : c / 100).toFixed(2);
};
const rateText = (r: number) => String(Math.round(r * 1_000_000) / 1_000_000);

/** The variable symbol of the haulier's invoice: its digits, at most 20 (none when it has no digit). */
export const receivedSymVar = (invoiceNumber: string) => invoiceNumber.replace(/\D/g, "").slice(-MAX.symVar);

/** Why a document cannot go in the file (it is then entered in Pohoda by hand); null when it can. */
export function receivedProblem(d: ReceivedDoc): string | null {
  if (d.currency !== "CZK" && !(d.rate && d.rate > 0)) return `there is no ČNB rate for ${d.currency} on its DUZP`;
  // A total rounded on the paper (Test Council S6-06) is entered as printed; how its rounding is booked is the accountant's (S11-Q3).
  if (cents(d.net) + cents(d.vat) !== cents(d.gross)) {
    return Math.abs(cents(d.gross) - cents(d.net) - cents(d.vat)) <= 50
      ? `its total is rounded on the paper (net + VAT ${money(d.net + d.vat)}, total ${money(d.gross)}): enter it in Pohoda by hand with its rounding`
      : "its net and VAT do not add up to its total";
  }
  if (d.lines.length && d.lines.reduce((n, l) => n + cents(l.net), 0) !== cents(d.net)) return "its lines do not add up to its net total";
  if (!d.partner.name.trim()) return "the haulier's name is not known";
  return null;
}

/** By DUZP (the issue day without one), an invoice before a credit note of the same day, then by number. */
export function receivedOrder(a: ReceivedDoc, b: ReceivedDoc): number {
  const da = a.duzp ?? a.issueDate;
  const db = b.duzp ?? b.issueDate;
  if (da !== db) return da < db ? -1 : 1;
  if (a.kind !== b.kind) return a.kind === "INVOICE" ? -1 : 1;
  return a.invoiceNumber < b.invoiceNumber ? -1 : a.invoiceNumber > b.invoiceNumber ? 1 : 0;
}

function writeDoc(x: Xml, d: ReceivedDoc) {
  const credit = d.kind === "CREDIT_NOTE";
  // A credit note gives back: its amounts go in negative.
  const sign = credit ? -1 : 1;
  const home = d.currency === "CZK";
  const toCzk = (n: number) => (home ? n : Math.round(n * (d.rate ?? 0) * 100) / 100);
  const taxDay = d.duzp ?? d.issueDate;
  const withVat = cents(d.vat) !== 0;

  x.open("dat:dataPackItem", { id: cut(`HI-${d.invoiceNumber}-${d.id.slice(0, 8)}`, 64), version: "2.0" }).open("inv:invoice", { version: "2.0" });
  x.open("inv:invoiceHeader");
  x.leaf("inv:invoiceType", credit ? "receivedCreditNotice" : "receivedInvoice");
  x.leaf("inv:symVar", receivedSymVar(d.invoiceNumber));
  x.leaf("inv:originalDocument", cut(d.invoiceNumber, MAX.original));
  x.leaf("inv:date", d.receivedOn ?? d.issueDate);
  x.leaf("inv:dateTax", taxDay);
  x.leaf("inv:dateAccounting", taxDay);
  x.leaf("inv:dateDue", d.dueDate ?? "");
  x.leaf(
    "inv:text",
    cut(credit ? `Dobropis dopravce k faktuře ${d.creditsInvoiceNumber}` : `Přeprava: ${d.lines.map((l) => l.text).join(", ") || d.invoiceNumber}`, MAX.text),
  );
  const p = d.partner;
  x.open("inv:partnerIdentity").open("typ:address");
  x.leaf("typ:company", cut(p.name, MAX.company))
    .leaf("typ:city", cut(p.city, MAX.city))
    .leaf("typ:street", cut(p.street, MAX.street))
    .leaf("typ:zip", cut(p.zip, MAX.zip))
    .leaf("typ:ico", cut(p.ico, MAX.ico))
    .leaf("typ:dic", cut(p.dic, MAX.dic));
  if (p.country && p.country !== "CZ") x.ref("typ:country", p.country);
  x.close("typ:address").close("inv:partnerIdentity");
  x.open("inv:paymentType").leaf("typ:paymentType", "draft").close("inv:paymentType");
  x.leaf("inv:intNote", `${d.doNotPay ? `${d.doNotPay}; ` : ""}${credit ? "Dobropis" : "Faktura"} dopravce ${d.invoiceNumber} ze Shipment Tracker${home ? "" : `; kurz ČNB k DUZP 1 ${d.currency} = ${rateText(d.rate!)} CZK`}`);
  x.close("inv:invoiceHeader");

  // Items: one per trip or delivery, its net as a single price without VAT; or one for the whole net.
  const items = d.lines.length ? d.lines : [{ text: `Přeprava ${d.invoiceNumber}`, net: d.net }];
  x.open("inv:invoiceDetail");
  for (const item of items) {
    x.open("inv:invoiceItem");
    x.leaf("inv:text", cut(item.text, MAX.itemText) || "Přeprava");
    x.leaf("inv:quantity", "1");
    x.leaf("inv:payVAT", "false");
    x.leaf("inv:rateVAT", withVat ? "high" : "none");
    x.open(home ? "inv:homeCurrency" : "inv:foreignCurrency").leaf("typ:unitPrice", money(sign * item.net)).close(home ? "inv:homeCurrency" : "inv:foreignCurrency");
    x.close("inv:invoiceItem");
  }
  x.close("inv:invoiceDetail");

  x.open("inv:invoiceSummary");
  x.leaf("inv:roundingDocument", "none");
  x.leaf("inv:roundingVAT", "noneEveryRate");
  x.open("inv:homeCurrency");
  if (withVat) {
    const base = toCzk(d.net);
    const vat = toCzk(d.vat);
    x.leaf("typ:priceHigh", money(sign * base));
    x.leaf("typ:priceHighVAT", money(sign * vat));
    x.leaf("typ:priceHighSum", money(sign * (base + vat)));
  } else {
    x.leaf("typ:priceNone", money(sign * toCzk(d.net)));
  }
  x.close("inv:homeCurrency");
  if (!home) {
    x.open("inv:foreignCurrency");
    x.ref("typ:currency", d.currency);
    x.leaf("typ:rate", rateText(d.rate!));
    x.leaf("typ:amount", "1");
    x.leaf("typ:priceSum", money(sign * d.gross));
    x.close("inv:foreignCurrency");
  }
  x.close("inv:invoiceSummary");
  x.close("inv:invoice").close("dat:dataPackItem");
}

/** The dataPack of received documents as text; documents with a receivedProblem must be left out first. */
export function buildReceivedXml(pack: { id: string; ico: string; note: string; documents: ReceivedDoc[] }): string {
  const x = new Xml();
  const attrs: Record<string, string> = { version: "2.0", id: cut(pack.id, 64) };
  if (pack.ico.trim()) attrs.ico = cut(pack.ico, MAX.ico);
  attrs.application = POHODA_APPLICATION;
  attrs.note = pack.note;
  x.open("dat:dataPack", { ...attrs, "xmlns:dat": POHODA_NS.dat, "xmlns:inv": POHODA_NS.inv, "xmlns:typ": POHODA_NS.typ });
  for (const d of [...pack.documents].sort(receivedOrder)) writeDoc(x, d);
  x.close("dat:dataPack");
  return `<?xml version="1.0" encoding="${POHODA_ENCODING}"?>\n${x.toString()}\n`;
}

/** "pohoda-haulier-invoices-2026-11-01-2026-11-30.xml" */
export const receivedFileName = (from: string, to: string) => `pohoda-haulier-invoices-${from}-${to}.xml`;
