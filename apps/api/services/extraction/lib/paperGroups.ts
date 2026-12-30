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

/**
 * Whether a file has several House B/Ls first and all its papers after the last one: standing there says nothing of whose they are.
 */
function allAfterTheLast(fileName: string, pages: readonly PaperPage[], papers: readonly { paper: PreAlertPaper }[]): boolean {
  const houses = new Set(pages.flatMap((p) => (p.fileName === fileName && p.type === "HBL" && p.ref ? [normalizeHblRef(p.ref)] : [])));
  const after = new Set(papers.flatMap(({ paper }) => (paper.sourceFileName === fileName && paper.afterHouseBol ? [normalizeHblRef(paper.afterHouseBol)] : [])));
  return houses.size > 1 && after.size === 1;
}

/**
 * One entry per invoice or packing list, in the order of the pages. A page goes on with the paper right before it in the
 * same file when it is of the same kind and does not name another number.
 */
export function groupPapers<T extends PaperPage>(pages: readonly T[]): { paper: PreAlertPaper; pages: T[] }[] {
  const papers: { paper: PreAlertPaper; pages: T[] }[] = [];
  let open: { paper: PreAlertPaper; pages: T[]; type: string } | null = null;
  let house = { fileName: "", ref: "" };
  for (const page of pages) {
    if (page.type === "HBL") house = { fileName: page.fileName, ref: page.ref || (house.fileName === page.fileName ? house.ref : "") };
    const documentType = DOCUMENT_TYPES[page.type];
    if (!documentType) {
      open = null;
      continue;
    }
    const [seller, buyer, houseBol] = [page.seller ?? "", page.buyer ?? "", page.houseBol ?? ""];
    const number = page.ref;
    const goesOn: boolean =
      !!open && open.type === page.type && open.paper.sourceFileName === page.fileName && (!number || !open.paper.number || normalizeHblRef(number) === normalizeHblRef(open.paper.number));
    if (open && goesOn) {
      open.pages.push(page);
      open.paper.pages.push(page.filePageNum);
      open.paper.number ||= number;
      open.paper.seller ||= seller;
      open.paper.buyer ||= buyer;
      open.paper.houseBol ||= houseBol;
      continue;
    }
    const afterHouseBol = house.fileName === page.fileName ? house.ref : "";
    open = {
      type: page.type,
      pages: [page],
      paper: { index: papers.length, documentType, number, seller, buyer, houseBol, afterHouseBol, sourceFileName: page.fileName, pages: [page.filePageNum] },
    };
    papers.push(open);
  }
  for (const { paper } of papers) if (allAfterTheLast(paper.sourceFileName, pages, papers)) paper.afterHouseBol = "";
  return papers.map(({ paper, pages: own }) => ({ paper, pages: own }));
}
