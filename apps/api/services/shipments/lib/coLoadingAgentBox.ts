import { isRealYmd } from "../../../lib/businessDate";
import { containerNumberCheck, normalizeContainerNumber } from "../../../lib/containerNumber";
import type { AgentBoxContainer, AgentBoxDetails, BoxCorrectionKind, MasterJobContainerLine, PlannedContainer } from "../interfaces/interfaces";
import { sentences } from "./coLoadingAgentRecord";
import { stageHasLeft } from "./coLoadingSailing";
import { czDay } from "./trackingEvents";

// What the handling agent of an import service gives of the box it closed (Council Outlay 18, B1): container and seal, tare
// and VGM, the day it was stuffed, the Master B/L and the booking. Ours to check: it reaches the Master Job only when one
// of our people copies it (boxCopy). And its corrections once the box has left (B8). Pure.

export const SEAL_MAX = 40;
export const BOX_TEXT_MAX = 60;
/** No container weighs more, full (lib/containerPlan). */
const MAX_KG = 100_000;
export const CORRECTION_MAX = 500;
/** The most corrections of one sailing that wait for us. */
export const CORRECTIONS_OPEN_MAX = 20;

export const CORRECTION_KINDS: Record<BoxCorrectionKind, string> = {
  seal: "Seal changed",
  container: "Container number",
  weight: "Weight or VGM",
  left_behind: "Cargo left behind",
  documents: "Master B/L or booking",
  other: "Other",
};
export const isCorrectionKind = (v: unknown): v is BoxCorrectionKind => typeof v === "string" && Object.hasOwn(CORRECTION_KINDS, v);

/** Kinds of freight whose boxes are containers with a number and a seal. */
export const hasContainers = (mode: string): boolean => mode === "sea_lcl" || mode === "sea_fcl" || mode === "rail";

const tidy = (v: string) => v.replace(/\s+/g, " ").trim();
const isBlank = (c: AgentBoxContainer) => !c.containerNumber && !c.sealNumber && c.tareKg === null && c.vgmKg === null;

/** The details as they are kept, or why they are not. Anything may be left empty. `boxes`: how many containers the sailing has; `latest`: the last day it is anywhere. */
export function checkBoxDetails(input: AgentBoxDetails, boxes: number, latest: string): { details: AgentBoxDetails } | { error: string } {
  const [masterBolNumber, bookingNumber] = [tidy(input.masterBolNumber), tidy(input.bookingNumber)];
  if (masterBolNumber.length > BOX_TEXT_MAX) return { error: `Keep the Master B/L to ${BOX_TEXT_MAX} characters.` };
  if (bookingNumber.length > BOX_TEXT_MAX) return { error: `Keep the booking number to ${BOX_TEXT_MAX} characters.` };
  const stuffingDate = input.stuffingDate || null;
  if (stuffingDate && !isRealYmd(stuffingDate)) return { error: "Give the stuffing date as a day." };
  if (stuffingDate && stuffingDate > latest) return { error: "The stuffing date cannot be in the future." };
  const containers = input.containers.map((c) => ({ containerNumber: normalizeContainerNumber(c.containerNumber), sealNumber: tidy(c.sealNumber), tareKg: c.tareKg, vgmKg: c.vgmKg })).filter((c) => !isBlank(c));
  if (containers.length > boxes) return { error: `This sailing has ${boxes} ${boxes === 1 ? "container" : "containers"}: you gave ${containers.length}.` };
  for (const [i, c] of containers.entries()) {
    const name = c.containerNumber || `Container ${i + 1}`;
    const check = c.containerNumber ? containerNumberCheck(c.containerNumber) : "ok";
    if (check === "not_iso") return { error: `${name}: a container number is 4 letters and 7 digits, like MSKU6119029.` };
    if (check === "check_digit") return { error: `${name}: the last digit does not fit the rest of the number. Compare it with the container.` };
    if (c.containerNumber && containers.findIndex((o) => o.containerNumber === c.containerNumber) !== i) return { error: `${name} is given twice.` };
    if (c.sealNumber.length > SEAL_MAX) return { error: `${name}: keep the seal to ${SEAL_MAX} characters.` };
    for (const [label, kg] of [["tare", c.tareKg], ["VGM", c.vgmKg]] as const)
      if (kg !== null && (!Number.isInteger(kg) || kg < 1 || kg > MAX_KG)) return { error: `${name}: give the ${label} in whole kg, from 1 to 100,000.` };
    if (c.tareKg !== null && c.vgmKg !== null && c.vgmKg <= c.tareKg) return { error: `${name}: the VGM is the container with its cargo, so it is more than the tare.` };
  }
  return { details: { masterBolNumber, bookingNumber, stuffingDate, containers } };
}

