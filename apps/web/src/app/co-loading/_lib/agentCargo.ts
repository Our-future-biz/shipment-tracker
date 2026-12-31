// What a handling agent measured when cargo came, and what it plans a pick-up and the box by (Council Outlay 18, B5 and B6), in
// words for either side. Pure. The server judges what is sent again (api lib/coLoadingAgentMeasure).

import type { AgentQueueShipment } from "@/hooks/useCoLoadingServices";
import type { interfaces } from "@/lib/api/client";

type Figures = interfaces.MeasuredFigures;
export type MeasuredForm = Figures & { damage: string };

// As exactly as they are kept: rounded, two figures that differ could read the same.
const exact = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });
const said = (f: Figures): string => [f.colli && `${exact(f.colli)} colli`, f.weightKg && `${exact(f.weightKg)} kg`, f.volumeCbm && `${exact(f.volumeCbm)} cbm`].filter(Boolean).join(" · ");

/** "Measured 9 colli · 1,250 kg, declared 10 colli · 1,200 kg - counts in the box": of what is declared, only what was measured too. "" when nothing was. */
export function measuredText(s: Pick<AgentQueueShipment, "colli" | "weightKg" | "volumeCbm" | "measured">): string {
  const m = s.measured;
  if (!m) return "";
  const beside = said({ colli: m.colli && s.colli, weightKg: m.weightKg && s.weightKg, volumeCbm: m.volumeCbm && s.volumeCbm });
  return `Measured ${said(m)}${m.differs ? `, declared ${beside || "nothing"}` : ", as declared"}${m.accepted ? " - accepted for the box" : ""}`;
}

/** "Measured by the agent: declared 10 colli · 1,200 kg · 8 cbm", on a row of the box that counts by what was measured. */
export const countedText = (declared: { colli: number; weightKg: number; volumeCbm: number } | undefined): string => (declared ? `Measured by the agent. Declared: ${said(declared) || "nothing"}` : "");

/** What is said to plan by, beyond the two marks shown on the shipment itself. */
export function planLines(plan: interfaces.AgentCargoPlan | null | undefined, day: (iso: string) => string): { label: string; text: string }[] {
  if (!plan) return [];
  return [
    { label: "Cargo ready", text: plan.readyOn ? day(plan.readyOn) : "" },
    { label: "Contact", text: plan.contact },
    { label: "Pick-up", text: plan.pickup },
    { label: "Order reference", text: plan.orderReference },
    { label: "Pieces", text: plan.pieces.join("; ") },
  ].filter((l) => l.text);
}
