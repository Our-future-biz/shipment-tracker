// A sailing's box as the Loading Planner takes it (Council Outlay 14, C1): the cargo lines of its
// counted shipments, each under its job number, so the box is planned piece by piece and its plan
// can be coloured by shipment. Pure: the service reads the sailing and its shipments, this turns
// them into the planner's cargo.
//
// A shipment's Dimensions rows are its lines. A shipment with typed totals only comes in as one line
// with no sizes - a line to finish, never a guessed cube (D18). A cancelled shipment is not in the box,
// nor is a Short-shipped one (owner's decision, 31 Dec 2026).

import type { SailingPlanCargo, SailingPlanLine, SailingPlanShipment } from "../interfaces/interfaces";
import { cargoNum } from "../../../lib/cargoVolume";
import { STACKABLE } from "./cargoProjection";
import { boxFigures, type BoxShipment } from "./boxUtilization";
import { aboard } from "./coLoadingLoadState";

/** The most characters a plan keeps of what it is linked to (the Loading Planner's limit on a reference). */
export const PLAN_REFERENCE_MAX = 60;

// "Stackable" was the wording before "Stackable / Overstowable"; rows written then still carry it.
const STACKABLE_WORDS = [STACKABLE, "Stackable", "Overstowable"];
/** Whole pieces; 0 where the job gives none: the plan then leaves the colli to be filled in, never a guessed 1. */
const piecesOf = (v: string) => Math.max(0, Math.floor(cargoNum(v)));
const yes = (v: string) => v.trim().toLowerCase() === "yes";

/** What a plan linked to the sailing shows: "WEEK 51 · Import from Shanghai", cut to the planner's limit. */
export function sailingReference(sailing: { vessel: string; voyage: string }, serviceName: string): string {
  const name = [sailing.vessel, sailing.voyage].filter(Boolean).join(" ");
  return [name, serviceName.trim()].filter(Boolean).join(" · ").slice(0, PLAN_REFERENCE_MAX);
}

/** What the plan needs of a shipment of the box. */
type PlanShipment = Pick<BoxShipment, "dangerous" | "pcs" | "totalWeightTons" | "cargoDimensions" | "containers" | "freightMode">;

/** One shipment's cargo lines for the planner. */
export function planLinesOf(s: PlanShipment): { lines: SailingPlanLine[]; totalsOnly: boolean } {
  const rows = s.cargoDimensions.filter((d) => cargoNum(d.pieces) > 0 || cargoNum(d.lengthCm) > 0 || cargoNum(d.widthCm) > 0 || cargoNum(d.heightCm) > 0 || cargoNum(d.weightPerPcKg) > 0);
  if (rows.length > 0) {
    return {
      totalsOnly: false,
      lines: rows.map((d) => ({
        packageType: (d.packageType ?? "").trim(),
        pieces: piecesOf(d.pieces),
        lengthCm: cargoNum(d.lengthCm),
        widthCm: cargoNum(d.widthCm),
        heightCm: cargoNum(d.heightCm),
        weightPerPcKg: cargoNum(d.weightPerPcKg),
        stackable: STACKABLE_WORDS.includes(d.stackable),
        // As the shipment's own page has it (web lib/cargo hasAdr): any ADR detail of the row marks it.
        dangerous: yes(s.dangerous) || !!d.adrUn?.trim() || !!d.adrClass?.trim() || !!d.adrPackingGroup || !!d.adrLimitedQuantity,
        // The line's own UN number and class, as its Dimensions row names them: the plan prints them (P11).
        adrUn: (d.adrUn ?? "").trim(),
        adrClass: (d.adrClass ?? "").trim(),
      })),
    };
  }
  // Totals only: its colli and its weight are known, its sizes are not. With no colli, the weight of one piece is not known either.
  // The colli and the weight read as the box reads them (boxFigures): "1,200" is 1 200, not 1.2, and a figure typed nowhere on
  // the shipment is its containers'.
  const figures = boxFigures({ ...s, totalVolumeCbm: null, cargoDimensions: [] });
  const pieces = Math.floor(figures.colli);
  const kg = figures.weightKg;
  return {
    totalsOnly: true,
    lines: [{ packageType: "", pieces, lengthCm: 0, widthCm: 0, heightCm: 0, weightPerPcKg: kg > 0 && pieces > 0 ? Math.round((kg / pieces) * 10) / 10 : 0, stackable: false, dangerous: yes(s.dangerous), adrUn: "", adrClass: "" }],
  };
}

/** The box for the planner: the sailing's containers and the cargo of the shipments in it, by job number. */
export function planCargoOf(
  sailing: { id: string; serviceId: string; vessel: string; voyage: string; containerType: string; containerCount: number },
  serviceName: string,
  shipments: readonly (Pick<BoxShipment, "id" | "jobNumber"> & PlanShipment & { cancelled: boolean; loadState?: string | null })[],
): SailingPlanCargo {
  const counted: SailingPlanShipment[] = shipments
    .filter((s) => aboard({ counted: !s.cancelled, loadState: s.loadState ?? undefined }))
    .map((s) => ({ shipmentId: s.id, jobNumber: s.jobNumber, ...planLinesOf(s) }))
    .sort((a, b) => a.jobNumber.localeCompare(b.jobNumber));
  return { sailingId: sailing.id, serviceId: sailing.serviceId, reference: sailingReference(sailing, serviceName), containerType: sailing.containerType, containerCount: sailing.containerCount, shipments: counted };
}
