// Proof of who took the cargo (Owl Council 2, C12). The clerk compared the truck with the pick-up rows
// by eye, the log named the clerk and not the driver, and one manager alone could override the B/L,
// the PIN and the holds. Now:
//   - The WH release asks the driver's name, the plate, the last characters of the driver's ID
//     document and the driver's signature, drawn on the screen. They are kept on the record.
//   - The plate is compared with the trucks announced for the pick-up (the shipment's pick-up rows,
//     a Trucking trip's OUT leg, the plate taken from the shipment - Test Council S5-Q2 (b): no
//     longer a plate typed on the record at the gate). Another truck is let take the cargo only with
//     the reason, kept with the release.
//   - An override while the B/L line or the pick-up PIN line is open needs a second person: one asks,
//     another confirms. An override of the other lines stays one manager's, as before.
// Pure.

import type { GateHandover, GateOverrideRequest } from "../schemas/gateMovement.schema";
import { BL_GATE } from "./releaseLines";
import { PICKUP_PIN_GATE } from "./pickupPin";

export const DRIVER_NAME_MAX = 100;
export const ID_LAST_MIN = 3;
export const ID_LAST_MAX = 6;
export const PLATE_REASON_MIN = 5;
export const PLATE_REASON_MAX = 300;
export const SIGNATURE_PREFIX = "data:image/png;base64,";
/** A signature drawn on a phone is a few kilobytes; this keeps a pasted picture out. */
export const SIGNATURE_MAX_CHARS = 400_000;
/** A signature with less than this is an empty pad. */
export const SIGNATURE_MIN_CHARS = 200;

