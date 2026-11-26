import { CUSTOMS_CLEARED } from "./customs";
import { cleanMrn, NO_MRN_MODES, TRANSIT_MODES, validMrn } from "./overrideCustoms";
import { normalizeContainerNumber } from "../../../lib/containerNumber";

// Where the box meets the warehouse (Owl Council 2, step 10): the customs step before an import box
// is stripped (C7), the VGM worked out from the houses' re-weighs (C13 / W7), and what an export box
// may not leave without - the VGM sent, an export MRN and customs clearance per stuffed house (C5).
// A manager lets an export box go anyway with a reason, kept in its history. Pure.

// ---- the customs step before stripping (C7) -----------------------------------------------------

/** Written out (not derived): the type is part of an API answer, which Encore reads. */
export type CustomsUnloadHow = "officer" | "authorised" | "cleared";
export const CUSTOMS_UNLOAD_HOWS: readonly CustomsUnloadHow[] = ["officer", "authorised", "cleared"];
export const CUSTOMS_UNLOAD_LABEL: Record<CustomsUnloadHow, string> = {
  officer: "A customs officer let us unload",
  authorised: "Authorised consignee — our permit lets us unload",
  cleared: "Cleared at the port — not under customs control",
};
export const isCustomsUnloadHow = (v: unknown): v is CustomsUnloadHow => typeof v === "string" && (CUSTOMS_UNLOAD_HOWS as readonly string[]).includes(v);

export const SEAL_MAX = 50;
export const UNLOAD_NOTE_MIN = 5;
export const UNLOAD_NOTE_MAX = 500;

/** The seal as it arrived is another than the one on the papers (both known; spaces and hyphens not counted). */
export const sealDiffers = (onPaper: string | null | undefined, arrived: string | null | undefined): boolean => {
  const [a, b] = [normalizeContainerNumber(onPaper), normalizeContainerNumber(arrived)];
  return a !== "" && b !== "" && a !== b;
};

export interface CustomsUnloadInput {
  how?: string;
  /** The T1 the box came under, when it came under one. */
  t1Mrn?: string;
  /** The seal as it arrived on the door ("none" when it came unsealed). */
  sealArrived?: string;
  note?: string;
}

/** Why the customs step cannot be recorded so on this container, or null (the input as it is stored then). */
export function customsUnloadRefusal(
  c: { direction: string; strippingStartedAt: Date | string | null; seal: string },
  input: CustomsUnloadInput,
): { refused: string } | { values: { how: CustomsUnloadHow; t1Mrn: string; sealArrived: string; note: string } } {
  if (c.direction === "Loading") return { refused: "The customs step before unloading is for an import container" };
  if (c.strippingStartedAt) return { refused: "The stripping has started — the customs step is recorded before it" };
  if (!isCustomsUnloadHow(input.how)) return { refused: "Say how customs let the box be unloaded" };
  const sealArrived = (input.sealArrived ?? "").trim();
  if (!sealArrived) return { refused: 'Record the seal as it arrived on the door ("none" when it came unsealed)' };
  if (sealArrived.length > SEAL_MAX) return { refused: `Keep the seal to ${SEAL_MAX} characters` };
  const t1Mrn = cleanMrn(input.t1Mrn);
  if (t1Mrn && !validMrn(t1Mrn)) return { refused: `"${t1Mrn}" is not an MRN — 18 characters: 2 digits of the year, 2 letters of the country, 14 letters or digits` };
  const note = (input.note ?? "").trim();
  if (note.length > UNLOAD_NOTE_MAX) return { refused: `Keep the note to ${UNLOAD_NOTE_MAX} characters` };
  if (sealDiffers(c.seal, sealArrived) && note.length < UNLOAD_NOTE_MIN) {
    return { refused: `The seal on the door (${sealArrived}) is not the one on the papers (${c.seal}) — say what customs said about it` };
  }
  return { values: { how: input.how, t1Mrn, sealArrived, note } };
}

/** Why an import container's stripping may not start yet, or null. */
export const stripStartRefusal = (c: { direction: string; customsUnloadAt: Date | string | null }): string | null =>
  c.direction === "Loading" || c.customsUnloadAt ? null : "Record the customs step first: who let us unload, and the seal as it arrived";

// ---- the VGM from the houses (C13 / W7) ------------------------------------------------------

export interface VgmHouse {
  movementId: string;
  ref: string;
  /** The gate record's weight. */
  gateKg: number;
  /** The latest re-weigh; null when not re-weighed. */
  reweighKg: number | null;
}

