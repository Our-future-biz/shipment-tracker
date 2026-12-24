import { ErrCode, isAPIError } from "@/lib/api";
import { normaliseAmount } from "@/lib/money";

/** Some parts of a cost line, by field name; "" for none. */
export type LineParts = Record<string, string | undefined>;

const isAmount = (field: string) => /(qty|amount)$/i.test(field);
/** A part as the server stores what was typed: "4 999,50" is 4999.5. */
const asStored = (field: string, typed: string) => (isAmount(field) ? (normaliseAmount(typed) ?? typed) : typed);

/** What the page showed of the parts a save changes: as a box last drew it, else as the row has it. */
export function shownParts(row: object, drawn: (field: string) => string | undefined, change: object, fields: readonly string[]): LineParts {
  return Object.fromEntries(
    fields.filter((f) => (change as LineParts)[f] !== undefined).map((f) => [f, drawn(f) ?? String((row as Record<string, unknown>)[f] ?? "")]),
  );
}

interface Line {
  tail: Promise<unknown>;
  known: LineParts;
  waiting: number;
}

/**
 * The saves of one cost line one after another, each told what the page showed of what it changes, so the server
 * refuses one typed over someone else's newer value (fault 292). A field changed twice in a row is no such conflict:
 * the second save goes on what the first one left, not on the row as drawn before it.
 */
export const lineSaveQueue = () => {
  const lines = new Map<string, Line>();
  return <T>(id: string, shown: LineParts, change: object, save: (was: LineParts) => Promise<T>): Promise<T> => {
    const l = lines.get(id) ?? { tail: Promise.resolve(), known: {}, waiting: 0 };
    lines.set(id, l);
    l.waiting += 1;
    const saving = l.tail.then(async () => {
      const saved = await save(Object.fromEntries(Object.keys(shown).map((f) => [f, l.known[f] ?? shown[f]])));
      for (const f of Object.keys(shown)) l.known[f] = asStored(f, (change as LineParts)[f] ?? "");
      return saved;
    });
    l.tail = saving.catch(() => undefined);
    // Idle again: the next save starts from the row as drawn then.
    void l.tail.then(() => {
      l.waiting -= 1;
      if (l.waiting === 0 && lines.get(id) === l) lines.delete(id);
    });
    return saving;
  };
};

/** The job page's one queue: it outlives the tab, as the real costs' does (realCostSaves). */
export const lineSaves = lineSaveQueue();

/** What a text box does with text whose save failed: keep it and send it "again" on the next leaving, or show the line's "stored" text; null once saved. */
export type TextAfterSave = "again" | "stored" | null;

/** Sent again only where that can help: the server was not reached, or could not do it just now. What it refused, it refuses again. */
export const textAfterFailure = (e: unknown): TextAfterSave =>
  isAPIError(e) && e.code !== ErrCode.Unknown && e.code !== ErrCode.Unavailable && e.code !== ErrCode.Internal ? "stored" : "again";

/** A quantity typed "1,234": the box reads commas in threes as thousands, a Czech reader as 1.234 (fault 47). */
export const AMBIGUOUS_QTY = "Write 1234 or 1.23: 1,234 can be read both ways";
export const ambiguousQty = (typed: string): string | null => (/^\s*-?[1-9]\d{0,2},\d{3}\s*$/.test(typed) ? AMBIGUOUS_QTY : null);

/** What a copy from a quote replaces, as the server counted it. */
export interface CopyReplaces {
  quoteNumbers: string[];
  buying: number;
  buyingKept: number;
  selling: number;
  sellingInvoiced: number;
}

const count = (n: number, side: string) => `${n} ${side} line${n === 1 ? "" : "s"}`;

/** What the Copy from quote dialog says before the copy replaces an earlier one (owner's decision of 23 Dec 2026). */
export function replacesLines(r: CopyReplaces): string[] {
  const going = [r.buying ? count(r.buying, "buying") : "", r.selling ? count(r.selling, "selling") : ""].filter(Boolean);
  return [
    going.length ? `Replaced: ${going.join(" and ")} copied from ${r.quoteNumbers.join(", ")}.` : "",
    r.buyingKept ? `${count(r.buyingKept, "buying")} of them ${r.buyingKept === 1 ? "keeps its" : "keep their"} real cost or supplier invoice; only the estimate goes.` : "",
    r.sellingInvoiced ? `${count(r.sellingInvoiced, "selling")} already on an invoice ${r.sellingInvoiced === 1 ? "stays" : "stay"}: check that the customer is not billed twice.` : "",
    "Lines typed by hand stay.",
  ].filter(Boolean);
}
