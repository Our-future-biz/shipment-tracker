import { isPlainObject } from "./quoteDocument.utils";
import { WAREHOUSE_PAIR_ID } from "./warehouseInquiry.utils";

// What a Sea LCL quote keeps that its cargo no longer bears: the heavy-pieces answer and its surcharge
// once the shipment weighs under 2 t, and the reason for leaving out the Overweight surcharge once the
// quote is not overweight. The Sales page takes them off as the Cargo step is left or the status
// changes (twins of the web's sales/_lib/heavyPieces.ts staleHeavyPieces and overweight.ts
// staleOverweightReason); the server does it as the status changes, so a quote saved through the API
// or another client goes on the same way. Not on every save: an autosave while a weight is typed over
// passes figures under 2 t on the way. Pure.

/** The weight under which a Sea LCL shipment has no piece of 2 t or more, kg (the web's HEAVY_SHIPMENT_KG). */
export const HEAVY_SHIPMENT_KG = 2000;
/** The pricing lines of the heavy-pieces surcharge carry this pair id (the web's HEAVY_PAIR_ID). */
export const HEAVY_PAIR_ID = "heavy-pieces";
/** The weight over which a Sea LCL shipment can be overweight, kg; and the cbm per ton under which it is. */
export const OVERWEIGHT_KG = 2000;
export const OVERWEIGHT_RATIO = 2.2;

const num = (v: unknown) => Number(v) || 0;
const objects = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isPlainObject) : []);

/**
 * The shipment's gross weight in kg and its cbm per ton, as the Sales page works them out (the web's
 * computeCargo): the container lines' weight, else the package lines', else the typed weight; the
 * package lines' volume, else the typed one. No ratio until both are known.
 */
export function cargoWeight(data: Record<string, unknown>): { grossWeight: number; weightRatio: number | null } {
  const packages = objects(data.packages);
  const containersWeight = objects(data.containers).reduce((s, c) => s + num(c.qty) * num(c.weight), 0);
  const packagesWeight = packages.reduce((s, p) => s + num(p.qty) * num(p.weight), 0);
  const linesWeight = containersWeight > 0 ? containersWeight : packagesWeight;
  const linesCcm = packages.reduce((s, p) => s + num(p.qty) * num(p.length) * num(p.width) * num(p.height), 0);
  const grossWeight = linesWeight > 0 ? linesWeight : num(data.weight);
  const cbm = linesCcm > 0 ? linesCcm / 1_000_000 : num(data.cbm);
  return {
    grossWeight: Math.round(grossWeight * 100) / 100,
    weightRatio: grossWeight > 0 && cbm > 0 ? Math.round((cbm / (grossWeight / 1000)) * 100) / 100 : null,
  };
}

/** Whether the quote is charged an Overweight surcharge: Sea LCL, over 2 t, under 2.2 cbm/t (the web's isOverweight). */
export function isOverweight(data: Record<string, unknown>): boolean {
  if (data.serviceType !== "Sea LCL") return false;
  const { grossWeight, weightRatio } = cargoWeight(data);
  return grossWeight > OVERWEIGHT_KG && weightRatio !== null && weightRatio < OVERWEIGHT_RATIO;
}

// The lines without the heavy-pieces surcharge and the warehouse's fee: no piece of 2 t is left to
// charge for, and none of 12.5 t (the web's withHeavyPieces with no piece over 2 t).
const withoutHeavyLines = (v: unknown): unknown[] =>
  Array.isArray(v) ? v.filter((l) => !(isPlainObject(l) && (l.pairId === HEAVY_PAIR_ID || l.pairId === WAREHOUSE_PAIR_ID))) : [];

/** Document keys to write (`set`) and to remove (`drop`). */
export interface StaleCargo {
  set: Record<string, unknown>;
  drop: string[];
}

/**
 * The document keys that take off what the cargo no longer bears; null when there is nothing to
 * take off. A shipment of under 2 t loses the heavy-pieces answer and its lines - a weight not
 * entered says nothing - and a quote not overweight the reason given for its surcharge.
 */
export function staleCargo(data: unknown): StaleCargo | null {
  if (!isPlainObject(data)) return null;
  const { grossWeight } = cargoWeight(data);
  const heavy = data.serviceType === "Sea LCL" && isPlainObject(data.heavyPieces) && !!data.heavyPieces.anyOver2t && grossWeight > 0 && grossWeight < HEAVY_SHIPMENT_KG;
  const reason = !!data.overweightReason && !isOverweight(data);
  if (!heavy && !reason) return null;
  return {
    set: heavy ? { heavyPieces: { anyOver2t: false }, buyingLines: withoutHeavyLines(data.buyingLines), sellingLines: withoutHeavyLines(data.sellingLines) } : {},
    drop: reason ? ["overweightReason"] : [],
  };
}

/** The document once `stale` is taken off it. */
export function withoutStaleCargo(data: Record<string, unknown>, stale: StaleCargo): Record<string, unknown> {
  const kept = Object.fromEntries(Object.entries(data).filter(([key]) => !stale.drop.includes(key)));
  return { ...kept, ...stale.set };
}
