import type { interfaces } from "@/lib/api/client";
import type { CargoLine } from "./gauge";

/** A cargo line while it is being typed: a figure not typed yet is null. Sizes in mm. */
export interface DraftLine {
  id: string;
  name: string;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  weightKg: number | null;
  colli: number | null;
  canTurn: boolean;
  stackable: boolean;
  /** Dangerous goods, as the job the line came from says. */
  dg?: boolean;
  /** The shipment the line belongs to in a plan of a sailing's box: its job number. */
  group?: string;
  /** Its UN number and class, and how it is to be lashed. */
  un?: string;
  dgClass?: string;
  lashing?: string;
  /** Pins: the end of the container it stands at, and the container number it shares with other lines (1 to 9). */
  pinEnd?: "front" | "doors";
  pinBox?: number;
  /** The weight a piece of it carries on top, in kg: other cargo may then stand on it. */
  topLoadKg?: number;
}

/** The most a plan holds; the server refuses more. */
export const MAX_LINES = 200;
export const MAX_COLLI = 2000;
/** The largest size and weight of one piece, as the server has them: 100 m and 1,000 t. */
export const MAX_SIZE_MM = 100_000;
export const MAX_WEIGHT_KG = 1_000_000;

export const newDraftLine = (id: string): DraftLine => ({
  id,
  name: "",
  lengthMm: null,
  widthMm: null,
  heightMm: null,
  weightKg: null,
  colli: 1,
  canTurn: true,
  stackable: false,
});

/** A line nothing was typed into yet: it is neither planned nor saved, and nobody is asked to finish it. */
export const isBlank = (line: DraftLine): boolean =>
  !line.name.trim() && line.lengthMm === null && line.widthMm === null && line.heightMm === null && line.weightKg === null;

const positive = (value: number | null): value is number => value !== null && value > 0;

/** The line as the planner and the API take it, or null while a figure is missing. */
export function completeLine(line: DraftLine): CargoLine | null {
  const { lengthMm, widthMm, heightMm, weightKg, colli } = line;
  if (!positive(lengthMm) || !positive(widthMm) || !positive(heightMm) || !positive(weightKg) || !positive(colli)) return null;
  return { id: line.id, name: line.name.trim(), lengthMm, widthMm, heightMm, weightKg, colli, canTurn: line.canTurn, stackable: line.stackable, ...(line.dg ? { dg: true } : {}), ...(line.group ? { group: line.group } : {}), ...(line.un ? { un: line.un } : {}), ...(line.dgClass ? { dgClass: line.dgClass } : {}), ...(line.lashing?.trim() ? { lashing: line.lashing.trim() } : {}), ...(line.pinEnd ? { pinEnd: line.pinEnd } : {}), ...(line.pinBox ? { pinBox: line.pinBox } : {}), ...(line.topLoadKg && line.topLoadKg > 0 ? { topLoadKg: line.topLoadKg } : {}) };
}

/** The figures a typed line still lacks, in the cargo table's words; none for a complete or a blank line. */
export function missingFigures(line: DraftLine): string[] {
  if (isBlank(line)) return [];
  const figures: [string, number | null][] = [["length", line.lengthMm], ["width", line.widthMm], ["height", line.heightMm], ["weight", line.weightKg], ["colli", line.colli]];
  return figures.filter(([, value]) => !positive(value)).map(([label]) => label);
}

/**
 * What is wrong with a line's figures that are larger than a plan takes, in a sentence as the server
 * words it ("the length must be between 1 mm and 100 m"); null when none is. A figure not typed yet
 * is missingFigures' matter.
 */
