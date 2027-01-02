import { chargeLabel } from "../../../lib/chargeCodes";
import type { MasterJobCostRecord } from "../schemas/masterJobCost.schema";
import { amountText } from "./amountText";
import { movedOn } from "./lineWas";

// Two people on one line of a master job's Costs Breakdown: a save says what the screen showed of what it changes, and
// is refused once somebody else changed that meanwhile. Pure, so it has its test.

/** What a save can say it showed of a line. */
export const WAS_FIELDS = [
  "category", "description", "vendor", "supplierCustomerId", "estQty", "estAmount", "estCurrency", "realQty", "realAmount", "realCurrency", "invoiceNumber",
  "splitMethod", "inSplit", "excludedShipmentIds", "containerNumber", "chargeOn",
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

const costText = (amount: string | null | undefined, qty: string | null | undefined, currency: string | undefined): string =>
  amount == null ? "none" : `${amountText(Number(amount), currency ?? "")}${qty == null || Number(qty) === 1 ? "" : ` × ${Number(qty)}`}`;

const quoted = (text: string | undefined) => (text?.trim() ? `"${text.trim().length > 80 ? `${text.trim().slice(0, 80)}…` : text.trim()}"` : "none");

/** The vendor as it is now: with only its supplier changed the name is the same, so what became of the link is said. */
function vendorText(now: MasterJobLineAsRead, was: MasterJobLineAsRead, moved: ReadonlySet<string>): string {
  const name = `Vendor ${quoted(now.vendor)}`;
  if (moved.has("vendor") || !moved.has("supplierCustomerId")) return name;
  if (!now.supplierCustomerId) return `${name}, no longer linked to the Customer Database`;
  return was.supplierCustomerId ? `${name}, linked to another supplier of the Customer Database` : `${name}, linked to the Customer Database`;
}

/** What the line has now where the screen showed something else, in words: "Real Cost 1,000.00 EUR, Invoice number "FV-1"". */
export function changedNow(now: MasterJobLineAsRead, was: MasterJobLineAsRead): string {
  const moved = new Set<string>(movedOn(comparable(now), comparable(was)));
  const any = (...fields: string[]) => fields.some((f) => moved.has(f));
  return [
    any("category") && `Category ${now.category ? chargeLabel(now.category) : "none"}`,
    any("description") && `Description ${quoted(now.description)}`,
    any("vendor", "supplierCustomerId") && vendorText(now, was, moved),
    any("estQty", "estAmount", "estCurrency") && `Est. Amount ${costText(now.estAmount, now.estQty, now.estCurrency)}`,
    any("realQty", "realAmount", "realCurrency") && `Real Cost ${costText(now.realAmount, now.realQty, now.realCurrency)}`,
    any("invoiceNumber") && `Invoice number ${quoted(now.invoiceNumber)}`,
    any("splitMethod") && `Split ${now.splitMethod === "wm" ? "by W/M or chargeable weight" : "Per shipment"}`,
    any("inSplit") && (now.inSplit ? "In split ticked" : "In split not ticked"),
    any("containerNumber") && `Container ${now.containerNumber || "none"}`,
    any("chargeOn") && (now.chargeOn ? "Charge on to customers ticked" : "Charge on to customers not ticked"),
    any("excluded") && "other shipments ticked in its split",
  ]
    .filter((part) => typeof part === "string")
    .join(", ");
}
