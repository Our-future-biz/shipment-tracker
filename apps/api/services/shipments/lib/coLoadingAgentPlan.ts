import type { AgentCargoPlan } from "../interfaces/interfaces";
import { NOT_STACKABLE_WORDS } from "./boxUtilization";

// What a handling agent needs to plan a pick-up and the box (Council Outlay 18, B6; owner's answer, 31 Dec 2026: always, once the
// shipment is confirmed to it): shown while the cargo is still to be collected or loaded, and no longer once it has sailed. Pure.

interface PlanShipment {
  shipperContact: string;
  shipperContactId: string | null;
  pickupAddress: string;
  pickupPostcode: string | null;
  pickupCountry: string | null;
  customerReference: string;
  cargoReadinessDate: string | null;
  outOfGauge: string;
}
interface PlanLine {
  pieces: string;
  lengthCm: string;
  widthCm: string;
  heightCm: string;
  weightPerPcKg: string;
  stackable: string;
  packageType?: string;
}
interface Contact {
  id: string;
  name: string;
  email: string;
  phone: string;
}

const LINES_MAX = 30;
/** "2 × 120 × 80 × 100 cm, 250 kg each, Pallet, not stackable"; "" for a line that says nothing of its pieces' size or weight. */
function lineWords(l: PlanLine): string {
  const sizes = [l.lengthCm, l.widthCm, l.heightCm].map((v) => v.trim());
  const sized = sizes.every(Boolean) ? `${sizes.join(" × ")} cm` : "";
  const kg = l.weightPerPcKg.trim();
  const flat = NOT_STACKABLE_WORDS.includes(l.stackable) ? "not stackable" : "";
  if (!sized && !kg && !flat) return "";
  const pieces = l.pieces.trim();
  return [pieces && sized ? `${pieces} × ${sized}` : sized || (pieces && `${pieces} colli`), kg && `${kg} kg each`, l.packageType?.trim(), flat].filter(Boolean).join(", ");
}

/** The contact is the one linked in the Customer Database, with its phone and e-mail as they are now; one typed by hand is as typed. */
export function agentPlan(s: PlanShipment, lines: readonly PlanLine[], contacts: readonly Contact[]): AgentCargoPlan {
  const linked = contacts.find((c) => c.id === s.shipperContactId);
  const pieces = lines.map(lineWords).filter(Boolean);
  const area = [s.pickupPostcode, s.pickupCountry].map((v) => (v ?? "").trim()).filter((v) => v && !s.pickupAddress.includes(v));
  return {
    contact: linked ? [linked.name, linked.phone, linked.email].map((v) => v.trim()).filter(Boolean).join(", ") : s.shipperContact.trim(),
    pickup: [s.pickupAddress.trim(), ...area].filter(Boolean).join(", "),
    readyOn: s.cargoReadinessDate,
    orderReference: s.customerReference.trim(),
    pieces: pieces.length > LINES_MAX ? [...pieces.slice(0, LINES_MAX), `and ${pieces.length - LINES_MAX} more lines`] : pieces,
    notStackable: lines.some((l) => NOT_STACKABLE_WORDS.includes(l.stackable)),
    outOfGauge: s.outOfGauge.trim().toLowerCase() === "yes",
  };
}
