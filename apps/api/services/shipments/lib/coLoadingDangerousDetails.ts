// When the chat hears a second time of dangerous goods declared after linking (owner's decision, 29 Dec 2026, CO31-3177):
// the first message may have gone out with a line half filled - its UN number saved, its class not yet - so the save that
// completes the line for the first time tells once more, with the full details. Pure.

import type { CargoDimensionLine } from "../interfaces/interfaces";
import { adrOf } from "./boxUtilization";

/** A save of the shipment's cargo lines: the lines before it and after it. */
export interface CargoLinesSave {
  before: readonly CargoDimensionLine[];
  after: readonly CargoDimensionLine[];
}

const said = (v: string | null | undefined) => !!v?.trim();
const complete = (l: CargoDimensionLine) => said(l.adrUn) && said(l.adrClass);
const incomplete = (l: CargoDimensionLine) => !complete(l) && (said(l.adrUn) || said(l.adrClass) || !!l.adrPackingGroup || l.adrLimitedQuantity === true);
const markOf = (l: CargoDimensionLine) => adrOf([l])[0] ?? "";
const cargoOf = (l: CargoDimensionLine) => JSON.stringify([l.pieces, l.lengthCm, l.widthCm, l.heightCm, l.weightPerPcKg, l.volumePerPcM3 ?? "", l.packageType]);

/**
 * Where line `i` of `after` stood in `before`, or -1 when it is a new one. The lines are saved as a whole list and keep no
 * id: in a list of the same length it is the line at the same place, in one that grew or shrank the one with the same cargo.
 */
function placeBefore({ before, after }: CargoLinesSave, i: number): number {
  if (before.length === after.length) return i;
  const cargo = cargoOf(after[i]!);
  const nth = after.slice(0, i).filter((l) => cargoOf(l) === cargo).length;
  return before.flatMap((l, at) => (cargoOf(l) === cargo ? [at] : []))[nth] ?? -1;
}

/**
 * The dangerous goods ("UN 1263 · class 3") of the lines this save completed for the first time: UN number and class both
 * filled now, and not in any save of `earlier` (the newest first). A line that was half filled before, or any line when the
 * cargo named no dangerous goods at all (a shipment only ticked as dangerous). Goods another line already named in full are not news.
 */
export function goodsCompleted(save: CargoLinesSave, earlier: readonly CargoLinesSave[] = []): string[] {
  const named = new Set(save.before.filter(complete).map(markOf));
  const namedNothing = adrOf(save.before).length === 0;
  const found = save.after.flatMap((line, i) => {
    if (!complete(line) || named.has(markOf(line))) return [];
    let at = placeBefore(save, i);
    const was = save.before[at];
    if (was && complete(was)) return [];
    if (!namedNothing && !(was && incomplete(was))) return [];
    for (const older of earlier) {
      if (at < 0 || at >= older.after.length) break;
      at = placeBefore(older, at);
      const then = older.before[at];
      if (then && complete(then)) return [];
    }
    return [markOf(line)];
  });
  return [...new Set(found)];
}

const linesIn = (value: string | null): CargoDimensionLine[] => {
  try {
    const lines: unknown = JSON.parse(value ?? "[]");
    return Array.isArray(lines) ? (lines as CargoDimensionLine[]) : [];
  } catch {
    return [];
  }
};

/**
 * The saves of the cargo lines made before `save` and since `since`, the newest first, out of the shipment's history of them
 * (lib/detailRowsAudit; the newest first). `save` itself has its line there too: only what is older than it counts.
 */
export function earlierSaves(history: readonly { oldValue: string | null; newValue: string | null; changedAt: Date }[], save: CargoLinesSave, since: Date): CargoLinesSave[] {
  const [before, after] = [JSON.stringify(save.before), JSON.stringify(save.after)];
  const own = history.findIndex((h) => h.oldValue === before && h.newValue === after);
  return history
    .slice(own + 1)
    .filter((h) => h.changedAt >= since)
    .map((h) => ({ before: linesIn(h.oldValue), after: linesIn(h.newValue) }));
}

/** Whether a chat line is one of the two about dangerous goods declared after linking (lib/coLoadingBoxOverNotice). */
export const isDangerousNotice = (message: string): boolean => message.includes("dangerous goods") && message.includes("Co-Loading sailing");

/**
 * Whether the second message has nothing to add to those already in the chat (the oldest first): the first one named its goods
 * in full, or one of them names these. None there yet means the first is still being written: it stays away then (createUnless).
 */
export function detailsTold(messages: readonly string[], goods: readonly string[]): boolean {
  const notices = messages.filter(isDangerousNotice).map((m) => m.split("\n")[0]!);
  const first = notices[0];
  if (first === undefined) return false;
  const firstNamed = /dangerous goods \((.*)\)\. It /.exec(first)?.[1]?.split(", ") ?? [];
  if (firstNamed.length > 0 && firstNamed.every((g) => g.startsWith("UN ") && g.includes(" · class "))) return true;
  return goods.every((g) => notices.some((n) => n.includes(`${g})`) || n.includes(`${g}, `)));
}