/** A plate as it is compared: letters and digits only, upper case ("1ab 23-45" → "1AB2345"). */
export const normalizePlate = (plate: string | null | undefined): string => (plate ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** How a plate compares with the trucks announced for the pick-up. */
export function plateCheck(plate: string, announced: readonly string[]): GateHandover["plateCheck"] {
  const known = [...new Set(announced.map(normalizePlate).filter(Boolean))];
  if (known.length === 0) return "not_announced";
  return known.includes(normalizePlate(plate)) ? "matches" : "differs";
}

/** The History line of a plate a gate record took from its shipment (shipmentChanges); its `detail` is the plate. */
export const PLATE_FROM_SHIPMENT_EVENT = "plateFromShipment";

/**
 * The trucks announced for a record's pick-up (Test Council S5-Q2, answer (b)): only what was said
 * before the truck stood at the gate - the shipment's pick-up rows, an OUT leg a Trucking trip
 * filled, and the record's plate while it is the one taken from the shipment. A plate the clerk types
 * on the record when the truck checks in is not an announcement: counted, the check compared the
 * truck with itself.
 */
export function announcedPlates(
  m: { plate?: string | null; transportLegs?: readonly { leg: string; plate: string; source?: unknown }[] | null; events?: readonly { kind: string; detail?: string }[] | null },
  pickupRows: readonly { licensePlate: string }[] = [],
): string[] {
  const pushed = [...(m.events ?? [])].reverse().find((e) => e.kind === PLATE_FROM_SHIPMENT_EVENT)?.detail ?? "";
  const own = normalizePlate(pushed) !== "" && normalizePlate(pushed) === normalizePlate(m.plate) ? [m.plate ?? ""] : [];
  const trip = (m.transportLegs ?? []).filter((l) => l.leg === "OUT" && !!l.source).map((l) => l.plate);
  return [...own, ...trip, ...pickupRows.map((r) => r.licensePlate)].filter((p) => normalizePlate(p) !== "");
}

/**
 * The plates noted on the record by hand - its own plate and its OUT leg's - where nothing was
 * announced (Review 5, M4). The haulier phones on Monday and the office types 1AB2345 on the record;
 * on Tuesday 5EF0000 comes. Such a plate is no announcement (it may as well have been typed when the
 * truck checked in), but another truck than the one noted is asked the reason all the same. [] when a
 * truck was announced (the announcement decides), and when the record carries no plate at all.
 */
export function notedPlates(m: { plate?: string | null; transportLegs?: readonly { leg: string; plate: string; source?: unknown }[] | null }, announced: readonly string[]): string[] {
  if (announced.some((p) => normalizePlate(p) !== "")) return [];
  const typed = [m.plate ?? "", ...(m.transportLegs ?? []).filter((l) => l.leg === "OUT" && !l.source).map((l) => l.plate)];
  return [...new Set(typed.filter((p) => normalizePlate(p) !== ""))];
}

/**
 * How the truck compares for the release: with the trucks announced, where any was; else with the
 * plate noted on the record - another truck than that one "differs" (the reason is asked), the same
 * one stays "not announced"; with neither, "not announced".
 */
export function truckCheck(plate: string, announced: readonly string[], noted: readonly string[] = []): GateHandover["plateCheck"] {
  const check = plateCheck(plate, announced);
  if (check !== "not_announced") return check;
  return plateCheck(plate, noted) === "differs" ? "differs" : "not_announced";
}

export interface HandoverInput {
  driver?: string | null;
  plate?: string | null;
  idLast?: string | null;
  signature?: string | null;
  plateReason?: string | null;
}

/** Why the cargo cannot be handed over on these words, or null. `noted`: notedPlates. */
export function handoverRefusal(input: HandoverInput | null | undefined, announced: readonly string[], noted: readonly string[] = []): string | null {
  if (!input) return "Say who takes the cargo: the driver's name, the plate, the last digits of the ID and the driver's signature.";
  const driver = (input.driver ?? "").trim();
  if (driver.length < 2) return "Give the driver's name.";
  if (driver.length > DRIVER_NAME_MAX) return `Keep the driver's name to ${DRIVER_NAME_MAX} characters.`;
  const plate = normalizePlate(input.plate);
  if (plate.length < 2 || plate.length > 15) return "Give the truck's plate.";
  const idLast = (input.idLast ?? "").trim().toUpperCase();
  if (!new RegExp(`^[A-Z0-9]{${ID_LAST_MIN},${ID_LAST_MAX}}$`).test(idLast)) return `Give the last ${ID_LAST_MIN} to ${ID_LAST_MAX} letters or digits of the driver's ID document.`;
  const signature = input.signature ?? "";
  if (!signature.startsWith(SIGNATURE_PREFIX) || signature.length < SIGNATURE_MIN_CHARS) return "Let the driver sign on the screen.";
  if (signature.length > SIGNATURE_MAX_CHARS) return "The signature is too large: clear it and let the driver sign again.";
  const reason = (input.plateReason ?? "").trim();
  if (reason.length > PLATE_REASON_MAX) return `Keep the reason to ${PLATE_REASON_MAX} characters.`;
  if (truckCheck(plate, announced, noted) === "differs" && reason.length < PLATE_REASON_MIN) {
    const names = (list: readonly string[]) => [...new Set(list.map(normalizePlate).filter(Boolean))].join(", ");
    return plateCheck(plate, announced) === "differs"
      ? `${plate} is not a truck announced for this pick-up (${names(announced)}). Check with the haulier, then say why another truck takes the cargo.`
      : `${plate} is not the truck noted on this record (${names(noted)}). Check with the haulier, then say why another truck takes the cargo.`;
  }
  return null;
}

/** The hand-over as it is kept on the record; the input checked by handoverRefusal first. */
export function handoverOf(input: HandoverInput, announced: readonly string[], by: string, at: Date, noted: readonly string[] = []): GateHandover {
  const plate = (input.plate ?? "").trim().toUpperCase();
  const check = truckCheck(plate, announced, noted);
  // Another truck than the one noted on the record, with nothing announced: said so, not "the announced truck".
  const againstNoted = check === "differs" && plateCheck(plate, announced) === "not_announced";
  return {
    driver: (input.driver ?? "").trim(),
    plate,
    idLast: (input.idLast ?? "").trim().toUpperCase(),
    signature: input.signature ?? "",
    plateCheck: check,
    plateReason: check === "differs" ? (input.plateReason ?? "").trim() : "",
    ...(againstNoted ? { plateNoted: true } : {}),
    at: at.toISOString(),
    by,
  };
}

/** The hand-over in words, for the record's history: "taken by Jan Novák · 1AB2345 · ID …1234". */
export function handoverWords(h: Pick<GateHandover, "driver" | "plate" | "idLast" | "plateCheck" | "plateReason" | "plateNoted">): string {
  const truck = h.plateCheck === "differs" ? `${h.plate} (not the ${h.plateNoted ? "truck noted on the record" : "announced truck"}: ${h.plateReason})` : h.plate;
  return `taken by ${h.driver} · ${truck} · ID …${h.idLast}`;
}

// ---- the two-person override ----

/** The lines whose override needs a second person: what proves the cargo is the driver's to take. */
export const TWO_PERSON_LINES: readonly string[] = [BL_GATE, "Delivery order + PIN from carrier", PICKUP_PIN_GATE];

/** The History kind of a supervisor override taken back by itself (a new exception opens one too: gateException.service). */
export const OVERRIDE_CLEARED_EVENT = "overrideCleared";

/**
 * The History line of an override taken back because a two-person line went back to Pending (review of Test Council
 * system-26): one manager's override, given while the B/L and the PIN were clear, then let the cargo out past a
 * B/L set back in Shipments or a new pick-up PIN - which needs a second person.
 */
export const overrideClearedByLine = (line: string, at: string, by: string, how = "went back to Pending") => ({
  kind: OVERRIDE_CLEARED_EVENT,
  label: `Supervisor override cleared — ${line} ${how}; the release gates count again`,
  at,
  by,
});

/** A request older than this is stale: a new one replaces it. */
export const OVERRIDE_REQUEST_HOURS = 24;

/** Of the lines an override would pass, those that need a second person. */
export const twoPersonLinesOf = (gates: readonly { g: string; s: string }[]): string[] => gates.filter((x) => x.s !== "OK" && TWO_PERSON_LINES.includes(x.g)).map((x) => x.g);

/** A request still waiting, or null when there is none or it went stale. */
export const liveOverrideRequest = (request: GateOverrideRequest | null | undefined, now: Date): GateOverrideRequest | null =>
  request && now.getTime() - Date.parse(request.at) < OVERRIDE_REQUEST_HOURS * 3_600_000 ? request : null;

/**
 * What an override by this person does now:
 * - "single": no line needs a second person - the override is made, as before;
 * - "ask": the first person - the request is kept, nothing is overridden yet;
 * - "confirm": a second person confirms the waiting request - the override is made, naming both;
 * - { refused }: the person who asked cannot confirm their own request.
 */
export function overrideStep(lines: readonly string[], request: GateOverrideRequest | null, userId: string): "single" | "ask" | "confirm" | { refused: string } {
  if (lines.length === 0) return "single";
  if (!request) return "ask";
  if (request.byUserId === userId) return { refused: `You asked for this override: a second person confirms an override of ${request.lines.join(" and ")}.` };
  return "confirm";
}
