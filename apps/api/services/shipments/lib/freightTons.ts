// A shipment's freight tons (W/M), as the web works them out (apps/web/src/lib/freightTons.ts):
// weight and volume from its cargo dimensions when they have any, else what its containers or its
// cargo lines say - the figures the master job shows - else its typed totals, and the greater of tons
// and cbm. A master job's costs are split by it, so both sides must agree.

import { cargoTotals, dimensionVolumePerPiece, type ContainerCargo, type ItemCargo } from "./cargoProjection";

interface DimensionLine {
  pieces: string;
  lengthCm: string;
  widthCm: string;
  heightCm: string;
  weightPerPcKg: string;
  /** m³ of one piece as typed, when the sizes are not all known. */
  volumePerPcM3?: string;
}

const num = (v: string | null | undefined) => parseFloat(v ?? "") || 0;

export function freightTons(
  dimensions: DimensionLine[],
  totals: { totalWeightTons?: string | null; totalVolumeCbm?: string | null },
  containers: readonly ContainerCargo[] = [],
  items: readonly ItemCargo[] = [],
): { tons: number; cbm: number; freightTon: number } {
  let weightKg = 0;
  let volumeCbm = 0;
  for (const d of dimensions) {
    const pieces = num(d.pieces);
    weightKg += pieces * num(d.weightPerPcKg);
    volumeCbm += pieces * dimensionVolumePerPiece(d);
  }
  const lines = cargoTotals(containers, items, []);
  const tons = (weightKg > 0 ? weightKg : lines.grossWeight) / 1000 || num(totals.totalWeightTons);
  const cbm = volumeCbm > 0 ? volumeCbm : lines.volume || num(totals.totalVolumeCbm);
  return { tons, cbm, freightTon: Math.max(tons, cbm) };
}
