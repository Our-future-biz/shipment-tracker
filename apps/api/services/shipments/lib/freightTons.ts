// A shipment's freight tons (W/M), as the web works them out (apps/web/src/lib/freightTons.ts):
// weight and volume from its cargo dimensions when they have any, else what its containers or its
// cargo lines say - the figures the master job shows - else its typed totals, and the greater of tons
// and cbm. A master job's costs are split by it (an air one's by splitTons), so both sides must agree.

import { chargeableKg } from "../../../lib/cargoVolume";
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

/**
 * What a shipment weighs in the split of its master job's costs, in tonnes: its W/M - and on an air master job its
 * chargeable weight, which is what the airline charges by (Council Outlay 17, D4): 10 m³ of air cargo weigh 1.667 t
 * there, not 10. To 0.1 kg, as the shipment shows it.
 */
export const splitTons = (freight: { tons: number; cbm: number; freightTon: number }, byAir: boolean): number =>
  byAir ? chargeableKg(freight.tons * 1000, freight.cbm) / 1000 : freight.freightTon;
