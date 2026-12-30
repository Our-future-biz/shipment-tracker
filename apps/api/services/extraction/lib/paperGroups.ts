import { sameCompanyName } from "../../../lib/companyName";
import type { PreAlertPaper } from "../interfaces/interfaces";
import { normalizeHblRef } from "./hblGroups";

// The invoices and packing lists of a pre-alert, each with its own pages (Council Outlay 17, H7). Pure.

export interface PaperPage {
  pageNum: number;
  fileName: string;
  filePageNum: number;
  type: string;
  /** The number of the House B/L, invoice or packing list on the page; "" when none was read. */
  ref: string;
  seller?: string;
  buyer?: string;
  /** On an invoice or packing list: the House B/L number printed on it. */
  houseBol?: string;
}

const DOCUMENT_TYPES: Readonly<Record<string, string>> = { INVOICE: "Invoice", PACKING_LIST: "Packing list" };

const differs = (a: string, b: string, same: (a: string, b: string) => boolean): boolean => !!a && !!b && !same(a, b);
const sameNumber = (a: string, b: string): boolean => normalizeHblRef(a) === normalizeHblRef(b);

/**
 * Whether a page of the same kind right after a paper is of another one: it names another number, House B/L or buyer. A
 * seller alone does not tell: a following page may have the bank's name in its place.
 */
const isAnother = (paper: PreAlertPaper, { ref, houseBol = "", buyer = "" }: PaperPage): boolean =>
  differs(paper.number, ref, sameNumber) || differs(paper.houseBol, houseBol, sameNumber) || differs(paper.buyer, buyer, sameCompanyName);

/** What stands for a House B/L whose number was not read: another one than any that was. */
const UNREAD = "?";

/**
 * One entry per invoice or packing list, in the order of the pages. A page goes on with the paper right before it in the
 * same file when it is of the same kind and does not name another number, House B/L or buyer. The House B/L before a paper
 * is told only where a single one stands between it and the papers before.
 */
export function groupPapers<T extends PaperPage>(pages: readonly T[]): { paper: PreAlertPaper; pages: T[] }[] {
  const papers: { paper: PreAlertPaper; pages: T[] }[] = [];
  let open: { paper: PreAlertPaper; pages: T[] } | null = null;
  // The House B/Ls last met in this file with no paper between them, by their compared number.
  let houses = new Map<string, string>();
  let last: T | null = null;
  for (const page of pages) {
    // Two files of one name have their pages counted from 1 each.
    if (last?.fileName !== page.fileName || page.filePageNum <= last.filePageNum) [open, houses] = [null, new Map()];
    const documentType = DOCUMENT_TYPES[page.type];
    if (page.type === "HBL") {
      const [follows, afterPaper] = [last?.fileName === page.fileName && last.type === "HBL", !!last && !!DOCUMENT_TYPES[last.type]];
      if (afterPaper) houses = new Map();
      // A page without a number right after a House B/L's is its next one (as groupHblPages).
      if (page.ref || !follows || houses.size === 0) houses.set(page.ref ? normalizeHblRef(page.ref) : UNREAD, page.ref);
    }
    last = page;
    if (!documentType) {
      open = null;
      continue;
    }
    const { ref: number, seller = "", buyer = "", houseBol = "" } = page;
    if (open && open.paper.documentType === documentType && !isAnother(open.paper, page)) {
      open.pages.push(page);
      open.paper.pages.push(page.filePageNum);
      open.paper.number ||= number;
      open.paper.seller ||= seller;
      open.paper.buyer ||= buyer;
      open.paper.houseBol ||= houseBol;
      continue;
    }
    const afterHouseBol = houses.size === 1 ? [...houses.values()][0]! : "";
    open = {
      pages: [page],
      paper: { index: papers.length, documentType, number, seller, buyer, houseBol, afterHouseBol, sourceFileName: page.fileName, pages: [page.filePageNum] },
    };
    papers.push(open);
  }
  return papers;
}
