import type { MasterJobContainerLine } from "../interfaces/interfaces";
import { normalizeContainerNumber } from "./cargoProjection";

// What a master job's history keeps of a change (Council Outlay 17, S4). Pure.

/** The lines that are not a field of the master job, under a key of their own. */
export const MASTER_JOB_EVENTS = {
  created: "created",
  deleted: "deleted",
  shipmentOn: "shipmentOn",
  shipmentOff: "shipmentOff",
  shipmentDeleted: "shipmentDeleted",
  container: "container",
  containerPlan: "containerPlan",
  note: "note",
  cost: "cost",
  split: "split",
  freeTime: "freeTime",
  schedule: "schedule",
  filing: "filing",
  handOver: "handOver",
  discharged: "discharged",
  terminalOut: "terminal_out",
  hubArrived: "hub_arrived",
  emptyReturned: "empty_returned",
} as const;

/** Lines about money, which only managers read (D11). */
export const MASTER_JOB_COST_EVENTS: readonly string[] = [MASTER_JOB_EVENTS.cost, MASTER_JOB_EVENTS.split];

export interface MasterJobChange {
  field: string;
  subject?: string;
  oldValue: string | null;
  newValue: string | null;
}

/** Columns that are no change of a person's: bookkeeping, the note (a line of its own) and the ids beside the parties' names. */
const NOT_TOLD: ReadonlySet<string> = new Set([
  "id",
  "companyId",
  "createdAt",
  "updatedAt",
  "deletedAt",
  "createdBy",
  "absenceCover",
  "shipperId",
  "consigneeId",
  "note",
  "noteByName",
  "noteAt",
]);

const textOf = (value: unknown): string => (value === null || value === undefined ? "" : String(value));

/** A line for each field whose value differs. */
export function fieldChanges(before: Record<string, unknown>, after: Record<string, unknown>): MasterJobChange[] {
  return Object.keys(after).flatMap((field) => {
    const [was, now] = [textOf(before[field]), textOf(after[field])];
    return NOT_TOLD.has(field) || was === now ? [] : [{ field, oldValue: was || null, newValue: now || null }];
  });
}

type Box = Pick<MasterJobContainerLine, "containerNumber" | "sealNumber" | "type" | "shipmentIds">;

/**
 * A line for each container added, taken off or changed: its type, seal and shipments. `renamed`: a corrected number to
 * the one it was; such a container is one line, with both numbers.
 */
export function containerChanges(before: readonly Box[], after: readonly Box[], renamed: ReadonlyMap<string, string>, jobNumbers: ReadonlyMap<string, string>): MasterJobChange[] {
  const numberOf = (box: Box) => normalizeContainerNumber(box.containerNumber);
  const words = (box: Box) =>
    [box.type.trim(), box.sealNumber.trim() && `seal ${box.sealNumber.trim()}`, box.shipmentIds.map((id) => jobNumbers.get(id) ?? "a shipment").sort().join(", ") || "no shipment"].filter(Boolean).join(" · ");
  const left = new Map(before.map((box) => [numberOf(box), box]));
  const changes = after.flatMap((box): MasterJobChange[] => {
    const subject = numberOf(box);
    const from = renamed.get(subject) ?? subject;
    const was = left.get(from);
    left.delete(from);
    const now = words(box);
    if (!was) return [{ field: MASTER_JOB_EVENTS.container, subject, oldValue: null, newValue: now }];
    if (from !== subject) return [{ field: MASTER_JOB_EVENTS.container, subject, oldValue: `${from} · ${words(was)}`, newValue: `${subject} · ${now}` }];
    return words(was) === now ? [] : [{ field: MASTER_JOB_EVENTS.container, subject, oldValue: words(was), newValue: now }];
  });
  return [...changes, ...[...left].map(([subject, box]) => ({ field: MASTER_JOB_EVENTS.container, subject, oldValue: words(box), newValue: null }))];
}
