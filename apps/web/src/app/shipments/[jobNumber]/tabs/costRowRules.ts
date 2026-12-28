// Small rules of Costs Breakdown's open rows, kept apart from the tab so they can be tested on their own.

/** The few things of a pressed or focused element the rules read (an Element in the browser). */
interface FieldLike {
  tagName: string;
  type?: string;
  closest(selector: string): unknown;
}

/**
 * Whether an Enter closes the open row: only one in a plain text or amount box of the row itself. An Enter in a
 * Select (category, currency) or the vendor field picks from its list, and one in a pop-up of the row (a date
 * picker, a dialog - inside the row in React, not on the page) belongs to it: neither leaves the row (User Council
 * B3, O7). The row then stays open until it is left, as a click elsewhere leaves it.
 */
export function closesRow(target: EventTarget | null, row: { contains(node: Node | null): boolean }): boolean {
  const el = target as unknown as FieldLike | null;
  if (!el || el.tagName !== "INPUT" || (el.type ?? "text") !== "text") return false;
  if (el.closest(".ant-select, .ant-picker")) return false;
  return row.contains(el as unknown as Node);
}

/** The few things of an amount box the next rule reads (an input in a table cell, in the browser). */
interface BoxLike {
  closest(selector: string): { nextElementSibling: { querySelector(selector: string): unknown } | null } | null;
}

/**
 * The Cur box an Enter in an amount box goes on to: the currency picker in the next cell, when it is open. An Enter
 * in Est. Amount closed the row before its currency was picked, so 32,000 typed for a USD cost was kept in the
 * billing currency (mock council R4): it moves on to Cur instead, and an Enter there leaves the row open, as a list's
 * does (closesRow), until it is left. Null when the next cell has no open picker (the quote's currency, a locked
 * row): the Enter then does what it did.
 */
export function curBoxAfter<T>(box: BoxLike): T | null {
  const next = box.closest("td")?.nextElementSibling ?? null;
  return (next?.querySelector('.ant-select:not(.ant-select-disabled) input:not([readonly]):not([tabindex="-1"])') as T | null) ?? null;
}

/**
 * Whether a billed shipment's buying row takes its real cost (quantity, amount, currency): a late supplier
 * invoice typed by hand brings its amount with its number, so it reaches Accounts Payable with what is owed
 * (owner's answer to the User Council, Q1). Only on a line that has the number - the one typed in the row, while
 * it is being saved, else the stored one - and either no real amount yet, or a late one (its amount came on the line
 * after the billing, as the server stamps it) whose supplier invoice is not yet approved or paid (`lateRealCostOpen`,
 * read from the server - the web judges no moment itself, system-21 mock council review): typed left to right,
 * Qty → Real Cost → Cur, its currency is still picked after its amount, and a typo is put right on the job (mock
 * council M1). A real cost there when the customer was billed, or a late one once approved, stays as it is. Never
 * on a line of an invoice marked paid; the estimate stays as billed. The server checks the same (lib/billedLock
 * billedBuyingProblem).
 */
export const billedRealCostOpen = (
  row: { invoiceNumber: string; realAmount: string; lateRealCostOpen?: boolean },
  invoicePaid: boolean,
  number: string = row.invoiceNumber,
): boolean => !invoicePaid && !!number.trim() && (!row.realAmount.trim() || !!row.lateRealCostOpen);

/**
 * The invoice numbers typed into a billed shipment's rows (billedRealCostOpen's `number`), once a row's save of
 * `saved` is back: its own dropped, so the row's real cost follows the number the line holds again - one changed
 * from elsewhere later (another user, Document Reading) no longer leaves it open on the number typed here, to be
 * refused as "number first". A number typed on since stays until its own save.
 */
export function typedNumbersAfterSave(typed: Map<string, string>, id: string, saved: string): Map<string, string> {
  if (typed.get(id) !== saved) return typed;
  const next = new Map(typed);
  next.delete(id);
  return next;
}

/** A cost row's place in its list: the server lists them by `sortOrder`, and by when they were added where it is equal. */
interface PlacedRow {
  id: string;
  sortOrder: number;
}

/**
 * Where a row added at `at` goes (a copy under its row, a deleted row brought back), and the rows that move to make
 * room for it. Only the job's own rows move: Trucking's rows and a master job's shares keep their number (the server
 * refuses to move them), so theirs is a wall. Rows below move down as far as they must; where a wall is in the way,
 * the new row and the own rows above it move up instead - below zero if need be. Counting the rows out as 1, 2, 3
 * took the own rows below a share (numbered from 100,000) above it. With no room between two walls nothing moves,
 * and the new row takes the number of the row above it: added last, it comes after it.
 */
