import type { interfaces } from "@/lib/api/client";
import { isCancelled } from "@/lib/enums";
import { fold } from "@/lib/fold";
import { sameNumber } from "./preAlertHouses";

// Whose the invoices and packing lists of a pre-alert are (Council Outlay 17, H7): a suggestion a person confirms. Pure.

export type PreAlertPaper = interfaces.PreAlertPaper;
type Shipment = Pick<interfaces.MasterJobShipmentItem, "id" | "jobNumber" | "status" | "houseBolNumber" | "shipper" | "consignee">;

export interface PaperSuggestion {
  shipmentId: string;
  /** What it goes by, in words. */
  why: string;
}

/** What a company is, not its name. */
const LEGAL_FORMS = new Set(["sro", "spol", "as", "ks", "vos", "ltd", "limited", "co", "company", "corp", "corporation", "inc", "incorporated", "llc", "gmbh", "ag", "kg", "sa", "srl", "spa", "bv", "nv", "sp", "zoo", "oy", "ab", "plc", "pte", "pvt"]);

/** A company's name to compare: its first line, without accents, punctuation and what kind of company it is. */
export function companyWords(party: string): string {
  const first = party.split(/\r?\n/).find((l) => l.trim()) ?? "";
  const words = fold(first).replace(/\./g, "").split(/[^\p{L}\p{N}]+/u);
  // "s. r. o.", "spol. s r.o." and "a. s." are written with and without spaces.
  return words
    .filter((w) => w && !LEGAL_FORMS.has(w))
    .join(" ")
    .replace(/( s)? r ?o$| a s$/, "");
}

/** What stands on a paper in place of a company: "TO ORDER OF KOMERCNI BANKA", "SAME AS CONSIGNEE". */
const NO_COMPANY = /^(to (the )?order|same as)\b/;

/** Whether a name read on a paper is the shipment's: null while either has no company's name there. */
function fits(read: string, has: string): boolean | null {
  const known = [read, has].every((party) => companyWords(party).length >= 3 && !NO_COMPANY.test(companyWords(party)));
  return known ? sameCompany(read, has) : null;
}

/** Whether two parties are one company: the same name, or one that goes on where the other stops ("ACME" and "ACME Praha"). */
export function sameCompany(a: string, b: string): boolean {
  const [x, y] = [companyWords(a), companyWords(b)].sort((p, q) => p.length - q.length) as [string, string];
  return x.length >= 3 && (x === y || y.startsWith(`${x} `));
}

/** The shipment a paper is suggested for; null where nothing, or more than one, answers to it. */
export function suggestShipment(paper: PreAlertPaper, all: readonly Shipment[]): PaperSuggestion | null {
  const shipments = all.filter((s) => !isCancelled(s.status));
  const only = (matching: readonly Shipment[], why: string): PaperSuggestion | null => (matching.length === 1 ? { shipmentId: matching[0]!.id, why } : null);
  // A House B/L printed on it settles it, also when none here has it.
  if (paper.houseBol) return only(shipments.filter((s) => sameNumber(s.houseBolNumber, paper.houseBol)), `House B/L ${paper.houseBol} is printed on it`);
  const sells = shipments.filter((s) => fits(paper.seller, s.shipper));
  const buys = shipments.filter((s) => fits(paper.buyer, s.consignee));
  const both = sells.filter((s) => buys.includes(s));
  const named = new Set((both.length > 0 ? both : [...sells, ...buys]).map((s) => s.id));
  const before = shipments.filter((s) => sameNumber(s.houseBolNumber, paper.afterHouseBol));
  // What another buyer is printed on is not theirs, whoever sells it and wherever it stands.
  const notOfAnother = (matching: readonly Shipment[]) => matching.filter((s) => fits(paper.buyer, s.consignee) !== false);
  if (both.length === 1) return only(both, "Shipper and consignee fit");
  // The names fit several, or a seller one and a buyer another: the House B/L before it may tell which.
  if (named.size > 1) return only(notOfAnother(before.filter((s) => named.has(s.id))), `It comes after House B/L ${paper.afterHouseBol}, and the names fit`);
  if (named.size === 1 && !before.some((s) => !named.has(s.id))) return only(notOfAnother(shipments.filter((s) => named.has(s.id))), sells.length > 0 ? "The shipper fits" : "The consignee fits");
  if (named.size === 1) return null;
  // Where it stands counts only while no name read on it says otherwise.
  return only(notOfAnother(before).filter((s) => fits(paper.seller, s.shipper) !== false), `It comes after House B/L ${paper.afterHouseBol}`);
}

/** Why a paper has no suggestion, in words. */
export const noSuggestionWhy = ({ houseBol, seller, buyer }: Pick<PreAlertPaper, "houseBol" | "seller" | "buyer">): string => {
  if (houseBol) return `House B/L ${houseBol} is printed on it, which no single shipment here has`;
  return seller || buyer ? "Its names do not point to one shipment" : "Nothing on it says whose it is";
};

/** "Invoice INV-7", "Packing list" - and where its pages are. */
export const paperName = ({ documentType, number }: Pick<PreAlertPaper, "documentType" | "number">): string => [documentType, number].filter(Boolean).join(" ");
export const paperPages = ({ sourceFileName, pages }: Pick<PreAlertPaper, "sourceFileName" | "pages">): string =>
  `${sourceFileName}, ${pages.length === 1 ? "page" : "pages"} ${pages.length > 1 ? `${pages[0]}–${pages.at(-1)}` : pages[0]}`;
