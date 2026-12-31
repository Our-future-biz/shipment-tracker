import { figure, houseTotal, type FigureTotal } from "./houseFigures";
import type { MasterJobShipmentItem } from "@/hooks/useMasterJobs";
import type { ShipmentItem } from "@/hooks/useShipments";

// What the window that links shipments shows of each one's cargo and route (Council Outlay 17, H6). Pure.

type Cargo = Pick<MasterJobShipmentItem, "status" | "pieces" | "weightKg" | "volumeM3">;

const text = (n: number) => (n ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : "");

/** A listed shipment's cargo as the Linked Shipments table shows it: its cargo rows' figures, else the typed ones. */
export const cargoOf = (s: Pick<ShipmentItem, "status" | "pcs" | "totalGrossWeightKg" | "totalWeightTons" | "totalVolumeM3" | "totalVolumeCbm">): Cargo => ({
  status: s.status,
  pieces: s.pcs,
  weightKg: s.totalGrossWeightKg || text((figure(s.totalWeightTons ?? "") ?? 0) * 1000),
  volumeM3: s.totalVolumeM3 || text(figure(s.totalVolumeCbm ?? "") ?? 0),
});

const part = (sum: FigureTotal, unit: string) => (sum.have === 0 ? "" : `${sum.total.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${unit}${sum.have < sum.of ? ` (${sum.have} of ${sum.of})` : ""}`);

/** "24 colli · 1,200 kg · 4.5 m³"; what no shipment has is left out, "(2 of 3)" where some have it. "" for nothing. */
export const cargoSum = (houses: readonly (Cargo & { leftBehind?: boolean })[]): string =>
  [part(houseTotal(houses, "pieces"), "colli"), part(houseTotal(houses, "weightKg"), "kg"), part(houseTotal(houses, "volumeM3"), "m³")].filter(Boolean).join(" · ");

/** A place by the code in its last brackets, without one by its text: as the server orders by (shipment.repository likelyRank). */
const placeKey = (place: string | null | undefined) => {
  const t = (place ?? "").trim();
  return (/\(([^()]+)\)$/.exec(t)?.[1] ?? t).trim().toUpperCase();
};

type Route = { pol?: string | null; pod?: string | null; tradeDirection?: string | null };

/** Whether a shipment goes between the master job's ports, and not in another Trade Direction; one port alone is compared by itself. */
export function onRoute(masterJob: Route, s: Route): boolean {
  const [direction, its] = [masterJob, s].map((r) => (r.tradeDirection ?? "").trim().toLowerCase());
  if (direction && its && direction !== its) return false;
  const pairs = [[masterJob.pol, s.pol], [masterJob.pod, s.pod]].filter(([port]) => placeKey(port));
  return pairs.length > 0 && pairs.every(([port, its]) => placeKey(port) === placeKey(its));
}
