import { CUSTOMS_CLEARED } from "./customs";
import { cancelledHold } from "./cancelledJob";
import { cleanMrn, mrnCopiedFromShipment, NO_MRN_MODES, TRANSIT_MODES, validMrn } from "./overrideCustoms";
import { normalizeContainerNumber } from "../../../lib/containerNumber";
import type { GateEvent } from "../schemas/gateMovement.schema";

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
    // Not named (S5-03): the seal on the door is read blind, and this answer comes before the step is recorded.
    return { refused: `The seal on the door (${sealArrived}) is not the one on the papers — say what customs said about it` };
  }
  return { values: { how: input.how, t1Mrn, sealArrived, note } };
}

export const SEAL_REASON_MIN = 5;

/**
 * A change of the seal on the papers of an import container (Test Council S5-03). Free while the box
 * is only expected; once it is gated in, or its customs step is recorded, a manager's change with a
 * reason - answered as the history line to keep. Null when the save changes no seal, for an export box
 * that stays one (its seal is recorded at the close) and after the gate-out (the evidence rule has it
 * then). `nextDirection`: the direction the same save gives the box - a box turned into an import one
 * is judged as one, so the seal never changes unlogged on the way.
 */
export function papersSealChange(
  stored: { direction: string; seal: string; gateInAt: Date | string | null; gateOutAt: Date | string | null; customsUnloadAt: Date | string | null },
  next: string | undefined,
  isManager: boolean,
  reason: string | undefined,
  nextDirection?: string,
): { denied: string } | { refused: string } | { label: string; detail: string } | null {
  if (next === undefined || next.trim() === stored.seal.trim()) return null;
  if ((stored.direction === "Loading" && (nextDirection ?? stored.direction) === "Loading") || stored.gateOutAt) return null;
  // Still only expected: anyone corrects it, but the history keeps what it was (Review 5, Minor 2: the papers seal
  // was free and unlogged until the gate-in).
  if (!stored.gateInAt && !stored.customsUnloadAt) return { label: `Seal on the papers: ${next.trim() || "cleared"}`, detail: `was ${stored.seal.trim() || "—"}` };
  if (!isManager) return { denied: "The seal on the papers is what the seal on the door is checked against: once the container is gated in, only a manager changes it (with a reason). Record the seal on the door at the customs step." };
  const why = (reason ?? "").trim();
  if (why.length < SEAL_REASON_MIN) return { refused: `Say why the seal on the papers is changed (at least ${SEAL_REASON_MIN} characters)` };
  return { label: `Seal on the papers changed: ${next.trim() || "cleared"}`, detail: `was ${stored.seal.trim() || "—"} · reason: ${why}` };
}

/**
 * Why a new seal typed over an out-of-date screen is refused, or null: the container no longer has the seal the
 * form was opened with (`expected`; an older browser tab sends none). Shows the seal it has now - except the papers
 * seal of an import box before its customs step, whose door seal is still to be read blind (S5-03).
 */
export function staleSealRefusal(
  stored: { direction: string; seal: string; closedAt: Date | string | null; gateOutAt: Date | string | null; customsUnloadAt: Date | string | null; strippingStartedAt: Date | string | null },
  next: string | undefined,
  expected: string | undefined,
): string | null {
  const now = stored.seal.trim();
  if (next === undefined || expected === undefined || next.trim() === now || expected.trim() === now) return null;
  if (stored.direction === "Loading" && stored.closedAt && !stored.gateOutAt) {
    return `The container was closed or its seal changed meanwhile: its seal is now ${now || "none"}, and nothing was saved. Only a manager changes it, with a reason — keep ${now || "it empty"} in the seal field, or save the new seal again`;
  }
  const blind = stored.direction !== "Loading" && !stored.customsUnloadAt && !stored.strippingStartedAt && !stored.gateOutAt;
  if (blind) return "The seal on the papers was changed meanwhile, so nothing was saved — leave the seal field empty to keep it, or save the new seal again";
  return `The seal was changed meanwhile: it is now ${now || "none"}, and nothing was saved — keep ${now || "it empty"} in the seal field, or save the new seal again`;
}

/**
 * A change of the seal recorded at an export container's close, before it leaves (the owner's decision,
 * 25 Dec 2026): a manager's, with a reason - answered as the history line to keep. Null when the save
 * changes no seal, before the close (nothing is sealed yet), after the gate-out (the evidence rule has
 * it then) and for an import container (papersSealChange).
 */
