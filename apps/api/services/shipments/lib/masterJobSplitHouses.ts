import { compareJobNumbers } from "../../../lib/jobNumber";
import type { MasterJobSplitHouses } from "../interfaces/interfaces";
import { normalizeContainerNumber } from "./cargoProjection";
import { CANCELLED_STATUS } from "./fieldDefaults";
import { freightTons, splitTons } from "./freightTons";
import { groupedBy } from "./groupedBy";
import { masterJobMode } from "./masterJobKind";
import { chargeKindOf } from "./remeasureNotice";

// A master job's shipments as its costs are split over them. Pure.

interface HouseRow {
  id: string;
  jobNumber: string;
  houseBolNumber: string;
  status: string | null;
  freightMode: string;
  totalWeightTons?: string | null;
  totalVolumeCbm?: string | null;
}

type CargoArgs = Parameters<typeof freightTons>;
type InBox = { shipmentId: string; containerId: string | null };

/** The cargo lines of all the shipments. */
interface HousesCargo {
  dims: readonly (CargoArgs[0][number] & InBox)[];
  containers: readonly (NonNullable<CargoArgs[2]>[number] & { id: string; shipmentId: string; containerNumber: string })[];
  items: readonly (NonNullable<CargoArgs[3]>[number] & InBox)[];
}

/**
 * Each shipment with its freight tons - on an air master job its chargeable weight - and what of them is in each of its
 * containers: a cost of one container is split by that. One whose cargo is not told by container weighs whole in each.
 * `behind`: those that were not in its box (Short-shipped).
 */
export function splitHousesFrom(masterJob: { freightMode: string }, rows: readonly HouseRow[], cargo: HousesCargo, behind: ReadonlySet<string> = new Set()): MasterJobSplitHouses {
  const byChargeableWeight = chargeKindOf(masterJobMode(masterJob.freightMode, rows), null) === "air";
  const tonsOf = (...args: CargoArgs) => splitTons(freightTons(...args), byChargeableWeight);
  const dimsOf = groupedBy(cargo.dims, (d) => d.shipmentId);
  const containersOf = groupedBy(cargo.containers, (c) => c.shipmentId);
  const itemsOf = groupedBy(cargo.items, (i) => i.shipmentId);
  const houses = rows
    .map((r) => {
      const [dims, boxes, items] = [dimsOf.get(r.id) ?? [], containersOf.get(r.id) ?? [], itemsOf.get(r.id) ?? []];
      const freightTon = tonsOf(dims, r, boxes, items);
      const containers = boxes.flatMap((box) => {
        const containerNumber = normalizeContainerNumber(box.containerNumber);
        const inBox = <T extends InBox>(lines: readonly T[]) => lines.filter((l) => l.containerId === box.id);
        return containerNumber ? [{ containerNumber, freightTon: (boxes.length > 1 && tonsOf(inBox(dims), {}, [box], inBox(items))) || freightTon }] : [];
      });
      return { shipmentId: r.id, jobNumber: r.jobNumber, freightTon, houseBolNumber: r.houseBolNumber, cancelled: r.status === CANCELLED_STATUS, ...(behind.has(r.id) ? { leftBehind: true } : {}), containers };
    })
    .sort((a, b) => compareJobNumbers(a.jobNumber, b.jobNumber));
  return { houses, byChargeableWeight };
}