/** Why the agent cannot write the details of a sailing at this stage, or null. */
export const boxDetailsClosed = (stage: string): string | null => (stageHasLeft(stage) ? "This box has left, so its details can't be changed here any more. Send us a correction." : null);

type Sealed = Pick<AgentBoxContainer, "containerNumber" | "sealNumber">;

/** What `of` still lacks to be `boxes` containers with a number and a seal each, a seal missing there read from `other`. */
function lacks(boxes: number, of: readonly Sealed[], other: readonly Sealed[]): { noNumber: number; noSeal: string[] } {
  const numbered = of.flatMap((c) => {
    const containerNumber = normalizeContainerNumber(c.containerNumber);
    if (!containerNumber) return [];
    const seal = c.sealNumber.trim() || other.find((o) => normalizeContainerNumber(o.containerNumber) === containerNumber)?.sealNumber.trim();
    return [{ containerNumber, seal }];
  });
  return { noNumber: Math.max(0, boxes - numbered.length), noSeal: numbered.filter((c) => !c.seal).map((c) => c.containerNumber) };
}

/**
 * What the box still lacks before it can be set to Departed (Council Outlay 18, D12 (b)), in words; "" for nothing: every
 * container has a number and a seal, all from the agent or all on the Master Job. Said of the one that lacks less - of two
 * that lack as much, the one with the numbers: a missing number is a missing seal as well.
 */
