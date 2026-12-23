import type { interfaces, lib } from "@/lib/api/client";
import { isUuid } from "@/lib/uuid";
import { draftsOf, missingFigures, unplannedCount, type DraftLine, type JobLink } from "./cargoForm";
import { NAME_MAX } from "./cargoTools";
import { JOB_KIND_LABEL, linesFromShipment, sameJobNumber } from "./jobCargo";
import { isReadLineComplete } from "./readCargo";
import { DIM_UNITS, type DimUnit } from "./units";

// The planner page's own decisions, kept out of its components so they are tested.

// The unit a user last typed sizes in is kept in their browser: a convenience, so the page works without it.
const UNIT_KEY = "loading-planner-unit";

/** The remembered unit, or mm when none (or something else) is stored, or the browser keeps nothing. */
export function rememberedUnit(): DimUnit {
  try {
    const unit = window.localStorage.getItem(UNIT_KEY);
    return DIM_UNITS.find((u) => u === unit) ?? "mm";
  } catch {
    return "mm";
  }
}

export function rememberUnit(unit: DimUnit): void {
  try {
    window.localStorage.setItem(UNIT_KEY, unit);
  } catch {
    // Private windows and blocked storage: the unit is simply not remembered.
  }
}

/** The job a saved plan is linked to, or null for a what-if plan. */
export const linkOf = (plan: interfaces.LoadingPlanItem | null): JobLink | null =>
  plan?.linkKind && plan.linkId ? { kind: plan.linkKind, id: plan.linkId, ref: plan.linkRef } : null;

/**
 * The link on screen once a save comes back. The server names the job as it is called now, so its
 * reference is taken while the link is the one that was sent; a link the user changed while the
 * save was on its way (unlinked, or linked to another job) stays as they left it, still unsaved.
 */
export function linkAfterSave(onScreen: JobLink | null, saved: interfaces.LoadingPlanItem): JobLink | null {
  const stored = linkOf(saved);
  return onScreen && stored && onScreen.kind === stored.kind && onScreen.id === stored.id ? stored : onScreen;
}

/**
 * What to do with the plan as the server has it now: nothing while it is the version on screen
 * (or an older one), take it over at once while nothing here is unsaved, or else offer it and let
 * the user choose. The same version may still tell something new of its job - deleted since, or
 * called by another name - which is no save of the plan: "link" takes over that alone.
 */
export function newerVersionStep(server: interfaces.LoadingPlanItem | null, onScreen: interfaces.LoadingPlanItem | null, dirty: boolean): "adopt" | "offer" | "link" | null {
  if (!server || !onScreen || server.updatedAt < onScreen.updatedAt) return null;
  if (server.updatedAt === onScreen.updatedAt) return server.linkGone !== onScreen.linkGone || server.linkRef !== onScreen.linkRef ? "link" : null;
  return dirty ? "offer" : "adopt";
}

/** What the planner page edits of a plan. */
export interface PlanDraft {
  name: string;
  lines: DraftLine[];
  nominated: string[] | null;
  note: string;
  link: JobLink | null;
}

/**
 * The lines of a sailing's box under the job numbers their shipments carry now: a number changes its
 * letters with the Freight Mode after the plan was saved (LP30-2596). No change of the plan's own.
 */
function underNumbersNow(lines: DraftLine[], shipments: readonly { jobNumber: string }[] = []): DraftLine[] {
  return lines.map((line) => {
    const was = line.group;
    const now = was && shipments.find((s) => s.jobNumber && sameJobNumber(s.jobNumber, was))?.jobNumber;
    if (!was || !now || now === was) return line;
    return { ...line, group: now, name: line.name.startsWith(`${was} · `) ? `${now}${line.name.slice(was.length)}`.slice(0, NAME_MAX) : line.name };
  });
}

export const planDraftOf = (plan: interfaces.LoadingPlanItem): PlanDraft => ({
  name: plan.name,
  lines: underNumbersNow(draftsOf(plan.lines), plan.jobCargo?.sailing?.shipments),
  nominated: plan.nominated,
  note: plan.note ?? "",
  link: linkOf(plan),
});

// A plan saved for the first time, or as a copy, opens on a page of its own. What was typed while it
// was being saved is not in it: it goes along to that page, unsaved (LP30-0114, LP30-0186).
let carried: { planId: string; updatedAt: string; draft: PlanDraft } | null = null;

export function carryDraft(plan: Pick<interfaces.LoadingPlanItem, "id" | "updatedAt">, draft: PlanDraft): void {
  carried = { planId: plan.id, updatedAt: plan.updatedAt, draft };
}

/** The draft carried to this very version of a plan, or null. */
export const carriedDraft = (plan: interfaces.LoadingPlanItem): PlanDraft | null =>
  carried?.planId === plan.id && carried.updatedAt === plan.updatedAt ? { ...carried.draft, link: linkAfterSave(carried.draft.link, plan) } : null;

/** What a plan's page opens with: the draft carried to it, else the plan as saved. */
export const openingDraft = (plan: interfaces.LoadingPlanItem): PlanDraft => carriedDraft(plan) ?? planDraftOf(plan);

