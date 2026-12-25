import { normalizeContainerNumber } from "@/lib/container";
import { cleanMrn, mrnProblem } from "../gate-log/_lib/customsMrn";

// Where the box meets the warehouse (Owl Council 2, step 10), as the container screens ask it before
// the server answers: the customs step before an import box is stripped (C7) and the VGM sent from
// the houses' weights (C13 / W7). The server decides (warehouse/services/containerSeam.ts).

export const CUSTOMS_UNLOAD_HOWS = ["officer", "authorised", "cleared"] as const;
export type CustomsUnloadHow = (typeof CUSTOMS_UNLOAD_HOWS)[number];
export const isCustomsUnloadHow = (v: unknown): v is CustomsUnloadHow => CUSTOMS_UNLOAD_HOWS.includes(v as CustomsUnloadHow);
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
  // The papers seal is not named (Test Council S5-03: the door seal is asked blind - a seal shown beside the field invites copying it).
  if (sealDiffers(paperSeal, d.sealArrived) && d.note.trim().length < UNLOAD_NOTE_MIN) return "The seal on the door is not the one on the papers — say what customs said about it.";
  return null;
}

/** The customs step as it is sent, from a draft with nothing missing (customsUnloadProblem); null while `how` is not said. */
export function customsUnloadRequest(d: CustomsUnloadDraft): { how: CustomsUnloadHow; sealArrived: string; t1Mrn?: string; note?: string } | null {
  if (!d.how) return null;
  const t1Mrn = d.t1Mrn.trim();
  const note = d.note.trim();
  return { how: d.how, sealArrived: d.sealArrived.trim(), ...(t1Mrn ? { t1Mrn } : {}), ...(note ? { note } : {}) };
}

/**
 * The seal on the papers the door seal will be judged against when the customs step is recorded (S5-03):
 * for a box made from a Master Job, its line's seal as the desk holds it now, when it names one; else the
 * container's own. The server reads the same (container.service recordCustomsUnload). Once the stripping has started
 * that step is over, and the container's own counts: a manager corrects it there.
 */
export const papersSealNow = (c: { seal: string; strippingStartedAt?: string | null; fromMasterJob?: { line: { sealNumber: string } | null } | null }): string =>
  (!c.strippingStartedAt && c.fromMasterJob?.line?.sealNumber?.trim()) || c.seal;

/**
 * The seal a screen may name for a box, or null while it must not be shown (Test Council S5-03). The door seal of
 * an import box is read blind at the customs step - a papers seal shown anywhere near invites copying it - so until
 * that step is recorded (or the stripping started without one, as older boxes did) no screen names the papers seal:
 * not the header, the Containers list, floor mode, nor the master job's line. Then it is the papers seal as it is
 * now (papersSealNow). An export box's seal is the one recorded at its close.
 */
export function sealShown(c: {
  direction: string;
  seal: string;
  strippingStartedAt: string | null;
  customs: { unload: unknown };
  fromMasterJob?: { line: { sealNumber: string } | null } | null;
}): string | null {
  if (c.direction === "Loading") return c.seal;
  if (!c.customs.unload && !c.strippingStartedAt) return null;
  return papersSealNow(c);
}

/**
 * How the box's seal stands against its Master Job's line, for the page's header.
 * - `sent`: the line holds the seal of the close, sent there (or the line could not be read to say otherwise).
 * - `line`: the seal the line names instead ("" when it names none); null when there is nothing to say - the same
 *   seal, an export box not closed yet, or an import box whose papers seal must not be shown (sealShown).
 * - `offer`: the seal of a closed export box is not on the line: offered to be sent (again).
 */
