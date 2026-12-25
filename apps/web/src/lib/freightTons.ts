import { computeDimensionTotals } from "@/lib/columnConfig";

/** The parts of a shipment its freight tons are worked out from. */
interface FreightSource {
  cargoDimensions?: unknown[] | null;
  totalWeightTons?: string | number | null;
  totalVolumeCbm?: string | number | null;
  containers?: readonly { grossWeight: string; volume: string }[] | null;
  cargoItems?: readonly { grossWeight: string }[] | null;
}

// A figure of a line, read as the server reads it (apps/api/lib/cargoVolume cargoNum).
const figure = (v: string) => parseFloat(v.replace(/[^\d.,-]/g, "").replace(/,/g, ".")) || 0;
const sumOf = (figures: readonly string[]) => figures.reduce((total, v) => total + figure(v), 0);

/**
 * A shipment's weight (tons) and volume (cbm) - from its cargo dimensions when it has them, else what
 * its containers or its cargo lines say, else its typed totals - and its freight tons (W/M): the
 * greater of the two. As the server splits a master job's costs (services/shipments/lib/freightTons).
 */
export function shipmentFreight(s: FreightSource): { tons: number; cbm: number; freightTon: number } {
  const { weightKg, volumeCbm } = computeDimensionTotals(s.cargoDimensions ?? []);
  const linesKg = sumOf((s.containers ?? []).map((c) => c.grossWeight)) || sumOf((s.cargoItems ?? []).map((i) => i.grossWeight));
  const linesCbm = sumOf((s.containers ?? []).map((c) => c.volume));
  const manualTons = parseFloat(String(s.totalWeightTons ?? "")) || 0;
  const manualCbm = parseFloat(String(s.totalVolumeCbm ?? "")) || 0;
  const tons = (weightKg > 0 ? weightKg : linesKg) / 1000 || manualTons;
  const cbm = volumeCbm > 0 ? volumeCbm : linesCbm || manualCbm;
  return { tons, cbm, freightTon: Math.max(tons, cbm) };
}
