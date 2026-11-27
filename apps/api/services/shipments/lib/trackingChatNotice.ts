// A reported exception as a line in the shipment's chat, tagging its Person in Charge and Holiday
// Cover, so the reason is where the conversation is. Built here from the shipment as stored, so who
// is tagged is never what a browser said. Pure, so it is unit-tested.

import { userByEmail, type CompanyUser } from "../../../lib/personPick";

// A person is kept by e-mail; an old value may carry a name after it ("a@b.cz — Name").
const personOf = (value: string) => value.split(" — ")[0]!.trim();

const czDay = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`;

export function exceptionNotice(
  shipment: { personInCharge: string; holidayCover: string },
  users: readonly CompanyUser[],
  exception: { label: string; day: string; note: string },
  authorId: string,
): { message: string; tagged: CompanyUser[] } {
  const tagged: CompanyUser[] = [];
  for (const field of [shipment.personInCharge, shipment.holidayCover]) {
    const user = userByEmail(personOf(field), [...users]);
    if (user && user.id !== authorId && !tagged.includes(user)) tagged.push(user);
  }
  const lines = [`${exception.label} since ${czDay(exception.day)}: ${exception.note}`];
  if (tagged.length) lines.push(tagged.map((u) => `@${u.displayName || u.email}`).join(" "));
  return { message: lines.join("\n"), tagged };
}

/** The shipment's history field of a warehouse exception told to its people; its value carries the gate's key. */
export const WAREHOUSE_EXCEPTION_TOLD = "warehouseExceptionTold";

export interface WarehouseExceptionFacts {
  /** Damaged | Short | Over */
  type: string;
  pieces: number;
  note: string;
  /** The container it was found in, "" when none. */
  container: string;
  /** The warehouse reference of the position (WCZ…). */
  ref: string;
  /** The cargo is on hold at the warehouse until the exception is resolved. */
  held: boolean;
}

/**
 * A damage / short / over exception the warehouse recorded, as a line in the shipment's chat
 * (Owl Council 2, W3 / S4: it was written to the gate record only - nobody at the desk was told,
 * and claim periods to carriers are short). Tags the Person in Charge, the Holiday Cover and the
 * Sales Person, never the one who recorded it. Pure.
 */
export function warehouseExceptionNotice(
  shipment: { personInCharge: string; holidayCover: string; salesPerson?: string | null },
  users: readonly CompanyUser[],
  e: WarehouseExceptionFacts,
  authorId: string,
): { message: string; tagged: CompanyUser[] } {
  const tagged: CompanyUser[] = [];
  for (const field of [shipment.personInCharge, shipment.holidayCover, shipment.salesPerson ?? ""]) {
    const user = userByEmail(personOf(field), [...users]);
    if (user && user.id !== authorId && !tagged.includes(user)) tagged.push(user);
  }
  const what = `${e.type} ${e.pieces} colli`;
  const where = [e.ref ? `on ${e.ref}` : "", e.container ? `container ${e.container}` : ""].filter(Boolean).join(", ");
  const lines = [`Warehouse exception: ${what}${where ? ` ${where}` : ""}${e.note.trim() ? ` — ${e.note.trim()}` : ""}`];
  lines.push(
    e.held
      ? "The cargo is on hold at the warehouse until the exception is resolved. Tell the customer, and mind the claim period to the carrier."
      : "Recorded after the cargo left the warehouse. Tell the customer, and mind the claim period to the carrier.",
  );
  if (tagged.length) lines.push(tagged.map((u) => `@${u.displayName || u.email}`).join(" "));
  return { message: lines.join("\n"), tagged };
}

/** The shipment's history field of a Trucking exception told to its people; its value carries the exception's id. */
export const TRUCKING_EXCEPTION_TOLD = "truckingExceptionTold";

export interface TruckingExceptionFacts {
  /** The exception's kind: DAMAGE, SHORTAGE, FAILED_DELIVERY, ... */
  kind: string;
  /** What it is in words ("Damage", "Waiting time 45 min") */
  label: string;
  /** The consignment it was recorded on (TCZ…) */
  consignmentRef: string;
  pieces: number | null;
  note: string;
  /** A damage or shortage: the cargo claim it opened on the job, or the job's open one it was added to; null for none. */
  claim: "opened" | "joined" | null;
}

/**
 * An exception recorded in Trucking (Owl Council 3, S5: a damage, a shortage or a failed delivery stayed in
 * Trucking - the job's people never learned of it), as a line in the shipment's chat: what happened on which
 * consignment, what it means for the job, tagging the Person in Charge, the Holiday Cover and the Sales
 * Person, never the one who recorded it. Pure.
 */
export function truckingExceptionNotice(
  shipment: { personInCharge: string; holidayCover: string; salesPerson?: string | null },
  users: readonly CompanyUser[],
  e: TruckingExceptionFacts,
  authorId: string,
): { message: string; tagged: CompanyUser[] } {
  const tagged: CompanyUser[] = [];
  for (const field of [shipment.personInCharge, shipment.holidayCover, shipment.salesPerson ?? ""]) {
    const user = userByEmail(personOf(field), [...users]);
    if (user && user.id !== authorId && !tagged.includes(user)) tagged.push(user);
  }
  const pieces = e.pieces ? `, ${e.pieces} colli` : "";
  const lines = [`Trucking exception on ${e.consignmentRef}: ${e.label}${pieces}${e.note.trim() ? ` — ${e.note.trim()}` : ""}`];
  if (e.claim === "opened") lines.push("A cargo claim is opened on the job (Claims tab). Tell the customer, and notify the carrier within the claim period.");
  else if (e.claim === "joined") lines.push("Added to the job's open cargo claim (Claims tab). Tell the customer, and notify the carrier within the claim period.");
  else lines.push("Tell the customer if it changes the delivery. Trucking decides who pays for it.");
  if (tagged.length) lines.push(tagged.map((u) => `@${u.displayName || u.email}`).join(" "));
  return { message: lines.join("\n"), tagged };
}
