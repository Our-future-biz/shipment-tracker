import { sql } from "drizzle-orm";
import { gateMovementTable, type GateReleaseLine } from "../schemas/gateMovement.schema";
import { CANCELLED_SHIPMENT } from "./importRules";

// A job cancelled in Shipments while its cargo stands in the warehouse (mock test CU30-2920 / 2923): the import
// refused a cancelled job, but cargo already in could be released with nothing shown. The follow now puts a line
// of its own on the record's release gates, Blocked, so the page, the lists and the release all say it. It is
// not ticked by hand: it goes when the job is taken up again in Shipments, and a manager lets the cargo go (back
// to the customer, to another job) with the supervisor override and its reason, as for any other line.
// No imports from the services (no import cycle).

/** Release-gate line set by the follow, never by hand. The web shows the same text (gate-log/_lib/steps.ts). */
export const CANCELLED_GATE = "Job not cancelled";

export const CANCELLED_LINE: GateReleaseLine = {
  g: CANCELLED_GATE,
  s: "Blocked",
  note: "The job is cancelled in Shipments — a manager releases the cargo with a supervisor override and a reason",
};

export const JOB_CANCELLED = "The job is cancelled in Shipments — a manager can still release the cargo with a supervisor override and a reason";

export const CANCELLED_FROM_SHIPMENT = `The ${CANCELLED_GATE} line follows the shipment — a manager releases the cargo with a supervisor override and a reason`;

export const jobIsCancelled = (status: string | null | undefined): boolean => (status ?? "").trim() === CANCELLED_SHIPMENT;

/** The record's job is cancelled, as the follow last read it. */
export const cancelledHold = (gates: readonly { g: string; s: string }[]): boolean => gates.some((x) => x.g === CANCELLED_GATE && x.s !== "OK");

const t = gateMovementTable;
export const hasCancelledLineSql = sql`${t.releaseGates} @> ${JSON.stringify([{ g: CANCELLED_GATE }])}::jsonb`;

/** Release gates without the cancelled job's line. */
export const dropCancelledLineSql = sql`COALESCE((SELECT jsonb_agg(e.x ORDER BY e.ord)
  FROM jsonb_array_elements(${t.releaseGates}) WITH ORDINALITY AS e(x, ord)
  WHERE e.x->>'g' IS DISTINCT FROM ${CANCELLED_GATE}), '[]'::jsonb)`;
