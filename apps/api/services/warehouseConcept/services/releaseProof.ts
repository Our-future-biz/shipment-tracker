// Proof of who took the cargo (Owl Council 2, C12). The clerk compared the truck with the pick-up rows
// by eye, the log named the clerk and not the driver, and one manager alone could override the B/L,
// the PIN and the holds. Now:
//   - The WH release asks the driver's name, the plate, the last characters of the driver's ID
//     document and the driver's signature, drawn on the screen. They are kept on the record.
//   - The plate is compared with the trucks announced for the pick-up (the record's own plate and
//     OUT leg, and the shipment's pick-up rows). Another truck is let take the cargo only with the
//     reason, kept with the release.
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

/** The trucks announced for a record's pick-up: its own plate, its OUT leg's, and the shipment's pick-up rows. */
export function announcedPlates(m: { plate?: string | null; transportLegs?: readonly { leg: string; plate: string }[] | null }, pickupRows: readonly { licensePlate: string }[] = []): string[] {
  return [m.plate ?? "", ...(m.transportLegs ?? []).filter((l) => l.leg === "OUT").map((l) => l.plate), ...pickupRows.map((r) => r.licensePlate)].filter((p) => normalizePlate(p) !== "");
}

export interface HandoverInput {
  driver?: string | null;
  plate?: string | null;
  idLast?: string | null;
  signature?: string | null;
  plateReason?: string | null;
}

/** Why the cargo cannot be handed over on these words, or null. */
export function handoverRefusal(input: HandoverInput | null | undefined, announced: readonly string[]): string | null {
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
  if (plateCheck(plate, announced) === "differs" && reason.length < PLATE_REASON_MIN)
    return `${plate} is not a truck announced for this pick-up (${[...new Set(announced.map(normalizePlate))].join(", ")}). Check with the haulier, then say why another truck takes the cargo.`;
  return null;
}

/** The hand-over as it is kept on the record; the input checked by handoverRefusal first. */
export function handoverOf(input: HandoverInput, announced: readonly string[], by: string, at: Date): GateHandover {
  const plate = (input.plate ?? "").trim().toUpperCase();
  const check = plateCheck(plate, announced);
  return {
    driver: (input.driver ?? "").trim(),
    plate,
    idLast: (input.idLast ?? "").trim().toUpperCase(),
    signature: input.signature ?? "",
    plateCheck: check,
    plateReason: check === "differs" ? (input.plateReason ?? "").trim() : "",
    at: at.toISOString(),
    by,
  };
}

/** The hand-over in words, for the record's history: "taken by Jan Novák · 1AB2345 · ID …1234". */
export function handoverWords(h: Pick<GateHandover, "driver" | "plate" | "idLast" | "plateCheck" | "plateReason">): string {
  const truck = h.plateCheck === "differs" ? `${h.plate} (not the announced truck: ${h.plateReason})` : h.plate;
  return `taken by ${h.driver} · ${truck} · ID …${h.idLast}`;
}

// ---- the two-person override ----

/** The lines whose override needs a second person: what proves the cargo is the driver's to take. */
export const TWO_PERSON_LINES: readonly string[] = [BL_GATE, "Delivery order + PIN from carrier", PICKUP_PIN_GATE];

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
