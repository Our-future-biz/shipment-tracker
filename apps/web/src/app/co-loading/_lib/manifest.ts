import type { AgentArrival, AgentBox } from "@/hooks/useCoLoadingServices";
import { isAboard } from "./boxUtilization";

// The manifest and pre-alert of an export box for the agent who unpacks it (Council Outlay 18, B3, B4): every shipment that
// went as one line, with the container and its dates on top. No money, no customer and no job number of ours. Pure.

export interface ManifestLine {
  houseBolNumber: string;
  shipper: string;
  consignee: string;
  colli: number;
  weightKg: number;
  volumeCbm: number;
  dangerous: string;
}

export interface Manifest {
  /** The sailing. */
  title: string;
  madeOn: string;
  facts: [label: string, value: string][];
  lines: ManifestLine[];
  totals: { colli: number; weightKg: number; volumeCbm: number };
}

export const dangerousText = (s: { dangerous: boolean; adr: readonly string[] }): string => (s.adr.length > 0 ? s.adr.join(", ") : s.dangerous ? "Yes" : "");

/** The container facts, labelled; `day` writes a date. A fact nobody gave yet stays, with "": the reader sees that it is missing. */
export const arrivalFacts = (a: AgentArrival, day: (d: string) => string): [string, string][] => [
  ...(a.containers.length > 0 ? a.containers : [{ containerNumber: "", sealNumber: "", type: "" }]).map((c, i): [string, string] => [a.containers.length > 1 ? `Container ${i + 1}` : "Container", [c.containerNumber, c.type, c.sealNumber && `seal ${c.sealNumber}`].filter(Boolean).join(" · ")]),
  ["Master B/L", a.masterBolNumber],
  ["Carrier", a.carrier],
  ["Actual departure", a.actualDeparture ? day(a.actualDeparture) : ""],
  ["Estimated arrival", a.estimatedArrival ? day(a.estimatedArrival) : ""],
  ["Actual arrival", a.actualArrival ? day(a.actualArrival) : ""],
];

/** What went in the box: not what was cancelled or Short-shipped, nor a booking nobody accepted. Other cargo whose papers are not shown is one line without a name. */
export function manifestOf(title: string, box: Pick<AgentBox, "own" | "others">, arrival: AgentArrival, madeOn: string, day: (d: string) => string): Manifest {
  const lines: ManifestLine[] = [
    ...box.own.filter((s) => isAboard({ counted: !s.cancelled, loadState: s.loadState })).map((s) => ({ houseBolNumber: s.houseBolNumber, shipper: s.shipper, consignee: s.consignee, colli: s.colli, weightKg: s.weightKg, volumeCbm: s.volumeCbm, dangerous: dangerousText(s) })),
    ...box.others
      .filter((o) => !o.waiting)
      .map((o) => ({ houseBolNumber: o.named?.houseBolNumber ?? "", shipper: o.named?.shipper ?? "Other cargo", consignee: o.named?.consignee ?? "", colli: o.colli, weightKg: o.weightKg, volumeCbm: o.volumeCbm, dangerous: o.named ? dangerousText(o.named) : "" })),
  ];
  const sum = (of: (l: ManifestLine) => number) => lines.reduce((n, l) => n + of(l), 0);
  return { title, madeOn, facts: arrivalFacts(arrival, day), lines, totals: { colli: sum((l) => l.colli), weightKg: sum((l) => l.weightKg), volumeCbm: sum((l) => l.volumeCbm) } };
}
