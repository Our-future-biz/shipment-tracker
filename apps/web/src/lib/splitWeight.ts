import { chargeableKg } from "./chargeBasis";

// What a master job's shipments share its costs by: W/M - and on an air master job their chargeable weight, which is
// what the airline charges by (Council Outlay 17, D4). The server splits by the same (shipments lib/freightTons
// splitTons); it is kept in tonnes in one field, `freightTon`, and shown in kg. Pure.

/** The weight a shipment has in the split of a master job: its freight tons, or its chargeable weight in tonnes. */
export function splitFreight<T extends { tons: number; cbm: number; freightTon: number }>(freight: T, byAir: boolean): T {
  return byAir ? { ...freight, freightTon: chargeableKg(freight.tons * 1000, freight.cbm) / 1000 } : freight;
}

export interface SplitWeightWords {
  /** The choice of the split on a line: narrow */
  option: string;
  /** The choice written out */
  choice: string;
  /** The column's head */
  head: string;
  /** "by W/M" */
  by: string;
  /** One unit in a price: "W/M", "per kg" */
  priceUnit: string;
  /** The weight as shown, without its unit */
  figure: (freightTon: number) => string;
  /** The same with its unit */
  withUnit: (freightTon: number) => string;
  /** What one unit costs */
  unitPrice: (total: number, freightTon: number) => number;
}

const wm = (freightTon: number) => freightTon.toFixed(3);
const kg = (freightTon: number) => (freightTon * 1000).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const BY_WM: SplitWeightWords = {
  option: "W/M",
  choice: "By W/M (freight tons)",
  head: "W/M",
  by: "by W/M",
  priceUnit: "W/M",
  figure: wm,
  withUnit: (t) => `${wm(t)} W/M`,
  unitPrice: (total, t) => total / t,
};

const BY_CHARGEABLE_WEIGHT: SplitWeightWords = {
  option: "Weight",
  choice: "By chargeable weight",
  head: "Chargeable weight (kg)",
  by: "by chargeable weight",
  priceUnit: "per kg",
  figure: kg,
  withUnit: (t) => `${kg(t)} kg`,
  unitPrice: (total, t) => total / (t * 1000),
};

export const splitWeightWords = (byChargeableWeight: boolean): SplitWeightWords => (byChargeableWeight ? BY_CHARGEABLE_WEIGHT : BY_WM);
