// Proof of who took the cargo and the two-person override on the web (Owl Council 2, C12), and the
// words of "ready for pick-up" (S9): the twins of the server's rules (warehouseConcept
// services/releaseProof and services/pickupReady), to say before anything is sent what the server
// would refuse. The server judges. Pure.

import type { GateMovement } from "@/hooks/useGateLog";
import { BL_GATE, PICKUP_PIN_GATE } from "./steps";

export const ID_LAST_MIN = 3;
export const ID_LAST_MAX = 6;
export const PLATE_REASON_MIN = 5;
export const SIGNATURE_PREFIX = "data:image/png;base64,";

export interface HandoverForm {
  driver: string;
  plate: string;
  idLast: string;
  /** The PNG of the signature; "" while the pad is empty. */
  signature: string;
  plateReason: string;
}

/** A plate as compared: letters and digits only, upper case. */
export const normalizePlate = (plate: string | null | undefined): string => (plate ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** The trucks announced for these records' pick-up: each one's plate, its OUT leg's, and its shipment's pick-up rows. */
export function announcedPlatesOf(records: readonly Pick<GateMovement, "plate" | "transportLegs" | "pickup">[]): string[] {
  const plates = records.flatMap((m) => [m.plate, ...m.transportLegs.filter((l) => l.leg === "OUT").map((l) => l.plate), ...(m.pickup?.rows ?? []).map((r) => r.licensePlate)]);
  return [...new Set(plates.map((p) => (p ?? "").trim()).filter((p) => normalizePlate(p) !== ""))];
}

/** How a plate compares with the trucks announced. */
export function plateCheck(plate: string, announced: readonly string[]): "matches" | "differs" | "not_announced" {
  const known = new Set(announced.map(normalizePlate).filter(Boolean));
  if (known.size === 0) return "not_announced";
  return known.has(normalizePlate(plate)) ? "matches" : "differs";
}

/** What is missing before the cargo can be handed over, in the server's words; null when it can go. */
export function handoverProblem(form: HandoverForm, announced: readonly string[]): string | null {
  if (form.driver.trim().length < 2) return "Give the driver's name.";
  const plate = normalizePlate(form.plate);
  if (plate.length < 2 || plate.length > 15) return "Give the truck's plate.";
  if (!new RegExp(`^[A-Z0-9]{${ID_LAST_MIN},${ID_LAST_MAX}}$`).test(form.idLast.trim().toUpperCase())) return `Give the last ${ID_LAST_MIN} to ${ID_LAST_MAX} letters or digits of the driver's ID document.`;
  if (!form.signature.startsWith(SIGNATURE_PREFIX)) return "Let the driver sign on the screen.";
  if (plateCheck(plate, announced) === "differs" && form.plateReason.trim().length < PLATE_REASON_MIN) return "This is not the truck announced for the pick-up: check with the haulier, then say why another truck takes the cargo.";
  return null;
}

/** The plate to start the form with: the one announced truck, else nothing. */
export const startPlate = (announced: readonly string[]): string => (announced.length === 1 ? announced[0]! : "");

/** The lines whose override needs a second person. */
export const TWO_PERSON_LINES: readonly string[] = [BL_GATE, "Delivery order + PIN from carrier", PICKUP_PIN_GATE];

/** Of the record's release lines, those open whose override needs a second person. */
export const twoPersonLinesOf = (gates: readonly { g: string; s: string }[]): string[] => gates.filter((x) => x.s !== "OK" && TWO_PERSON_LINES.includes(x.g)).map((x) => x.g);

/** "Ready for pick-up", or what it waits for; null when the question does not arise. */
export function pickupReadyWords(waitingFor: readonly string[] | null | undefined): { ready: boolean; text: string } | null {
  if (waitingFor === null || waitingFor === undefined) return null;
  if (waitingFor.length === 0) return { ready: true, text: "Ready for pick-up: every release line is clear. The driver's PIN is checked at the gate." };
  return { ready: false, text: `Not ready for pick-up yet: waiting for ${waitingFor.join(", ")}.` };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = (day: string) => (/^\d{4}-\d{2}-\d{2}$/.test(day) ? `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}` : day);

/**
 * The notice to the customer that the cargo is ready for pick-up (S9): a draft to copy into an
 * e-mail. The app sends nothing. Says the references, what is there, that a PIN is needed when one
 * is set, and until when storage is free when that is known.
 */
export function pickupNotice(
  m: Pick<GateMovement, "positionRef" | "gateRef" | "jobNumber" | "hblNumber" | "colli" | "packing" | "weightKg" | "hasPin"> & { storage?: { lastFreeDay?: string } | null },
  ourCompany = "",
): { subject: string; body: string } {
  const ref = m.positionRef || m.gateRef;
  const refs = [m.jobNumber ? `our reference ${m.jobNumber}` : "", `warehouse reference ${ref}`, m.hblNumber ? `HB/L ${m.hblNumber}` : ""].filter(Boolean).join(", ");
  const cargo = [m.colli ? `${m.colli} ${m.packing || "colli"}` : "", m.weightKg ? `${m.weightKg.toLocaleString("en-US")} kg` : ""].filter(Boolean).join(", ");
  const freeUntil = m.storage?.lastFreeDay ?? "";
  // Optional sentences are null when they do not apply; "" is a paragraph break.
  const lines: (string | null)[] = [
    "Dear customer,",
    "",
    `your cargo (${refs}) is ready for pick-up at our warehouse.`,
    cargo ? `Cargo: ${cargo}.` : null,
    m.hasPin ? "The driver gives the pick-up PIN at the gate; the cargo is released only against it." : null,
    "The driver shows an ID document and signs for the cargo at the release.",
    freeUntil ? `Storage is free until ${dayWords(freeUntil)}; storage is charged from the next day.` : null,
    "Please let us know the day of the pick-up, the haulier and the truck's plate.",
    "",
    "Kind regards,",
    ourCompany || null,
  ];
  const body = lines
    .filter((l): l is string => l !== null)
    .join("\n")
    .trim();
  return { subject: `Cargo ready for pick-up - ${m.jobNumber || ref}`, body };
}