export interface ContainerVgm {
  /** Each stuffed house's weight: its re-weigh, else its gate record's. */
  houses: { movementId: string; ref: string; kg: number; source: "reweigh" | "gate" }[];
  /** Stuffed houses whose weight is the gate record's, not a weighing. */
  notReweighed: number;
  /** The houses' weights added up. */
  cargoKg: number;
  dunnageKg: number;
  tareKg: number | null;
  /** Tare + cargo + dunnage; null while the tare is not known. */
  vgmKg: number | null;
  /** When it was sent, by whom and the gross weight sent; null when not sent. */
  sent: { at: string; by: string; kg: number } | null;
  /** Sent, and the box weighs another figure now (houses stuffed or taken out since, a new re-weigh, tare or dunnage changed). */
  sentDiffers: boolean;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function containerVgm(
  c: { tareKg: number | null; dunnageKg: number | null; vgmSentAt: Date | null; vgmSentBy: string; vgmSentKg: number | null },
  stuffed: readonly VgmHouse[],
): ContainerVgm {
  const houses = stuffed.map((h) => (h.reweighKg !== null && h.reweighKg > 0 ? { movementId: h.movementId, ref: h.ref, kg: h.reweighKg, source: "reweigh" as const } : { movementId: h.movementId, ref: h.ref, kg: h.gateKg || 0, source: "gate" as const }));
  const cargoKg = round1(houses.reduce((a, h) => a + h.kg, 0));
  const dunnageKg = round1(c.dunnageKg ?? 0);
  const tareKg = c.tareKg !== null && c.tareKg > 0 ? c.tareKg : null;
  const vgmKg = tareKg === null ? null : round1(tareKg + cargoKg + dunnageKg);
  const sent = c.vgmSentAt && c.vgmSentKg !== null ? { at: c.vgmSentAt.toISOString(), by: c.vgmSentBy, kg: c.vgmSentKg } : null;
  return { houses, notReweighed: houses.filter((h) => h.source === "gate").length, cargoKg, dunnageKg, tareKg, vgmKg, sent, sentDiffers: !!sent && (vgmKg === null || Math.abs(sent.kg - vgmKg) > 0.5) };
}

export const DUNNAGE_MAX_KG = 10_000;
export const TARE_MAX_KG = 10_000;

/** Why the VGM cannot be sent now, or null. */
export function vgmSendRefusal(c: { direction: string; gateOutAt: Date | null }, vgm: ContainerVgm): string | null {
  if (c.direction !== "Loading") return "The VGM is sent for an export container";
  if (c.gateOutAt) return "The container has gone out";
  if (!vgm.houses.length) return "Nothing is stuffed yet — the VGM is the houses' weight with the box";
  if (vgm.tareKg === null) return "Give the container's tare (on its door) first";
  return null;
}

// ---- what an export box may not leave without (C5, C13) -------------------------------------

export interface ExportHouseFacts {
  ref: string;
  handling: string;
  customsMode: string;
  customsStatus: string;
  /** The MRN the goods leave under (copied from the shipment once it is cleared) ... */
  departureMrn: string;
  /** ... else the one typed on the position at the gate. */
  mrn: string;
}

/** What is missing for the export box to leave, in words; [] when nothing is. Domestic houses have no customs. */
export function exportGateOutIssues(vgm: ContainerVgm, houses: readonly ExportHouseFacts[]): string[] {
  const out: string[] = [];
  if (!vgm.sent) out.push("The VGM is not sent");
  else if (vgm.sentDiffers) out.push(`The VGM was sent as ${vgm.sent.kg.toLocaleString("en-GB")} kg; the box now weighs ${vgm.vgmKg === null ? "an unknown figure" : `${vgm.vgmKg.toLocaleString("en-GB")} kg`} — send it again`);
  for (const h of houses) {
    if (h.handling === "Domestic" || (NO_MRN_MODES as readonly string[]).includes(h.customsMode)) continue;
    const mrn = cleanMrn(h.departureMrn) || cleanMrn(h.mrn);
    if (!mrn) out.push(`${h.ref}: no export MRN`);
    else if (!validMrn(mrn)) out.push(`${h.ref}: the export MRN "${mrn}" is not a valid MRN`);
    // A house in transit (T1) leaves under its transit document; the others once customs cleared them for export.
    if (!(TRANSIT_MODES as readonly string[]).includes(h.customsMode) && h.customsStatus !== CUSTOMS_CLEARED) {
      out.push(`${h.ref}: not cleared for export (${h.customsStatus || "no customs status"})`);
    }
  }
  return out;
}

export const GATE_OUT_REASON_MIN = 5;
export const GATE_OUT_OVERRIDE_EVENT = "gateOutOverride";

/** Why the export box may not leave with these issues, by this person with this reason, or null. */
export function gateOutRefusal(issues: readonly string[], isManager: boolean, reason: string | undefined): { denied: string } | { refused: string } | null {
  if (!issues.length) return null;
  const list = issues.join("; ");
  if (!isManager) return { denied: `The container cannot leave yet — ${list}. A manager can let it go with a reason.` };
  if ((reason ?? "").trim().length < GATE_OUT_REASON_MIN) return { refused: `The container cannot leave yet — ${list}. Give the reason it leaves anyway (at least ${GATE_OUT_REASON_MIN} characters).` };
  return null;
}
