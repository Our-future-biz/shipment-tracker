import type { MasterJobContainerDifference, MasterJobContainerLine } from "@/hooks/useMasterJobs";
import { normalizeContainerNumber } from "@/lib/container";

// The containers of a master job while somebody edits them. The list is saved as a whole, so what is typed
// has to outlive the list being read again: after the own save, on reconnect, or when a colleague saved first.

/** A row on screen. `was`: the server's container it was drawn from, null for a row added here. */
export interface DraftContainer extends MasterJobContainerLine {
  key: string;
  was: MasterJobContainerLine | null;
}

let counter = 0;
const newKey = () => `container-${++counter}`;

export const blankContainer = (): DraftContainer => ({ key: newKey(), was: null, containerNumber: "", sealNumber: "", type: "", shipmentIds: [] });

export const draftOf = (containers: readonly MasterJobContainerLine[]): DraftContainer[] =>
  containers.map((c) => ({ ...c, key: newKey(), was: c }));

const TEXTS = [
  { field: "containerNumber", label: "Container Number" },
  { field: "sealNumber", label: "Seal Number" },
  { field: "type", label: "Container Type" },
] as const;

const EMPTY: MasterJobContainerLine = { containerNumber: "", sealNumber: "", type: "", shipmentIds: [] };
const numberOf = (c: MasterJobContainerLine) => normalizeContainerNumber(c.containerNumber);
const sameShipments = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));
const sameLine = (a: MasterJobContainerLine, b: MasterJobContainerLine) =>
  TEXTS.every(({ field }) => a[field].trim() === b[field].trim()) && sameShipments(a.shipmentIds, b.shipmentIds);

/** A row added here that nobody typed into: it is left out of the save and is no change. */
export const isUntouched = (r: DraftContainer): boolean => !r.was && sameLine(r, EMPTY);

/** Whether the rows hold something the containers they were drawn from (`base`) do not. */
export function draftChanged(rows: readonly DraftContainer[], base: readonly MasterJobContainerLine[]): boolean {
  const filled = rows.filter((r) => !isUntouched(r));
  return filled.length !== base.length || filled.some((r) => !r.was || !sameLine(r, r.was));
}

/** What a save sends: the rows, the containers the page started from, and the numbers corrected on a container. */
export interface ContainersSave {
  containers: MasterJobContainerLine[];
  expectedContainers: MasterJobContainerLine[];
  renamed?: { from: string; to: string }[];
}

export function containersSave(rows: readonly DraftContainer[], base: readonly MasterJobContainerLine[]): ContainersSave {
  const filled = rows.filter((r) => !isUntouched(r));
  const renamed = filled.flatMap((r) => (r.was && numberOf(r.was) !== numberOf(r) ? [{ from: numberOf(r.was), to: numberOf(r) }] : []));
  return {
    containers: filled.map(({ key: _key, was: _was, ...line }) => ({ ...line, containerNumber: line.containerNumber.trim(), sealNumber: line.sealNumber.trim() })),
    expectedContainers: [...base],
    ...(renamed.length > 0 ? { renamed } : {}),
  };
}

/**
 * What a save did, in words: a container with no shipment picked is saved on the master job only (SHP-3209), and so is
 * one deleted on its shipment (`differences`, as they are after the save): only a change of that container puts it back.
 */
export function containersSavedText(saved: readonly MasterJobContainerLine[], differences: readonly MasterJobContainerDifference[] = []): string {
  const deleted = differences.filter((d) => d.removed);
  const isDeleted = (c: MasterJobContainerLine, shipmentId: string) => deleted.some((d) => d.shipmentId === shipmentId && numberOf(c) === normalizeContainerNumber(d.containerNumber));
  const unpicked = saved.filter((c) => c.shipmentIds.length === 0).map(numberOf);
  const copied = saved.some((c) => c.shipmentIds.some((id) => !isDeleted(c, id)));
  const text = copied ? "Containers saved and copied to the shipments" : "Containers saved";
  const notCopied = [
    ...(unpicked.length > 0 ? [`no shipment is picked for ${unpicked.join(", ")}`] : []),
    ...deleted.map((d) => `${normalizeContainerNumber(d.containerNumber)} was deleted on ${d.jobNumber}`),
  ];
  return notCopied.length === 0 ? text : `${text}. Not copied: ${notCopied.join("; ")}`;
}