export function closedSealChange(
  stored: { direction: string; seal: string; closedAt: Date | string | null; gateOutAt: Date | string | null },
  next: string | undefined,
  isManager: boolean,
  reason: string | undefined,
): { denied: string } | { refused: string } | { label: string; detail: string } | null {
  if (next === undefined || next.trim() === stored.seal.trim()) return null;
  if (stored.direction !== "Loading" || !stored.closedAt || stored.gateOutAt) return null;
  if (!isManager) return { denied: "The container is closed under its seal: only a manager changes the seal number (with a reason)." };
  const seal = next.trim();
  if (!seal) return { refused: "A closed container has a seal — give the new number, or void the close" };
  if (seal.length > SEAL_MAX) return { refused: `Keep the seal to ${SEAL_MAX} characters` };
  const why = (reason ?? "").trim();
  if (why.length < SEAL_REASON_MIN) return { refused: `Say why the seal is changed (at least ${SEAL_REASON_MIN} characters): the container is closed under seal ${stored.seal.trim() || "—"}` };
  return { label: `Seal changed after the close: ${seal}`, detail: `was ${stored.seal.trim() || "—"} · reason: ${why}` };
}

/**
 * A change of the number of an export container closed under its seal, before it leaves: the seal was recorded on that
 * number, so it is a manager's with a reason, as the seal's own change (closedSealChange) - answered as the history line.
 * Null when the save changes no number, before the close, after the gate-out (the evidence rule) and for an import one.
 */
export function closedNumberChange(
  stored: { direction: string; number: string; seal: string; closedAt: Date | string | null; gateOutAt: Date | string | null },
  next: string | undefined,
  isManager: boolean,
  reason: string | undefined,
): { denied: string } | { refused: string } | { label: string; detail: string } | null {
  if (next === undefined || normalizeContainerNumber(next) === normalizeContainerNumber(stored.number)) return null;
  if (stored.direction !== "Loading" || !stored.closedAt || stored.gateOutAt) return null;
  if (!isManager) return { denied: "The container is closed under its seal: only a manager changes its number (with a reason)." };
  const why = (reason ?? "").trim();
  if (why.length < SEAL_REASON_MIN) return { refused: `Say why the container number is changed (at least ${SEAL_REASON_MIN} characters): container ${stored.number} is closed under seal ${stored.seal.trim() || "—"}` };
  return { label: `Container number changed after the close: ${next.trim()}`, detail: `was ${stored.number} · reason: ${why}` };
}

/** The other container of the Master Job whose line holds this seal, or null: the number was changed, here or there, since the seal was sent. */
export const sealUnderOtherNumber = (lines: readonly { containerNumber: string; sealNumber: string }[], number: string, seal: string): string | null =>
  lines.find((l) => l.sealNumber.trim() === seal && normalizeContainerNumber(l.containerNumber) !== normalizeContainerNumber(number))?.containerNumber ?? null;

/**
 * Why the save may not change the container's direction, or null. Once the box is gated in, or its
 * customs step is recorded, it is the import or export box it was stamped as: a plain user emptied a
 * gated-in import box, made it "Loading", changed the papers seal (an export box's is not checked),
 * made it "Unloading" again and put the houses back - the seal changed with no History line. Before
 * that, only while it holds no houses (they were added for its direction).
 */
export function directionChangeRefusal(
  stored: { direction: string; gateInAt: Date | string | null; customsUnloadAt: Date | string | null },
  nextDirection: string | undefined,
  houses: number,
): string | null {
  if (nextDirection === undefined || nextDirection === stored.direction) return null;
  if (stored.gateInAt) return "The container is gated in — its direction no longer changes (a manager can void the gate-in first)";
  if (stored.customsUnloadAt) return "The customs step is recorded — the direction no longer changes (a manager can clear the step first)";
  if (houses) return "The direction cannot change while the container has positions — take them out first";
  return null;
}

/**
 * The seal the door seal is judged against (S5-03): the papers seal as it stood when the customs step
 * was recorded, once it is; before the step - and for a step recorded before that copy was kept - the
 * container's own seal.
 */
export const papersSealOf = (c: { seal: string; sealPapersAtUnload?: string | null; customsUnloadAt: Date | string | null }): string => (c.customsUnloadAt && (c.sealPapersAtUnload ?? "").trim() ? c.sealPapersAtUnload! : c.seal);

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