export function masterSealState(
  c: Parameters<typeof sealShown>[0] & { closedAt: string | null; masterSealSent: string; fromMasterJob?: { line: { sealNumber: string } | null; now?: object | null } | null },
): { sent: boolean; line: string | null; offer: boolean } {
  const nothing = { sent: false, line: null, offer: false };
  if (!c.fromMasterJob) return nothing;
  const onLine = c.fromMasterJob.line?.sealNumber.trim() ?? null;
  const own = c.seal.trim();
  const same = onLine !== null && normalizeContainerNumber(onLine) === normalizeContainerNumber(own);
  if (c.direction !== "Loading") return { ...nothing, line: onLine && !same && sealShown(c) !== null ? onLine : null };
  if (!c.closedAt || !own) return nothing;
  const wasSent = c.masterSealSent === own;
  // The master job was read and does not list the container: its seal is on no line there.
  if (onLine === null) return { sent: wasSent && !c.fromMasterJob.now, line: null, offer: !wasSent };
  return { sent: wasSent && same, line: same ? null : onLine, offer: !wasSent || !same };
}

/**
 * A line of the container's history as the page may show it: while the papers seal must not be seen (sealShown null),
 * a line that names it is said without it. What the seal was is in the history again once the customs step is recorded.
 */
export function eventShown<E extends { kind: string; label: string; detail?: string }>(e: E, hidden: boolean): E {
  if (!hidden) return e;
  if (e.kind === "papersSealChanged") {
    const reason = /reason: (.*)$/.exec(e.detail ?? "")?.[1];
    return { ...e, label: "Seal on the papers changed", detail: `The seal is shown once the customs step is recorded${reason ? ` · reason: ${reason}` : ""}` };
  }
  if (e.kind === "customsUnload") return { ...e, label: e.label.replace(/ \(papers: [^)]*\)/, "") };
  return e;
}

/** A Master Job's Trade Direction says whether its container is unloaded or loaded here; any other (Domestic, none) is asked (the server's directionForTrade). */
export const directionKnown = (tradeDirection: string): boolean => /import|export/i.test(tradeDirection);

/** Of what holds the gate-out, something only customs changes: the warehouse's copy may be minutes old, and the gate-out reads it again. */
export const waitsForCustoms = (issues: readonly string[]): boolean => issues.some((i) => /\bMRN\b|not cleared/i.test(i));

/**
 * The same for the box a gate record is a house of, which carries no customs step: an import box's seal once this
 * house was tallied (the stripping began, so customs let the box be unloaded) or the box has gone out.
 */
export const houseBoxSealShown = (c: { direction: string; seal: string; tallyOutcome: string; gateOutAt: string | null }): string | null =>
  c.direction === "Loading" || !!c.tallyOutcome || !!c.gateOutAt ? c.seal : null;

/**
 * What the screen says when the close's seal did not reach the master job: the server's own sentence ("The seal
 * was not sent to the master job: <why> — <what to do>."). What it says to do is the office's work (the container
 * page, the master job, the shipments), so a warehouse hand on the phone is told to pass it on.
 */
export const sealNoticeWords = (notice: string, hand: boolean): string => (hand ? `${notice.trim()} Tell the office.` : notice.trim());

/** "1,062 kg" */
export const kgWords = (kg: number | null | undefined) => (kg === null || kg === undefined ? "—" : `${kg.toLocaleString("en-GB", { maximumFractionDigits: 1 })} kg`);

/** A house's customs issue as a line of its own ("not cleared for export (…)" -> "Not cleared …"). */
export const issueSentence = (issue: string): string => issue.charAt(0).toUpperCase() + issue.slice(1);

/** The server's refusal of a close or a gate-out asks a manager for the reason (api services/containerSeam gateOutRefusal, closeRefusal). */
export const asksForReason = (refusal: string): boolean => /give the reason/i.test(refusal);

/**
 * What the close / gate-out dialog shows a manager who gives the reason, sent with it: the last refusal that asks for
 * the reason, as it names every issue the server found, else the page's own list (a lost connection names none). An issue
 * found since is refused once more (server's allSeen).
 */
export const issuesShown = (issues: readonly string[], refused: string): string[] => (asksForReason(refused) ? [refused] : [...issues]);
