"use client";

import { useJobPosition } from "@/hooks/useJobPosition";
import { REF } from "@/styles/ui";

/**
 * In the question before a shipment is deleted: that it is a warehouse position, and what becomes of that (Warehouse's
 * retireForDeletedShipment). A position whose cargo was handled is kept: a stamp or a receipt on its gate record, or a
 * container it was tallied or stuffed in. Nothing for a job that is not in the warehouse.
 */
export function DeletePositionNote({ shipmentId }: { shipmentId: string }) {
  const job = useJobPosition(shipmentId);
  if (job.isLoading) return <p className="m-0 mt-2 text-[13px] text-slate-500">Checking whether it is in the warehouse…</p>;
  if (job.isError) {
    return (
      <p className="m-0 mt-2 text-[13px] text-amber-700">
        Whether this shipment is in the warehouse could not be read. A warehouse position is archived with it, unless the warehouse has already handled the cargo.
      </p>
    );
  }
  if (!job.position) return null;
  return (
    <p className="m-0 mt-2 text-[13px] text-amber-700">
      This shipment is warehouse position <span className={`${REF} font-semibold`}>{job.position.taskId}</span>. The position is archived with it, unless the
      warehouse has already handled the cargo (a gate stamp, a receipt, or unloaded from or loaded into a container): then it stays in the warehouse. A typed
      “Received in warehouse” date alone does not keep it.
    </p>
  );
}