/**
 * Why a VGM sent from an out-of-date page is refused, or null: a colleague sent one since the page was read, with a tare
 * or a dunnage of theirs. `expected`: when the VGM the page showed was sent, "" for none; an older browser tab sends nothing.
 */
export function staleVgmRefusal(
  c: { vgmSentAt: Date | null; vgmSentBy: string; vgmSentKg: number | null; tareKg: number | null; dunnageKg: number | null },
  expected: string | undefined,
): string | null {
  if (expected === undefined || !c.vgmSentAt || c.vgmSentAt.toISOString() === expected) return null;
  const kg = (n: number | null) => `${(n ?? 0).toLocaleString("en-GB")} kg`;
  return `The VGM was sent meanwhile${c.vgmSentBy ? ` by ${c.vgmSentBy}` : ""}: ${kg(c.vgmSentKg)}, with tare ${kg(c.tareKg)} and dunnage ${kg(c.dunnageKg)}. Yours was not sent — check it against theirs, then send it again if it is right`;
}

// ---- what an export box may not leave without (C5, C13) -------------------------------------

export interface ExportHouseFacts {
  ref: string;
  handling: string;
  customsMode: string;
  customsStatus: string;
  /** The MRN the goods leave under (copied from the shipment once it is cleared) ... */
  departureMrn: string;
  /** Who recorded departureMrn: a copy from the shipment is no transit document for a T1 house (S3-03). */
  departureMrnBy?: string | null;
  /** ... else the one typed on the position at the gate. */
  mrn: string;
  /** Its job is cancelled in Shipments, and no supervisor override lets the cargo go (cancelledJob). */
  cancelled?: boolean;
  /** Its shipment was asked just before the gate-out and did not answer (the stamp only). */
  notRead?: boolean;
}

/** What the gate-out checks of a stuffed house, as the container's page and the stamp both read it. */
export const exportHouseFacts = (
  ref: string,
  m: { handling: string; customsMode: string; customsStatus: string; departureMrn: string; departureMrnBy: string; mrn: string; overridden: boolean; releaseGates: { g: string; s: string }[] },
): ExportHouseFacts => ({
  ref,
  handling: m.handling,
  customsMode: m.customsMode,
  customsStatus: m.customsStatus,
  departureMrn: m.departureMrn,
  departureMrnBy: m.departureMrnBy,
  mrn: m.mrn,
  cancelled: !m.overridden && cancelledHold(m.releaseGates),
});

/**
 * What a house may not leave in an export box without, in words; [] when nothing. Domestic goods have no customs,
 * and a carnet travels on its own document. Union goods and a T2L have no MRN to name, but they leave only once
 * customs cleared them, as at the building's own exit (overrideCustoms NO_MRN_MODES; CU30-2257 / 2259: they were
 * asked nothing at all, and an uncleared one left unseen).
 */
export function exportHouseIssues(h: Omit<ExportHouseFacts, "ref">): string[] {
  const out: string[] = [];
  if (h.cancelled) out.push("its job is cancelled in Shipments");
  if (h.notRead) out.push("its shipment could not be read just now, so its customs status was not checked again");
  if (h.handling === "Domestic" || h.customsMode === "ATA Carnet") return out;
  const transit = (TRANSIT_MODES as readonly string[]).includes(h.customsMode);
  if (!(NO_MRN_MODES as readonly string[]).includes(h.customsMode)) {
    const copied = transit && mrnCopiedFromShipment(h.departureMrnBy) && !!cleanMrn(h.departureMrn);
    const mrn = (copied ? "" : cleanMrn(h.departureMrn)) || cleanMrn(h.mrn);
    if (!mrn) out.push(copied ? "no transit MRN — the one copied from the shipment is no transit document; record the T1's MRN on the position" : "no export MRN");
    else if (!validMrn(mrn)) out.push(`the export MRN "${mrn}" is not a valid MRN`);
  }
  // A house in transit (T1) leaves under its transit document; the others once customs cleared them for export.
  if (!transit && h.customsStatus !== CUSTOMS_CLEARED) out.push(`not cleared for export (${h.customsStatus || "no customs status"})`);
  return out;
}

/**
 * Goods under customs control leave a box only with a valid transit MRN (decision 16): typed at the gate
 * in either field. A departure MRN copied from the shipment names the declaration that cleared it, not a
 * transit document (Test Council S3-03), so it does not count.
 */