/**
 * The rows once `sent` was saved: each stands on what was sent of it, so what was typed while the save was on
 * its way stays a change. `base` is what the server has now, as far as the page knows until it is read again.
 */
export function afterSave(rows: readonly DraftContainer[], sent: readonly DraftContainer[], saved: ContainersSave): { rows: DraftContainer[]; base: MasterJobContainerLine[] } {
  const lineOf = new Map(sent.filter((r) => !isUntouched(r)).map((r, i) => [r.key, saved.containers[i]!]));
  return { rows: rows.map((r) => ({ ...r, was: lineOf.get(r.key) ?? r.was })), base: saved.containers };
}

/**
 * The rows drawn again on the containers the server has now (`server`), keeping what was changed here since
 * `base`. Where somebody else changed the same value meanwhile, theirs is shown and what was typed is named in
 * `lost`: the person decides and saves again.
 */
export function rebaseDraft(
  rows: readonly DraftContainer[],
  base: readonly MasterJobContainerLine[],
  server: readonly MasterJobContainerLine[],
): { rows: DraftContainer[]; lost: string[] } {
  const lost: string[] = [];
  const left = new Set(server);
  const take = (match: (s: MasterJobContainerLine) => boolean) => {
    const found = [...left].find(match);
    if (found) left.delete(found);
    return found;
  };
  // Every row finds its container before any is redrawn: by its id, else (a save gives new ids, a Full Load has none) by its number.
  const byId = rows.map((r) => (r.was?.id ? take((s) => s.id === r.was!.id) : undefined));
  const byNumber = rows.map((r, i) => byId[i] ?? (r.was ? take((s) => numberOf(s) === numberOf(r.was!)) : undefined));
  const found = rows.map((r, i) => byNumber[i] ?? (numberOf(r) ? take((s) => numberOf(s) === numberOf(r)) : undefined));

  const next: DraftContainer[] = [];
  rows.forEach((r, i) => {
    const s = found[i];
    if (s) {
      next.push(mergeRow(r, s, lost));
    } else if (!r.was) {
      next.push(r);
    } else if (!sameLine(r, r.was)) {
      lost.push(`${numberOf(r.was)} is no longer on the master job`);
    }
  });
  for (const s of left) {
    const was = base.find((b) => (!!b.id && b.id === s.id) || numberOf(b) === numberOf(s));
    // Deleted here and not saved yet: it stays deleted, unless somebody changed it meanwhile.
    if (was && sameLine(was, s)) continue;
    if (was) lost.push(`${numberOf(s)} was changed, so it is back in the list`);
    next.push({ ...s, key: newKey(), was: s });
  }
  return { rows: next, lost };
}

function mergeRow(r: DraftContainer, s: MasterJobContainerLine, lost: string[]): DraftContainer {
  const was = r.was ?? EMPTY;
  const merged: DraftContainer = { ...s, key: r.key, was: s };
  for (const { field, label } of TEXTS) {
    const mine = r[field].trim();
    if (mine === was[field].trim() || mine === s[field].trim()) continue;
    if (s[field].trim() === was[field].trim()) merged[field] = r[field];
    else lost.push(`${numberOf(s)}: ${label} is now ${s[field].trim() ? `"${s[field].trim()}"` : "empty"}, you had ${mine ? `"${mine}"` : "it empty"}`);
  }
  // Shipments ticked and unticked here are ticked and unticked on whatever the others assigned.
  const added = r.shipmentIds.filter((id) => !was.shipmentIds.includes(id) && !s.shipmentIds.includes(id));
  const removed = was.shipmentIds.filter((id) => !r.shipmentIds.includes(id));
  if (added.length > 0 || removed.length > 0) merged.shipmentIds = [...s.shipmentIds.filter((id) => !removed.includes(id)), ...added];
  return merged;
}