export function boxLacks(boxes: number, agent: readonly Sealed[], masterJob: readonly Sealed[]): string {
  const [least] = [lacks(boxes, agent, masterJob), lacks(boxes, masterJob, agent)].sort((a, b) => a.noNumber + a.noSeal.length - (b.noNumber + b.noSeal.length) || a.noNumber - b.noNumber);
  const { noNumber, noSeal } = least!;
  return [
    noNumber > 0 ? (boxes === 1 ? "the container number and the seal" : `the number and the seal of ${noNumber} of ${boxes} containers`) : "",
    noSeal.length > 0 ? `the seal of ${noSeal.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" and ");
}
export const departWithoutBoxRefusal = (lacking: string): string | null =>
  lacking ? `This sailing can't be set to Departed yet. Missing: ${lacking}. The handling agent gives it in its portal, or you write it on the Master Job.` : null;

const kg = (n: number) => `${n.toLocaleString("en-US")} kg`;
const containerWords = (c: AgentBoxContainer, i: number): string =>
  [c.containerNumber || `Container ${i + 1}`, c.sealNumber && `seal ${c.sealNumber}`, c.tareKg !== null && `tare ${kg(c.tareKg)}`, c.vgmKg !== null && `VGM ${kg(c.vgmKg)}`].filter(Boolean).join(", ");

/** What the agent changed in the details, for the record: only what is another than before. "" for nothing. */
export function boxDetailsWords(was: AgentBoxDetails | null, now: AgentBoxDetails): string {
  const before = (was?.containers ?? []).map(containerWords);
  const after = now.containers.map(containerWords);
  const value = (label: string, old: string, next: string) => (old === next ? "" : next ? `${label} ${next}` : `${label} taken off`);
  const gone = (was?.containers ?? []).filter((c) => c.containerNumber && !now.containers.some((n) => n.containerNumber === c.containerNumber)).map((c) => `${c.containerNumber} taken off`);
  const parts = [
    ...after.filter((w) => !before.includes(w)),
    ...gone,
    value("stuffed", was?.stuffingDate ? czDay(was.stuffingDate) : "", now.stuffingDate ? czDay(now.stuffingDate) : ""),
    value("Master B/L", was?.masterBolNumber ?? "", now.masterBolNumber),
    value("booking", was?.bookingNumber ?? "", now.bookingNumber),
  ].filter(Boolean);
  return parts.length > 0 ? `Box details: ${parts.join("; ")}` : "";
}

/** What a copy would change on the Master Job, one line each: what it holds ("" for nothing) and what the agent gave. */
export interface BoxCopyChange {
  field: string;
  label: string;
  old: string;
  next: string;
}

/** The writes of a copy, each empty when nothing of it changes. */
export interface BoxCopy {
  changes: BoxCopyChange[];
  fields: { masterBolNumber?: string; bookingNumber?: string };
  /** The Master Job's containers as they become; null when they stay. */
  containers: MasterJobContainerLine[] | null;
  renamed: { from: string; to: string }[];
  /** Tare, VGM and stuffing day, kept in its container plan. `rowId`: the planned container this is; null for one not planned. */
  plan: { rowId: string | null; containerNumber: string; type: string; loadingDay?: string; tareKg?: number; vgmKg?: number }[];
}

/**
 * The agent's details as the Master Job would take them. What the agent left empty changes nothing. A container there under
 * the same number gets the seal. One it does not have is added while it has fewer containers than the sailing - a planned one
 * without a number first - and else corrects the number of one the agent does not name. `boxIds`: the shipments in the box,
 * which go on a new container when it is the only one. `fillOnly`: once the agent corrected the box, what it gave before may be
 * wrong, so only what the Master Job has empty is filled: a value put right there is never written over.
 */
export function boxCopy(
  details: AgentBoxDetails,
  masterJob: { masterBolNumber: string; bookingNumber: string; containers: readonly MasterJobContainerLine[]; plan: readonly PlannedContainer[] },
  sailing: { containerType: string; containerCount: number },
  boxIds: readonly string[],
  fillOnly = false,
): BoxCopy {
  const out: BoxCopy = { changes: [], fields: {}, containers: null, renamed: [], plan: [] };
  const change = (field: string, label: string, old: string, next: string) => out.changes.push({ field, label, old, next });
  const lines = masterJob.containers.map((c) => ({ ...c }));
  const sent = details.containers.filter((c) => c.containerNumber);
  const isSent = (number: string) => sent.some((c) => c.containerNumber === normalizeContainerNumber(number));
  const spare = lines.filter((l) => !isSent(l.containerNumber));
  const unnumbered = masterJob.plan.filter((r) => !r.containerNumber);
  let touched = false;
  /** Whether a value there may take the agent's. */
  const open = (there: string | number | null | undefined) => !fillOnly || !there;

  for (const c of sent) {
    const number: string = c.containerNumber;
    const seal: string = c.sealNumber;
    let line = lines.find((l) => normalizeContainerNumber(l.containerNumber) === number);
    let row = masterJob.plan.find((r) => r.containerNumber === number);
    if (!line) {
      const full = lines.length >= sailing.containerCount;
      if (full && fillOnly) continue;
      const wrong = full ? spare.shift() : undefined;
      if (wrong) {
        change(`container:${number}`, "Container", wrong.containerNumber, number);
        out.renamed.push({ from: wrong.containerNumber, to: number });
        row ??= masterJob.plan.find((r) => r.containerNumber === normalizeContainerNumber(wrong.containerNumber));
        wrong.containerNumber = number;
        line = wrong;
      } else {
        row ??= unnumbered.shift();
        change(`container:${number}`, "Container", "", number);
        line = { containerNumber: number, sealNumber: "", type: row?.type || sailing.containerType, shipmentIds: row && row.shipmentIds.length > 0 ? [...row.shipmentIds] : sailing.containerCount === 1 ? [...boxIds] : [] };
        lines.push(line);
      }
      touched = true;
    }
    if (seal && seal !== line.sealNumber.trim() && open(line.sealNumber.trim())) {
      change(`seal:${number}`, `Seal of ${number}`, line.sealNumber.trim(), seal);
      line.sealNumber = seal;
      touched = true;
    }
    const kept: BoxCopy["plan"][number] = { rowId: row?.id ?? null, containerNumber: number, type: line.type };
    if (c.tareKg !== null && c.tareKg !== (row?.tareKg ?? null) && open(row?.tareKg)) {
      change(`tare:${number}`, `Tare of ${number}`, row?.tareKg ? kg(row.tareKg) : "", kg(c.tareKg));
      kept.tareKg = c.tareKg;
    }
    if (c.vgmKg !== null && c.vgmKg !== (row?.vgmKg ?? null) && open(row?.vgmKg)) {
      change(`vgm:${number}`, `VGM of ${number}`, row?.vgmKg ? kg(row.vgmKg) : "", kg(c.vgmKg));
      kept.vgmKg = c.vgmKg;
    }
    if (details.stuffingDate && details.stuffingDate !== (row?.loadingDay ?? null) && open(row?.loadingDay)) {
      change(`loadingDay:${number}`, `Loading day of ${number}`, row?.loadingDay ? czDay(row.loadingDay) : "", czDay(details.stuffingDate));
      kept.loadingDay = details.stuffingDate;
    }
    if (kept.tareKg !== undefined || kept.vgmKg !== undefined || kept.loadingDay !== undefined || (row && !row.containerNumber)) out.plan.push(kept);
  }
  if (touched) out.containers = lines;

  for (const [field, label] of [["masterBolNumber", "Master B/L"], ["bookingNumber", "Booking"]] as const) {
    const [old, next] = [masterJob[field].trim(), details[field]];
    if (!next || next.toLowerCase() === old.toLowerCase() || !open(old)) continue;
    change(field, label, old, next);
    out.fields[field] = next;
  }
  return out;
}

export function correctionProblem(kind: string, text: string): string | null {
  if (!isCorrectionKind(kind)) return "Pick what the correction is about.";
  if (!text.trim()) return "Say what is different.";
  return text.trim().length > CORRECTION_MAX ? `Keep it to ${CORRECTION_MAX} characters.` : null;
}
export const correctionWords = (kind: string, text: string): string => sentences(isCorrectionKind(kind) && kind !== "other" ? CORRECTION_KINDS[kind] : "Correction", text);
