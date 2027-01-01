import { EMPTY_CELL } from "@/components/EmptyCell";
import type { interfaces } from "@/lib/api/client";
import { businessDateTime } from "@/lib/date";
import { REF, TD, TH } from "@/styles/ui";
import { removedReasonWords } from "../_lib/boxUtilization";

/** The shipments taken off a sailing: who took each off, when and why. */
export function TakenOffList({ removed }: { removed: readonly interfaces.SailingRemovedShipment[] }) {
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse">
        <thead>
          <tr>
            <th className={TH}>Shipment</th>
            <th className={TH}>Customer</th>
            <th className={TH}>Taken off</th>
            <th className={TH}>By</th>
            <th className={TH}>Why</th>
          </tr>
        </thead>
        <tbody>
          {removed.map((r) => (
            <tr key={`${r.shipmentId}-${r.removedAt}`}>
              <td className={`${TD} ${REF} font-semibold`}>{r.jobNumber || EMPTY_CELL}</td>
              <td className={TD}>{r.customer || EMPTY_CELL}</td>
              <td className={`${TD} whitespace-nowrap tabular-nums`}>{businessDateTime(r.removedAt)}</td>
              <td className={TD}>{r.removedByName || EMPTY_CELL}</td>
              <td className={TD}>{removedReasonWords(r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
