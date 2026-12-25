import type { MasterJobCostRecord } from "../schemas/masterJobCost.schema";
import { movedOn } from "./lineWas";

// Two people on one line of a master job's Costs Breakdown: a save says what the screen showed of what it changes, and
// is refused once somebody else changed that meanwhile. Pure, so it has its test.

/** What a save can say it showed of a line. */
export const WAS_FIELDS = [
  "category", "description", "vendor", "estQty", "estAmount", "estCurrency", "realQty", "realAmount", "realCurrency", "invoiceNumber",
  "splitMethod", "inSplit", "excludedShipmentIds",
] as const;

export type MasterJobLineAsRead = Partial<Pick<MasterJobCostRecord, (typeof WAS_FIELDS)[number]>>;

// The shipments taken out of a line compare as a set, whatever order they are listed in.
const comparable = ({ excludedShipmentIds, ...line }: MasterJobLineAsRead) => ({
  ...line,
  ...(excludedShipmentIds === undefined ? {} : { excluded: [...excludedShipmentIds].sort().join(" ") }),
});

/** Whether somebody changed a part of the line the screen says it showed, to something else than is being saved. */
export const lineMovedOn = (now: MasterJobLineAsRead, was: MasterJobLineAsRead, changes: MasterJobLineAsRead): boolean =>
  movedOn(comparable(now), comparable(was), comparable(changes)).length > 0;

/** The parts told in `was` as the line has them now: what the write is held to. */
export const asReadNow = (now: MasterJobLineAsRead, was: MasterJobLineAsRead): MasterJobLineAsRead =>
  Object.fromEntries(WAS_FIELDS.filter((k) => was[k] !== undefined).map((k) => [k, now[k]]));
