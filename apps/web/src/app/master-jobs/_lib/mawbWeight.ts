import { chargeableKg } from "@/lib/chargeBasis";
import { figure } from "./houseFigures";
import { kgFromTons } from "./mblWeight";

// An air master job's chargeable weight on its MAWB beside the total its shipments have (Council Outlay 17, E4): the
// airline charges the first, the customers pay by the second, and the gap is what an air consolidation lives on. Pure.

export interface MawbGap {
  /** Null while the MAWB has neither a weight nor a volume that reads as a number */
  mawbKg: number | null;
  shipmentsKg: number;
  /** Shipments less MAWB: above 0, more is sold than the airline charges */
  gapKg: number | null;
}

const tenth = (kg: number) => Math.round(kg * 10) / 10;

export function mawbGap(mj: { totalWeightTons?: string | null; totalVolumeCbm?: string | null }, shipmentTons: readonly number[]): MawbGap {
  const mawb = chargeableKg(figure(kgFromTons(mj.totalWeightTons)) ?? 0, figure(mj.totalVolumeCbm ?? "") ?? 0);
  const shipmentsKg = tenth(shipmentTons.reduce((sum, t) => sum + t * 1000, 0));
  return { mawbKg: mawb > 0 ? mawb : null, shipmentsKg, gapKg: mawb > 0 ? tenth(shipmentsKg - mawb) : null };
}

const kg = (n: number) => `${n.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg`;

/** "MAWB 3,100.0 kg · shipments 3,666.7 kg · 566.7 kg more on the shipments"; `word`: what the master job's B/L is called. */
export function mawbGapText({ mawbKg, shipmentsKg, gapKg }: MawbGap, word: string): string {
  if (mawbKg === null || gapKg === null) return `Chargeable weight: shipments ${kg(shipmentsKg)}. Fill in Total Weight and Total Volume on ${word} Details to compare it with the ${word}.`;
  const gap = gapKg === 0 ? "the same" : gapKg > 0 ? `${kg(gapKg)} more on the shipments` : `${kg(-gapKg)} more on the ${word}`;
  return `Chargeable weight: ${word} ${kg(mawbKg)} · shipments ${kg(shipmentsKg)} · ${gap}`;
}
