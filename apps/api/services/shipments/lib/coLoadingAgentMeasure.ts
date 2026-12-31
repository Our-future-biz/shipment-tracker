import type { AgentMeasured, MeasuredFigures } from "../interfaces/interfaces";
import { NOTE_MAX } from "./coLoadingAgentRecord";

// What a handling agent counted and measured when cargo came to its warehouse (Council Outlay 18, B5; owner's answers, 31 Dec
// 2026): totals of the shipment, each one if it has it, and what is damaged. It changes nothing on the shipment. Accepted by one of
// our people it is recorded there, and the shipment counts by it in its box; Cargo Details, papers and money stay as declared. Pure.

const COLLI_MAX = 100_000;
const WEIGHT_MAX = 1_000_000;
const VOLUME_MAX = 10_000;

export interface Declared {
  colli: number;
  weightKg: number;
  volumeCbm: number;
}
const KEYS = ["colli", "weightKg", "volumeCbm"] as const;
const DECIMALS = { colli: 0, weightKg: 1, volumeCbm: 3 } as const;
const UNIT = { colli: "colli", weightKg: "kg", volumeCbm: "cbm" } as const;
const round = (n: number, key: (typeof KEYS)[number]) => Math.round(n * 10 ** DECIMALS[key]) / 10 ** DECIMALS[key];
const words = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });

/** What the agent sent, ready to keep - `figures` null when it gave none - or why not. */
export function checkMeasured(input: MeasuredFigures & { damage: string }): { figures: MeasuredFigures | null; damage: string } | { error: string } {
  const damage = input.damage.trim();
  if (damage.length > NOTE_MAX) return { error: `Keep what is damaged to ${NOTE_MAX} characters.` };
  const { colli } = input;
  if (colli !== null && (!Number.isInteger(colli) || colli < 1 || colli > COLLI_MAX)) return { error: "Give the counted colli as a whole number, 1 or more, or leave it empty." };
  const weightKg = input.weightKg === null ? null : round(input.weightKg, "weightKg");
  const volumeCbm = input.volumeCbm === null ? null : round(input.volumeCbm, "volumeCbm");
  if (weightKg !== null && !(weightKg > 0 && weightKg <= WEIGHT_MAX)) return { error: "Give the measured weight in kg, above 0, or leave it empty." };
  if (volumeCbm !== null && !(volumeCbm > 0 && volumeCbm <= VOLUME_MAX)) return { error: "Give the measured volume in cbm, above 0, or leave it empty." };
  const none = colli === null && weightKg === null && volumeCbm === null;
  return { figures: none ? null : { colli, weightKg, volumeCbm }, damage };
}

export const sameFigures = (a: MeasuredFigures | null, b: MeasuredFigures | null): boolean => (a === null || b === null ? a === b : KEYS.every((k) => a[k] === b[k]));

/** Whether a measured figure is another than the declared one, as both are shown. One the shipment does not have differs too. */
export const measuredDiffers = (m: MeasuredFigures, declared: Declared): boolean => KEYS.some((k) => m[k] !== null && m[k] !== round(declared[k], k));

/** "Measured 9 colli (declared 10), 1,250 kg (as declared), 8.2 cbm (not declared)": only what was measured. */
export function measuredWords(m: MeasuredFigures, declared: Declared): string {
  const parts = KEYS.flatMap((k) => {
    const own = m[k];
    if (own === null) return [];
    const said = round(declared[k], k);
    return [`${words(own)} ${UNIT[k]} (${said > 0 ? (own === said ? "as declared" : `declared ${words(said)}`) : "not declared"})`];
  });
  return `Measured ${parts.join(", ")}`;
}

/** What a shipment counts in its box: the accepted figures, and the declared one where none was measured. */
export const countedAs = <T extends Declared>(declared: T, accepted: MeasuredFigures | null | undefined): T =>
  accepted ? { ...declared, colli: accepted.colli ?? declared.colli, weightKg: accepted.weightKg ?? declared.weightKg, volumeCbm: accepted.volumeCbm ?? declared.volumeCbm } : declared;

/** What was measured, as both sides see it beside the shipment; null when nothing was. Figures accepted before count until the newer ones are, so those are to be accepted even when they are as declared. */
export function measuredItem(row: { measured: MeasuredFigures | null; measuredAt: Date | null; accepted: MeasuredFigures | null }, declared: Declared): AgentMeasured | null {
  const { measured, measuredAt, accepted } = row;
  if (!measured || !measuredAt) return null;
  const differs = measuredDiffers(measured, declared);
  const same = sameFigures(measured, accepted);
  return { ...measured, at: measuredAt.toISOString(), differs, accepted: same, toAccept: !same && (differs || accepted !== null) };
}