export function figureLimitProblem(line: Pick<DraftLine, "lengthMm" | "widthMm" | "heightMm" | "weightKg">): string | null {
  const sizes: [string, number | null][] = [["length", line.lengthMm], ["width", line.widthMm], ["height", line.heightMm]];
  const tooLong = sizes.find(([, value]) => value !== null && value > MAX_SIZE_MM);
  if (tooLong) return `the ${tooLong[0]} must be between 1 mm and 100 m`;
  if (line.weightKg !== null && line.weightKg > MAX_WEIGHT_KG) return "the weight must be more than 0 and at most 1,000 t";
  return null;
}

/** How many typed lines are not planned yet, because a figure is missing. */
export const unplannedCount = (drafts: DraftLine[]): number => drafts.filter((draft) => missingFigures(draft).length > 0).length;

/** Why this cargo is too much for one plan, or null. Checked before planning, so the page never works on it. */
export function limitProblem(cargo: CargoLine[]): string | null {
  const colli = cargo.reduce((total, line) => total + line.colli, 0);
  if (cargo.length > MAX_LINES) return `A plan holds at most ${MAX_LINES} cargo lines; this one has ${cargo.length}. Split the cargo over several plans.`;
  if (colli > MAX_COLLI) {
    return `A plan holds at most ${MAX_COLLI.toLocaleString("en-US")} colli; this cargo has ${colli.toLocaleString("en-US")}. Plan it by pallet, or split it over several plans.`;
  }
  return null;
}

/** The job a plan is linked to. */
export interface JobLink {
  kind: interfaces.PlanLinkKind;
  id: string;
  ref: string;
}

/**
 * What of a plan is saved, as one string: two of them differ exactly when there is something to
 * save. The fields are written out in a fixed order with trimmed names, because the server returns
 * a line's fields in its own order and trims its name. A line's id is left out: the same cargo
 * taken from the job again is no change. So is the order the equipment was nominated in: the plan
 * is the same.
 */
export function planFingerprint(name: string, drafts: DraftLine[], nominated: string[] | null, link: JobLink | null, note = ""): string {
  const lines = drafts
    .filter((line) => !isBlank(line))
    .map((l) => [l.name.trim(), l.lengthMm, l.widthMm, l.heightMm, l.weightKg, l.colli, l.canTurn, l.stackable, l.dg === true, l.group ?? "", l.un ?? "", l.dgClass ?? "", (l.lashing ?? "").trim(), l.pinEnd ?? "", l.pinBox ?? 0, l.topLoadKg ?? 0]);
  return JSON.stringify([name.trim(), lines, nominated && [...nominated].sort(), link?.kind ?? null, link?.id ?? null, note.trim()]);
}

/** The lines the plan is worked out from: the complete ones. */
export const cargoLinesOf = (drafts: DraftLine[]): CargoLine[] => drafts.flatMap((draft) => completeLine(draft) ?? []);

/** The name a line goes by on screen: its own, or its number in the list. */
export const lineLabel = (line: { name: string }, index: number): string => line.name.trim() || `Line ${index + 1}`;

/**
 * Why the plan cannot be saved as it stands, or null. Blank lines are simply left out, but counted:
 * a line without a name is called by its number in the cargo table.
 */
export function saveProblem(name: string, drafts: DraftLine[]): string | null {
  if (!name.trim()) return "Give the plan a name before saving.";
  for (const [index, draft] of drafts.entries()) {
    if (isBlank(draft)) continue;
    const label = `"${lineLabel(draft, index)}"`;
    const tooLarge = figureLimitProblem(draft);
    if (tooLarge) return `${label}: ${tooLarge}.`;
    if (completeLine(draft) === null) return `${label} is not complete: fill in its length, width, height, weight and colli.`;
  }
  return limitProblem(cargoLinesOf(drafts));
}

export const draftsOf = (lines: interfaces.PlanCargoLine[]): DraftLine[] => lines.map((line) => ({ ...line }));

/** The number a cargo line goes by on every drawing and table: its row in the cargo table, from 1. */
export const lineNumbers = (drafts: { id: string }[]): Map<string, number> => new Map(drafts.map((draft, index) => [draft.id, index + 1]));