export const hasTransitMrn = (m: { mrn?: string | null; departureMrn?: string | null; departureMrnBy?: string | null }): boolean =>
  validMrn(m.mrn) || (validMrn(m.departureMrn) && !mrnCopiedFromShipment(m.departureMrnBy));

/** What is missing for the export box to leave, in words; [] when nothing is. Domestic houses have no customs. */
export function exportGateOutIssues(vgm: ContainerVgm, houses: readonly ExportHouseFacts[]): string[] {
  const out: string[] = [];
  if (!vgm.sent) out.push("The VGM is not sent");
  else if (vgm.sentDiffers) out.push(`The VGM was sent as ${vgm.sent.kg.toLocaleString("en-GB")} kg; the box now weighs ${vgm.vgmKg === null ? "an unknown figure" : `${vgm.vgmKg.toLocaleString("en-GB")} kg`} — send it again`);
  for (const h of houses) out.push(...exportHouseIssues(h).map((issue) => `${h.ref}: ${issue}`));
  return out;
}

export const GATE_OUT_REASON_MIN = 5;
export const GATE_OUT_OVERRIDE_EVENT = "gateOutOverride";

/**
 * Whether the manager's page showed every one of these issues: `seen` holds the lines it showed, or the last refusal's
 * whole sentence, which names them all. An issue only the fresh read found is no part of the reason given. Not sent
 * (a page from before the field) counts as seen.
 */
export const allSeen = (issues: readonly string[], seen: readonly string[] | undefined): boolean => !seen || issues.every((i) => seen.some((s) => s.includes(i)));

/** Why the export box may not leave with these issues, by this person with this reason, or null. `seen`: allSeen. */
export function gateOutRefusal(issues: readonly string[], isManager: boolean, reason: string | undefined, seen?: readonly string[]): { denied: string } | { refused: string } | null {
  if (!issues.length) return null;
  const list = issues.join("; ");
  if (!isManager) return { denied: `The container cannot leave yet — ${list}. A manager can let it go with a reason.` };
  if ((reason ?? "").trim().length < GATE_OUT_REASON_MIN || !allSeen(issues, seen)) return { refused: `The container cannot leave yet — ${list}. Give the reason it leaves anyway (at least ${GATE_OUT_REASON_MIN} characters).` };
  return null;
}

/** The type of the notice that tells a shipment's people its box left on a manager's word (Shipments' warehouse-exception notice knows it). */
export const GATE_OUT_OVERRIDE_NOTICE = "Gate-out override";

/**
 * Of what the box left without, what concerns this house (Test Council S5-14): its own lines, with its
 * reference taken off, and the box's own (the VGM, the sailings) - never another house's.
 */
export const gateOutMissingFor = (houseRef: string, issues: readonly string[]): string[] =>
  issues.flatMap((i) => (i.startsWith(`${houseRef}: `) ? [i.slice(houseRef.length + 2)] : i.startsWith("The ") ? [i] : []));

/** An export box a manager let out with something missing, for the managers' month list (S5-14). */
export interface GateOutOverrideRow {
  containerId: string;
  number: string;
  /** What was missing, in the gate-out's own words. */
  missing: string;
  reason: string;
  by: string;
  at: string;
}

/** The gate-out overrides of `month` (YYYY-MM, by the Prague day they were made on), newest first. */
export function gateOutOverridesOf(
  containers: readonly { id: string; number: string; events: readonly { kind: string; label: string; at: string; by: string; detail?: string }[] | null }[],
  month: string,
  dayOf: (at: Date) => string,
): GateOutOverrideRow[] {
  const rows: GateOutOverrideRow[] = [];
  for (const c of containers) {
    for (const e of c.events ?? []) {
      if (e.kind !== GATE_OUT_OVERRIDE_EVENT || !dayOf(new Date(e.at)).startsWith(month)) continue;
      rows.push({ containerId: c.id, number: c.number, missing: e.label.replace(/^Gate-out with what was missing: /, ""), reason: e.detail ?? "", by: e.by, at: e.at });
    }
  }
  return rows.sort((a, b) => b.at.localeCompare(a.at));
}

// ---- a house no longer on the box's sailing (Test Council S5-05) ---------------------------------
// A house rolled to another sailing, or taken off the box's Master Job, after it was planned or
// stuffed still left in the old box: nothing told the warehouse. The box now reads its houses'
// sailings and its Master Job's line (read-only, through the shipment) and names such a house; a
// stuffed one holds the close and the gate-out until a manager says why it goes anyway.

