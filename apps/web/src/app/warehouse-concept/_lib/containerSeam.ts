import { normalizeContainerNumber } from "@/lib/container";
import { cleanMrn, mrnProblem } from "../gate-log/_lib/customsMrn";

// Where the box meets the warehouse (Owl Council 2, step 10), as the container screens ask it before
// the server answers: the customs step before an import box is stripped (C7) and the VGM sent from
// the houses' weights (C13 / W7). The server decides (warehouseConcept/services/containerSeam.ts).

export const CUSTOMS_UNLOAD_HOWS = ["officer", "authorised", "cleared"] as const;
export type CustomsUnloadHow = (typeof CUSTOMS_UNLOAD_HOWS)[number];
export const CUSTOMS_UNLOAD_LABEL: Record<CustomsUnloadHow, string> = {
  officer: "A customs officer let us unload",
  authorised: "Authorised consignee — our permit lets us unload",
  cleared: "Cleared at the port — not under customs control",
};

export const UNLOAD_NOTE_MIN = 5;

/** The seal on the door is another than the one on the papers (both known; spaces and hyphens not counted). */
export const sealDiffers = (onPaper: string | null | undefined, arrived: string | null | undefined): boolean => {
  const [a, b] = [normalizeContainerNumber(onPaper), normalizeContainerNumber(arrived)];
  return a !== "" && b !== "" && a !== b;
};

export interface CustomsUnloadDraft {
  how: CustomsUnloadHow | "";
  t1Mrn: string;
  sealArrived: string;
  note: string;
}

/** What is still missing before the customs step can be recorded, or null. */
export function customsUnloadProblem(d: CustomsUnloadDraft, paperSeal: string): string | null {
  if (!d.how) return "Say how customs let the box be unloaded.";
  if (!d.sealArrived.trim()) return 'Record the seal as it arrived on the door ("none" when it came unsealed).';
  const t1 = cleanMrn(d.t1Mrn);
  if (t1) {
    const p = mrnProblem(t1);
    if (p) return p;
  }
  if (sealDiffers(paperSeal, d.sealArrived) && d.note.trim().length < UNLOAD_NOTE_MIN) return `The seal on the door is not the one on the papers (${paperSeal}) — say what customs said about it.`;
  return null;
}

/** "1,062 kg" */
export const kgWords = (kg: number | null | undefined) => (kg === null || kg === undefined ? "—" : `${kg.toLocaleString("en-GB", { maximumFractionDigits: 1 })} kg`);