/** Once the page is open: opened again later, it shows the plan as saved. */
export const forgetCarriedDraft = (): void => {
  carried = null;
};

/** What a job is called inside a sentence: "shipment CZ00000124". Its own name keeps its letters. */
export const jobInSentence = (kind: interfaces.PlanLinkKind, ref: string): string => `${JOB_KIND_LABEL[kind].toLowerCase()} ${ref}`.trim();

/** That a job's cargo lines came without all their figures, and which: "1 of 2 cargo lines of shipment CZ00000124 has no weight or colli yet. …" */
export function unfinishedJobWords(lines: readonly DraftLine[], kind: interfaces.PlanLinkKind, ref: string): string {
  const job = jobInSentence(kind, ref);
  const total = lines.length;
  const unfinished = unplannedCount([...lines]);
  const missing = new Set(lines.flatMap(missingFigures));
  const what = [["length", "width", "height"].some((size) => missing.has(size)) ? "sizes" : "", missing.has("weight") ? "weight" : "", missing.has("colli") ? "colli" : ""].filter(Boolean).join(", ").replace(/, ([^,]*)$/, " or $1");
  const which = total === 1 ? `The cargo line of ${job}` : `${unfinished} of ${total} cargo lines of ${job}`;
  return unfinished === 1 ? `${which} has no ${what} yet. Fill in what is missing to plan it.` : `${which} have no ${what} yet. Fill in what is missing to plan them.`;
}

/** The job as the PDF names it beside the plan's name; "" when the plan is named after it already. */
export function pdfJobName(planName: string, link: JobLink | null): string {
  const job = link ? `${JOB_KIND_LABEL[link.kind]} ${link.ref}` : "";
  return planName.trim() === job ? "" : job;
}

/**
 * Whether a quote is known not to take a plan's containers: the letters of its reference say another
 * Freight Mode than Sea FCL, or the server said so (`takesContainers`, false for a closed one too).
 * A reference without letters says nothing.
 */
export const quoteTakesNoContainers = (ref: string, takesContainers?: boolean): boolean =>
  takesContainers === false || /^QCZ(?:AIR|LCL|BB|RAIL|ROAD)\d/i.test(ref.trim());

/** The Co-Loading sailings a plan can be linked to, by id: those still to come, then those on the water. */
export function sailingOptions(board: Pick<interfaces.CoLoadingBoard, "sailings" | "onTheWater"> | null): { value: string; label: string }[] {
  const label = (s: interfaces.CoLoadingBoardSailing) =>
    [`${s.vessel} ${s.voyage}`.trim(), s.serviceLabel, [s.pol, s.pod].filter(Boolean).join(" → "), `${s.containerCount} × ${s.containerType}`].filter(Boolean).join(" · ");
  return board ? [...board.sailings, ...board.onTheWater].map((s) => ({ value: s.id, label: label(s) })) : [];
}

/** A quote's reference as typed, in the capitals it is kept in; other text as it is. */
export const quoteReferenceTyped = (text: string): string => {
  const ref = text.trim();
  return /^qcz/i.test(ref) ? ref.toUpperCase() : ref;
};

/** A line read from a document whose name and figures are already in the plan: most likely the same document read twice. */
export const alreadyInPlan = (line: lib.CargoLineRead, plan: DraftLine[]): boolean =>
  isReadLineComplete(line) &&
  plan.some(
    (have) =>
      have.name.trim().toLowerCase() === line.name.trim().toLowerCase() &&
      have.lengthMm === line.lengthMm &&
      have.widthMm === line.widthMm &&
      have.heightMm === line.heightMm &&
      have.weightKg === line.weightKg &&
      have.colli === line.colli,
  );

/** How a shipment is looked up: by its id (a page that has it), or by the job number the user typed. */
export const shipmentLookup = (key: string): { id: string } | { jobNumber: string } => (isUuid(key) ? { id: key } : { jobNumber: key.trim() });

/**
 * The shipment that carries the job number, among those the list's search found by its digits: the
 * same number must come back, whatever letters it carries now (CZ00000053 is CZLCL00000053 once its
 * Freight Mode is set).
 */
export const shipmentWithJobNumber = <T extends { jobNumber?: string | null }>(found: T[], jobNumber: string): T | undefined =>
  found.find((s) => sameJobNumber(s.jobNumber ?? "", jobNumber));

/**
 * A shipment's cargo as planner lines: the Dimensions rows of its Cargo Details, or, while it has
 * none yet, the dimensions booked with its quote. All of it is dangerous goods when the shipment is
 * marked "Dangerous".
 */
export function shipmentLines(
  shipment: { cargoDimensions?: interfaces.CargoDimensionLine[] | null; bookedDimensions?: interfaces.CargoDimensionLine[] | null; dangerous?: string | null },
  newId: () => string,
): DraftLine[] {
  const dangerous = shipment.dangerous?.trim().toLowerCase() === "yes";
  const own = linesFromShipment(shipment.cargoDimensions, newId, dangerous);
  return own.length > 0 ? own : linesFromShipment(shipment.bookedDimensions, newId, dangerous);
}