export interface HouseBooking {
  ref: string;
  shipmentId: string | null;
  stuffed: boolean;
  /** The Co-Loading sailing its shipment is linked to; null when on none. */
  sailing: { sailingId: string; name: string } | null;
}

export const CLOSE_OVERRIDE_EVENT = "closeOverride";

/** The sailing most of a box's houses are booked on (one id a house); null with none, or with no single one. */
export function sailingOfMost(sailingIds: readonly string[]): string | null {
  const counts = new Map<string, number>();
  for (const id of sailingIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  const [first, second] = [...counts].sort((a, b) => b[1] - a[1]);
  return first && first[1] !== second?.[1] ? first[0] : null;
}

/**
 * The houses that are no longer where the box is, in words. The box's sailing is the one most of its
 * houses are booked on; with no single one, the sailings are named and nobody is singled out. A box
 * made from a Master Job also goes by its line: `line` holds the shipments on it (null: made by hand,
 * or the line could not be read). `masterJob`: its MCZ number, for the words. A house with no
 * shipment is never judged.
 */
export function sailingIssues(houses: readonly HouseBooking[], line: readonly string[] | null, masterJob = ""): { issue: string; stuffed: boolean }[] {
  const out: { issue: string; stuffed: boolean }[] = [];
  const linked = houses.filter((h) => !!h.shipmentId);
  const where = (h: HouseBooking) => (h.stuffed ? "stuffed here" : "planned here");
  const counts = new Map<string, { name: string; n: number }>();
  for (const h of linked) if (h.sailing) counts.set(h.sailing.sailingId, { name: h.sailing.name, n: (counts.get(h.sailing.sailingId)?.n ?? 0) + 1 });
  const ranked = [...counts.entries()].sort((a, b) => b[1].n - a[1].n);
  const named = new Set<string>();
  if (ranked.length > 1 && ranked[0]![1].n === ranked[1]![1].n) {
    // No sailing has most of the houses: all of them are named, the stop is the box's.
    out.push({ issue: `The houses are booked on different sailings: ${ranked.map(([, s]) => s.name || "a sailing with no name").join(", ")} — check which of them this box sails with`, stuffed: linked.some((h) => h.stuffed && h.sailing) });
  } else if (ranked.length > 0) {
    const [boxId, box] = ranked[0]!;
    const boxName = box.name || "its sailing";
    // A house on no sailing is named only while most of the box is on one: a box of cargo that mostly never
    // was in Co-Loading is not a Co-Loading box with strays.
    // (At least as many: in a box of two, one on the sailing and one on none is named - Review 5, Minor 3.)
    const strays = box.n >= linked.filter((h) => !h.sailing).length;
    for (const h of linked) {
      if (h.sailing?.sailingId === boxId || (!h.sailing && !strays)) continue;
      named.add(h.ref);
      out.push({ issue: h.sailing ? `${h.ref}: ${where(h)}, but booked on ${h.sailing.name || "another sailing"} — the box sails with ${boxName}` : `${h.ref}: ${where(h)}, but on no sailing now (rolled or taken off?) — the box sails with ${boxName}`, stuffed: h.stuffed });
    }
  }
  if (line) {
    const on = new Set(line);
    for (const h of linked) {
      if (named.has(h.ref) || on.has(h.shipmentId!)) continue;
      out.push({ issue: `${h.ref}: ${where(h)}, but not on this container's line of master job ${masterJob}`.trim(), stuffed: h.stuffed });
    }
  }
  return out;
}

/**
 * The houses of an import box that are no longer on its Master Job's line, in words: taken off the Master
 * Job after they were added here. Said only - nothing is held for it. `line`: as for sailingIssues.
 */
export function importLineIssues(houses: readonly { ref: string; shipmentId: string | null }[], line: readonly string[] | null, masterJob = ""): string[] {
  if (!line) return [];
  return houses.filter((h) => h.shipmentId && !line.includes(h.shipmentId)).map((h) => `${h.ref}: in this container, but not on its line of master job ${masterJob}`.trim());
}

/**
 * The shipments the Master Job's line puts in this box that are not in it, by name. A cancelled one is not asked for,
 * nor one that is on another line of the Master Job too (split over two boxes: its one position is in one of them).
 * `known`: what is known of a shipment, by its id.
 */
export function missingFromLine(line: readonly string[], otherLines: readonly string[], here: ReadonlySet<string>, known: ReadonlyMap<string, { name: string; cancelled: boolean }>): string[] {
  const missing = line.filter((id) => !here.has(id) && !otherLines.includes(id) && !known.get(id)?.cancelled);
  const names = missing.map((id) => known.get(id)?.name ?? "").filter(Boolean);
  const unnamed = missing.length - names.length;
  if (unnamed) names.push(`${unnamed} shipment${unnamed === 1 ? "" : "s"} with no position in the warehouse`);
  return names;
}

/**
 * The shipments of the line that are not stuffed in this export box (missingFromLine), in words; null when none. The
 * seal of the close is written onto every shipment on the line, so one left out would be said to travel here.
 */
export function notStuffedIssue(line: readonly string[], otherLines: readonly string[], stuffed: ReadonlySet<string>, known: ReadonlyMap<string, { name: string; cancelled: boolean }>, masterJob: string): string | null {
  const names = missingFromLine(line, otherLines, stuffed, known);
  return names.length ? `The line of master job ${masterJob} also has ${names.join(", ")}, not stuffed here — stuff it, or take it off that line first` : null;
}

/** The seal a "Seal … sent to master job …" line of the history sent. */
const SENT_SEAL = /^Seal (.*) sent to master job /;

type SealEvent = Pick<GateEvent, "kind" | "label" | "previous" | "previousOnShipments" | "container">;
interface OfficeSeals {
  seal: string;
  onShipments: { shipmentId: string; seal: string }[];
}
const sinceTakenOff = (events: readonly SealEvent[]) => events.slice(events.map((e) => e.kind).lastIndexOf("sealTakenOff") + 1);

/**
 * What the office had on the Master Job's line (and on the houses that had another) before the closes since the last void
 * wrote their seal over it: what each send found there, but for the seal the send before had put there itself - or one
 * that was answered as not sent. "" where nothing was there; a send from before the sends kept what they found says nothing.
 */
export function officeSeals(events: readonly SealEvent[]): OfficeSeals {
  let seal = "";
  let ours: string | null = null;
  let failed = false;
  const own = new Map<string, string>();
  for (const e of sinceTakenOff(events)) {
    if (e.kind === "sealNotSentBack") failed = true;
    const sent = e.kind === "sealSentBack" ? SENT_SEAL.exec(e.label)?.[1] : undefined;
    if (sent === undefined) continue;
    const found = e.previous ?? "";
    // The try before had put it there though its answer was lost, or somebody typed it there as the notice asked.
    if (failed && found === sent) ours = found;
    failed = false;
    // Another one than was put there: the office's, typed over it meanwhile and so on its houses too.
    if (found !== ours) {
      seal = found;
      own.clear();
    }
    for (const s of e.previousOnShipments ?? []) if (s.seal !== ours) own.set(s.shipmentId, s.seal);
    ours = sent;
  }
  return { seal, onShipments: [...own].map(([shipmentId, s]) => ({ shipmentId, seal: s })) };
}

/**
 * The numbers the container had before its number was corrected, where the closes since the last void sent a seal under
 * them: the last seal sent there, and what the office had there. Its line may still hold that seal.
 */
export function sealsUnderOldNumbers(events: readonly SealEvent[], number: string): { number: string; seal: string; before: OfficeSeals }[] {
  const sends = sinceTakenOff(events).filter((e) => e.kind === "sealSentBack" && e.container);
  const old = new Set(sends.map((e) => e.container!));
  old.delete(normalizeContainerNumber(number));
  return [...old].map((n) => {
    const its = sends.filter((e) => e.container === n);
    return { number: n, seal: SENT_SEAL.exec(its.at(-1)!.label)?.[1] ?? "", before: officeSeals(its) };
  });
}

/** Why the export box may not be closed with these issues, by this person with this reason, or null. `seen`: allSeen. */
export function closeRefusal(issues: readonly string[], isManager: boolean, reason: string | undefined, seen?: readonly string[]): { denied: string } | { refused: string } | null {
  if (!issues.length) return null;
  const list = issues.join("; ");
  if (!isManager) return { denied: `The container cannot be closed yet — ${list}. Put it right, or a manager closes it with a reason.` };
  if ((reason ?? "").trim().length < GATE_OUT_REASON_MIN || !allSeen(issues, seen)) return { refused: `The container cannot be closed yet — ${list}. Give the reason it is closed anyway (at least ${GATE_OUT_REASON_MIN} characters).` };
  return null;
}
