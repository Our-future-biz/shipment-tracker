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

/**
 * The trucks announced for one record's pick-up, as the server will compare them (Test Council S5-Q2
 * (b)): its list (`announcedPlates` - the shipment's pick-up rows, a Trucking trip's OUT leg, the plate
 * taken from the shipment). A plate typed on the record at the gate is no announcement. An answer of
 * an older server without the list falls back to the pick-up rows and a trip's OUT leg.
 */
export function announcedOf(m: Pick<GateMovement, "transportLegs" | "pickup"> & { announcedPlates?: string[] }): string[] {
  const plates = m.announcedPlates ?? [...m.transportLegs.filter((l) => l.leg === "OUT" && !!l.source).map((l) => l.plate), ...(m.pickup?.rows ?? []).map((r) => r.licensePlate)];
  return [...new Set(plates.map((p) => (p ?? "").trim()).filter((p) => normalizePlate(p) !== ""))];
}

/** The trucks announced for these records' pick-up, each once: what the form starts with and names. */
export function announcedPlatesOf(records: readonly Parameters<typeof announcedOf>[0][]): string[] {
  return [...new Set(records.flatMap(announcedOf))];
}

/**
 * How one truck compares with the trucks announced for several records (Test Council S5-17: in a bulk
 * WH release a truck announced for any selected record counted as announced for all, no reason was
 * asked, and the server then refused the others). Judged record by record, as the server judges:
 * "differs" as soon as it is not the announced truck of one of them; "matches" when it is announced
 * for each that has an announcement; "not_announced" when none has one.
 */
export function plateCheckEach(plate: string, announcedPerRecord: readonly (readonly string[])[], notedPerRecord: readonly (readonly string[])[] = []): "matches" | "differs" | "not_announced" {
  const checks = announcedPerRecord.map((a, i) => truckCheck(plate, a, notedPerRecord[i] ?? []));
  if (checks.includes("differs")) return "differs";
  return checks.includes("matches") ? "matches" : "not_announced";
}

/**
 * The plates noted on a record by hand while no truck was announced for it (Review 5, M4), as the
 * server lists them (`notedPlates`): another truck than the one noted is asked the reason.
 */
export const notedOf = (m: { notedPlates?: string[] }): string[] => m.notedPlates ?? [];

/**
 * How the truck compares for one record, as the server compares it: with the trucks announced, where
 * any was; else with the plate noted on the record - another truck than that one "differs", the same
 * one stays "not announced".
 */
export function truckCheck(plate: string, announced: readonly string[], noted: readonly string[] = []): "matches" | "differs" | "not_announced" {
  const check = plateCheck(plate, announced);
  if (check !== "not_announced") return check;
  return plateCheck(plate, noted) === "differs" ? "differs" : "not_announced";
}

/** How a plate compares with the trucks announced. */
export function plateCheck(plate: string, announced: readonly string[]): "matches" | "differs" | "not_announced" {
  const known = new Set(announced.map(normalizePlate).filter(Boolean));
  if (known.size === 0) return "not_announced";
  return known.has(normalizePlate(plate)) ? "matches" : "differs";
}

/**
 * What is missing before the cargo can be handed over, in the server's words; null when it can go.
 * `each`: the trucks announced per record, for a release of several records to one driver (S5-17).
 */
export function handoverProblem(form: HandoverForm, announced: readonly string[], each?: readonly (readonly string[])[], notedEach: readonly (readonly string[])[] = []): string | null {
  if (form.driver.trim().length < 2) return "Give the driver's name.";
  const plate = normalizePlate(form.plate);
  if (plate.length < 2 || plate.length > 15) return "Give the truck's plate.";
  if (!new RegExp(`^[A-Z0-9]{${ID_LAST_MIN},${ID_LAST_MAX}}$`).test(form.idLast.trim().toUpperCase())) return `Give the last ${ID_LAST_MIN} to ${ID_LAST_MAX} letters or digits of the driver's ID document.`;
  if (!form.signature.startsWith(SIGNATURE_PREFIX)) return "Let the driver sign on the screen.";
  const check = each ? plateCheckEach(plate, each, notedEach) : plateCheck(plate, announced);
  if (check === "differs" && form.plateReason.trim().length < PLATE_REASON_MIN) {
    if (each && each.length > 1) return "This is not the truck announced for every selected record: check with the haulier, then say why this truck takes the cargo.";
    // Nothing announced, but another truck than the one noted on the record (Review 5, M4).
    return plateCheck(plate, each ? (each[0] ?? []) : announced) === "not_announced"
      ? "This is not the truck noted on the record: check with the haulier, then say why another truck takes the cargo."
      : "This is not the truck announced for the pick-up: check with the haulier, then say why another truck takes the cargo.";
  }
  return null;
}

/** The plate to start the form with: the one announced truck, else nothing. */
export const startPlate = (announced: readonly string[]): string => (announced.length === 1 ? announced[0]! : "");

/** The lines whose override needs a second person. */
export const TWO_PERSON_LINES: readonly string[] = [BL_GATE, "Delivery order + PIN from carrier", PICKUP_PIN_GATE];

/** Of the record's release lines, those open whose override needs a second person. */
export const twoPersonLinesOf = (gates: readonly { g: string; s: string }[]): string[] => gates.filter((x) => x.s !== "OK" && TWO_PERSON_LINES.includes(x.g)).map((x) => x.g);

/**
 * "Ready for pick-up", or what it waits for; null when the question does not arise. `waitingFor` comes
 * with the money as the WH release would judge it (Test Council S5-01: "Payment (on prepayment and not
 * paid)" is one of the things it waits for). `collection` is who collects (S5-02): the notice to the
 * customer is offered (`notice`) only when the shipment says the customer collects - cargo we deliver
 * ourselves is "ready for delivery", and while nobody said who collects the customer is not told to
 * send a truck. A record with no shipment (`collection` null) is told as before.
 */
export function pickupReadyWords(waitingFor: readonly string[] | null | undefined, collection?: "customer" | "us" | "unknown" | null): { ready: boolean; notice: boolean; text: string } | null {
  if (waitingFor === null || waitingFor === undefined) return null;
  if (waitingFor.length > 0) return { ready: false, notice: false, text: `Not ready for pick-up yet: waiting for ${waitingFor.join(", ")}.` };
  if (collection === "us") return { ready: true, notice: false, text: "Ready for delivery: every release line is clear. We deliver this cargo ourselves — the customer is not asked to collect it." };
  if (collection === "unknown")
    return { ready: true, notice: false, text: "Every release line is clear, but nobody said who collects this cargo. Set it on the shipment's Pick-up section (the customer collects, or we deliver): until then the customer's tracking link says only that the cargo is in our warehouse." };
  return { ready: true, notice: true, text: "Ready for pick-up: every release line is clear. The driver's PIN is checked at the gate." };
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
