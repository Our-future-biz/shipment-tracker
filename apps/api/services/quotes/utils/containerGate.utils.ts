import { containerType } from "../../../lib/containerTares";
import { isPlainObject } from "./quoteDocument.utils";

// What the Cargo details of a Sea FCL quote need of its containers before the quote goes out: no box
// loaded over what its type takes at all ("Too heavy for this box"), the set-point of a reefer, and no
// charge left priced for containers since taken off the quote
// (web sales/_lib/containerGate.ts is the twin; the two are held together by its parity test).

/** The most kg of cargo a box of each type takes at all (web sales/_lib/containerWeight.ts, `max`). */
const MAX_CARGO_KG: Readonly<Record<string, number>> = {
  "20' DC": 28250,
  "40' DC": 28500,
  "40' HC": 28400,
  "45' HQ": 28800,
  "20' RF": 29140,
  "40' HRF": 29000,
  "20' OT": 30050,
  "20' HOT": 27970,
  "20' FR": 42100,
  "40' OT": 28550,
  "40' HOT": 28650,
  "40' FR": 47400,
  "40' HFR": 49100,
};

const isReefer = (type: string) => /\b(RF|HRF|HR)$/.test(type);
const kg = (n: number) => `${n.toLocaleString("en-US")} kg`;

/** Why the quote can't go out for its containers; null when it may, or when it is no Sea FCL quote. */
export function containerGateMessage(data: unknown): string | null {
  if (!isPlainObject(data) || data.serviceType !== "Sea FCL") return null;
  const lines = (Array.isArray(data.containers) ? data.containers : []).filter(isPlainObject);
  for (const line of lines) {
    const type = containerType(typeof line.type === "string" ? line.type : "");
    const max = Object.hasOwn(MAX_CARGO_KG, type) ? MAX_CARGO_KG[type]! : null;
    const weight = Number(line.weight) || 0;
    if (max !== null && weight > max) {
      return `${kg(weight)} is too heavy for a ${type}, which takes at most ${kg(max)} — split the cargo or choose another container type in Cargo details before the quote goes out`;
    }
  }
  return (lines.some((line) => isReefer(typeOf(line.type))) ? reeferMissing(data) : null) ?? chargeWithoutBox(data, lines);
}

const typeOf = (type: unknown) => containerType(typeof type === "string" ? type : "");

function reeferMissing(data: Record<string, unknown>): string | null {
  const reefer = isPlainObject(data.reefer) ? data.reefer : {};
  if (typeof reefer.setPoint !== "number") return "Enter the reefer set-point temperature in Cargo details before the quote goes out";
  if (reefer.toleranceRequired && typeof reefer.tolerance !== "number") return "Enter the set-point tolerance in Cargo details before the quote goes out";
  return null;
}

// A buying line priced for some container lines only (the web's CostLine.containerLines), none of which is there.
function chargeWithoutBox(data: Record<string, unknown>, boxes: Record<string, unknown>[]): string | null {
  const left = (Array.isArray(data.buyingLines) ? data.buyingLines : []).filter(isPlainObject).find((line) => {
    const only = line.containerLines;
    if (line.basis !== "container" || !Array.isArray(only) || !Number(line.unitPrice)) return false;
    return !boxes.some((box) => !!box.id && only.includes(box.id) && typeOf(box.type) === typeOf(line.containerType) && Number(box.qty) > 0);
  });
  if (!left) return null;
  return `${(typeof left.type === "string" && left.type) || "A charge"} is priced for ${typeOf(left.containerType)} containers the quote no longer has — remove the line or pick its tariff again in Pricing before the quote goes out`;
}
