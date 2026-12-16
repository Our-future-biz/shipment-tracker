// A shipment's declared cargo as its gate record takes it over (on import and on "Refresh from
// shipment"). The shipment holds free text: pieces shown with thousands separators ("1,353") and a
// weight or volume with a decimal comma ("4,2" t). Read here as Shipments reads its declared figures
// (shipments lib/remeasureNotice declaredFigures) and as the web's "Copy from job" does, so the three
// never disagree: the typed Pcs, Total Weight / Total Volume, and when one is empty the totals of the
// job's cargo dimension lines (user council W3: a job declared only in its lines came in as 0 kg /
// 0 cbm). A job with no dimension line falls back to the totals its other lines give (containers,
// cargo items), as the job page shows them. Pure.

import { cargoNum, dimensionVolumePerPiece, type PieceSizes } from "../../../lib/cargoVolume";

export interface CopiedCargo {
  /** Whole pieces: the gate record counts them so. */
  colli: number;
  /** Tonnes to kg, kept to the gram (the column is numeric(12,3)); not rounded to whole kg. */
  weightKg: number;
  /** Kept to the thousandth (the column is numeric(12,3); Shipments holds four decimals). */
  measureCbm: number;
}

type DimensionLine = PieceSizes & { pieces: string; weightPerPcKg: string };

export interface ShipmentCargo {
  pcs?: string | null;
  totalWeightTons?: string | null;
  totalVolumeCbm?: string | null;
  /** The job's cargo dimension lines, as Shipments serves them. */
  cargoDimensions?: readonly DimensionLine[] | null;
  /** The job's computed line totals, shown with thousands separators ("1,850", "7.2"). */
  totalGrossWeightKg?: string | null;
  totalVolumeM3?: string | null;
}

// Kept to the gram / the thousandth, as the columns store them. A value with more decimals never equals the
// stored one, and the shipment follow would write it again on every pass.
const to3 = (n: number) => Math.round(n * 1000) / 1000;
// A computed total is shown with thousands separators, never a decimal comma.
const shownNum = (v: string | null | undefined) => cargoNum((v ?? "").replace(/,/g, ""));

export function copiedCargo(s: ShipmentCargo): CopiedCargo {
  const colli = Math.floor(cargoNum((s.pcs ?? "").replace(/,/g, "")));
  const tons = cargoNum(s.totalWeightTons);
  const cbm = cargoNum(s.totalVolumeCbm);
  const lines = s.cargoDimensions ?? [];
  let linePieces = 0;
  let lineKg = 0;
  let lineCbm = 0;
  for (const l of lines) {
    const pieces = cargoNum(l.pieces);
    linePieces += pieces;
    lineKg += pieces * cargoNum(l.weightPerPcKg);
    lineCbm += pieces * dimensionVolumePerPiece(l);
  }
  const fallbackKg = to3(lineKg > 0 ? lineKg : shownNum(s.totalGrossWeightKg));
  const fallbackCbm = to3(lineCbm > 0 ? lineCbm : shownNum(s.totalVolumeM3));
  return {
    // No Pcs typed: the pieces of the dimension lines, as Shipments' declaredFigures counts them.
    colli: colli > 0 ? colli : Math.max(0, Math.floor(linePieces)),
    weightKg: tons > 0 ? Math.round(tons * 1_000_000) / 1000 : fallbackKg > 0 ? fallbackKg : 0,
    measureCbm: cbm > 0 ? to3(cbm) : fallbackCbm > 0 ? fallbackCbm : 0,
  };
}

// ---- dangerous goods (Owl Council 2, T8) ---------------------------------------------------------
// Dangerous cargo did not travel to the warehouse: the import copied no dangerous mark and no UN
// number, and the gate had a hand-typed field of its own. The shipment's mark is copied on import and
// on "Refresh from shipment": its own tick, or a cargo line that names a UN number or a class - as
// Co-Loading reads it (shipments lib/boxUtilization adrOf).

export interface ShipmentDangerous {
  /** "Yes" / "No" / "" as the shipment holds it. */
  dangerous?: string | null;
  cargoDimensions?: readonly { adrUn?: string | null; adrClass?: string | null }[] | null;
}

export interface CopiedDangerous {
  /** The shipment says the cargo is dangerous: its tick, or a line naming a UN number or a class. */
  dangerous: boolean;
  /** The shipment says something either way: dangerous, or ticked "No". */
  said: boolean;
  /** What its lines name, each once: "UN 1263 · class 3; UN 1993 · class 3"; "" when none is named. */
  unNumber: string;
}

export const UN_NUMBER_MAX = 120;

export function copiedDangerous(s: ShipmentDangerous): CopiedDangerous {
  const tick = (s.dangerous ?? "").trim().toLowerCase();
  const named = (s.cargoDimensions ?? [])
    .map((l) => [l.adrUn?.trim() ? `UN ${l.adrUn.trim()}` : "", l.adrClass?.trim() ? `class ${l.adrClass.trim()}` : ""].filter(Boolean).join(" · "))
    .filter(Boolean);
  const marks = [...new Set(named)];
  const dangerous = tick === "yes" || marks.length > 0;
  return { dangerous, said: dangerous || tick === "no", unNumber: marks.join("; ").slice(0, UN_NUMBER_MAX) };
}

/** A new gate record's mark: dangerous, not dangerous when the shipment says so, else not known yet. */
export const importedDangerous = (d: CopiedDangerous): { dangerousGoods: boolean | null; unNumber: string } => ({ dangerousGoods: d.dangerous ? true : d.said ? false : null, unNumber: d.dangerous ? d.unNumber : "" });

/**
 * What "Refresh from shipment" changes on a gate record that holds `now`, or null: the shipment's
 * mark only ever turns the gate's on (and brings the UN numbers its lines name) - a mark the
 * warehouse set by hand, from the labels on the cargo, is never taken off by a shipment that names
 * nothing.
 */
export function refreshedDangerous(now: { dangerousGoods: boolean | null; unNumber: string }, d: CopiedDangerous): { dangerousGoods: true; unNumber: string } | null {
  if (!d.dangerous) return null;
  const unNumber = d.unNumber || now.unNumber;
  return now.dangerousGoods === true && unNumber === now.unNumber ? null : { dangerousGoods: true, unNumber };
}

/**
 * A release / export MRN the customs follow copied from the shipment (Test Council S5-15): its "by" is
 * "Shipments", or "<who cleared> (Shipments)" (shipmentFollow clearedBy). Such an MRN follows the
 * shipment's when the declaration is lodged again; one a person typed at the gate does not.
 */
export const mrnFromShipment = (by: string | null | undefined): boolean => /(^|\()Shipments\)?$/.test((by ?? "").trim());
