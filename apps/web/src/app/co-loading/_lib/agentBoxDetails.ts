// What the handling agent of an import service gives of the box it closed, and its corrections once the box has left (Council
// Outlay 18, step 6). Pure. The server holds the same lists and judges again (api lib/coLoadingAgentBox).

import type { AgentBoxCorrection, AgentBoxDetails } from "@/hooks/useCoLoadingServices";
import { containerCheckDigitOk, isValidContainerNumber } from "@/lib/container";

export const CORRECTION_MAX = 500;
export const CORRECTION_KINDS: Record<AgentBoxCorrection["kind"], string> = {
  seal: "Seal changed",
  container: "Container number",
  weight: "Weight or VGM",
  left_behind: "Cargo left behind",
  documents: "Master B/L or booking",
  other: "Other",
};
export const CORRECTION_OPTIONS = Object.entries(CORRECTION_KINDS).map(([value, label]) => ({ value: value as AgentBoxCorrection["kind"], label }));

type Container = AgentBoxDetails["containers"][number];
const NO_CONTAINER: Container = { containerNumber: "", sealNumber: "", tareKg: null, vgmKg: null };

/** The form: a line per container of the sailing, filled with what was given. More given than the sailing has now stay, to be emptied. */
export function detailsForm(details: AgentBoxDetails | null, containerCount: number): AgentBoxDetails {
  const given = details?.containers ?? [];
  return {
    masterBolNumber: details?.masterBolNumber ?? "",
    bookingNumber: details?.bookingNumber ?? "",
    stuffingDate: details?.stuffingDate ?? null,
    containers: Array.from({ length: Math.max(containerCount, given.length, 1) }, (_, i) => ({ ...(given[i] ?? NO_CONTAINER) })),
  };
}

/** What is wrong with a container's number as typed, or null: said beside it before it is sent. */
export function numberProblem(number: string): string | null {
  if (!isValidContainerNumber(number)) return "4 letters and 7 digits, like MSKU6119029.";
  return containerCheckDigitOk(number) ? null : "The last digit does not fit the rest: compare it with the container.";
}

const kg = (n: number) => `${n.toLocaleString("en-US")} kg`;
/** "MSKU6119029 · seal CZ1234 · tare 2,200 kg · VGM 18,400 kg" */
export const containerLine = (c: { containerNumber: string; sealNumber: string; tareKg?: number | null; vgmKg?: number | null }): string =>
  [c.containerNumber || "No number yet", c.sealNumber ? `seal ${c.sealNumber}` : "no seal yet", c.tareKg ? `tare ${kg(c.tareKg)}` : "", c.vgmKg ? `VGM ${kg(c.vgmKg)}` : ""].filter(Boolean).join(" · ");

/** The corrections as they are read: those that wait first, each group the last sent first. */
export const correctionsInOrder = (corrections: readonly AgentBoxCorrection[]): AgentBoxCorrection[] => [...corrections].sort((a, b) => Number(!!a.doneAt) - Number(!!b.doneAt) || b.sentAt.localeCompare(a.sentAt));