export function placeForNewRow(rows: readonly PlacedRow[], at: number, isOwn: (row: PlacedRow) => boolean): { sortOrder: number; moves: PlacedRow[] } {
  const above = rows.slice(0, at);
  const below = rows.slice(at);
  const last = above.at(-1);
  if (!last) return { sortOrder: (below[0]?.sortOrder ?? 1) - 1, moves: [] };

  const down: PlacedRow[] = [];
  let taken = last.sortOrder + 1;
  let wall: PlacedRow | null = null;
  for (const row of below) {
    if (row.sortOrder > taken) break;
    if (!isOwn(row)) {
      wall = row;
      break;
    }
    taken += 1;
    down.push({ id: row.id, sortOrder: taken });
  }
  if (!wall) return { sortOrder: last.sortOrder + 1, moves: down };

  const up: PlacedRow[] = [];
  let next = wall.sortOrder;
  const moveUp = (row: PlacedRow) => {
    next = Math.min(row.sortOrder, next - 1);
    if (next !== row.sortOrder) up.push({ id: row.id, sortOrder: next });
  };
  below.slice(0, down.length).reverse().forEach(moveUp);
  const sortOrder = Math.min(last.sortOrder + 1, next - 1);
  next = sortOrder;
  for (const row of [...above].reverse()) {
    if (row.sortOrder < next) break;
    if (!isOwn(row)) return { sortOrder: last.sortOrder, moves: [] };
    moveUp(row);
  }
  return { sortOrder, moves: up };
}

/** The codes that come as an import and an export twin, the import's first. */
const DIRECTION_TWINS: readonly (readonly [string, string])[] = [
  ["customs_import", "customs_export"],
  ["air_import_handling", "air_export_handling"],
];

/**
 * A category list with the job's own direction first in each import / export twin: "customs" typed
 * on an export listed the import customs-clearance fee first (user council O25). Everything else
 * keeps its place; a job with no direction keeps the list as it is.
 */
export function ownDirectionFirst<T extends { value: string }>(options: T[], tradeDirection: string | null | undefined): T[] {
  const dir = (tradeDirection ?? "").trim().toLowerCase();
  if (dir !== "import" && dir !== "export") return options;
  const out = [...options];
  for (const [imp, exp] of DIRECTION_TWINS) {
    const [own, other] = dir === "export" ? [exp, imp] : [imp, exp];
    const o = out.findIndex((x) => x.value === own);
    const t = out.findIndex((x) => x.value === other);
    if (o < 0 || t < 0 || o < t) continue;
    const [moved] = out.splice(o, 1);
    out.splice(t, 0, moved!);
  }
  return out;
}

/** What is said after Copy from buying of the rows that came without an amount - no estimate, the only figure copied - or "". */
export function copiedWithoutAmount(rows: readonly { estAmount: string | null }[]): string {
  const n = rows.filter((r) => !(r.estAmount ?? "").trim()).length;
  if (!n) return "";
  return n === 1
    ? "1 copied row has no estimate, so its selling amount is empty: type it in"
    : `${n} copied rows have no estimate, so their selling amounts are empty: type them in`;
}

/**
 * The buying rows Copy from buying leaves out: a quote's, while selling holds lines of a quote. The quote's own
 * selling lines are their price, and nothing links the two, so copied as well they were charged twice (Shipments
 * faults of 28 Dec 2026, no. 17). A job has the lines of one quote at a time: another one replaces them.
 */
export function pricedByQuote<T extends { sourceQuoteNumber: string }>(buying: readonly T[], selling: readonly { sourceQuoteNumber: string }[]): T[] {
  return selling.some((s) => s.sourceQuoteNumber) ? buying.filter((b) => b.sourceQuoteNumber) : [];
}

/** Said of those rows, or "" when there are none. */
export const leftToQuote = (n: number): string =>
  n ? `${n} buying ${n === 1 ? "row" : "rows"} from the quote ${n === 1 ? "was" : "were"} not copied: the quote's selling lines are here already` : "";

/**
 * Said after a save that put a line on a supplier invoice other jobs are on too, or "" (fault no. 19). Often right -
 * one invoice for several jobs - so it is only said; with a mistyped number two invoices would be paid as one.
 */
export function invoiceAlsoOnText(cost: { invoiceNumber: string; vendor: string; invoiceAlsoOn?: string[] }): string {
  const on = cost.invoiceAlsoOn ?? [];
  if (!on.length) return "";
  const where = on.length > 3 ? `${on.slice(0, 3).join(", ")} and ${on.length - 3} more` : on.join(", ");
  return `Invoice ${cost.invoiceNumber.trim()}${cost.vendor.trim() ? ` of ${cost.vendor.trim()}` : ""} is also on ${where}: Accounts Payable takes them as one invoice. If yours is another invoice, correct the number.`;
}
