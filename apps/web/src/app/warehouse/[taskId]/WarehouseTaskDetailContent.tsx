"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Button, Spin } from "antd";
import { useGateLog, useGateMovementByTask, useRepairMissingGate } from "@/hooks/useGateLog";
import { useWarehouseShipment } from "@/hooks/useWarehouseShipment";
import { useAuth } from "@/lib/auth/AuthContext";
import { useToast } from "@/lib/toast";
import { LINK } from "@/styles/ui";
import { errorMessage, isManager } from "../gate-log/_lib/gate";

// A position has one page: its Gate Log job. This old address (/warehouse/<taskId>) forwards
// there, so existing links keep working. The plain Warehouse's old /warehouse/<shipmentId> links land
// here too: an id that is no position but a shipment goes on to that shipment's own warehouse page.
// An id that is neither gets a short note.
export function WarehouseTaskDetailContent() {
  const { taskId } = useParams<{ taskId: string }>();
  const router = useRouter();
  // The live list first; a position whose cargo left long ago (T4) or whose record is archived is read by its position.
  const live = useGateLog();
  const liveId = live.movements.find((x) => x.warehouseTaskId === taskId)?.id;
  const older = useGateMovementByTask(taskId, !live.isLoading && !live.isError && !liveId);
  const movementId = liveId ?? older.movement?.id;
  const isLoading = live.isLoading || (!liveId && older.isLoading);
  const isError = live.isError || (!liveId && older.isError);
  // Asked only once no position has this id: then it may be an old shipment link.
  const noPosition = !isLoading && !isError && !movementId;
  const shipment = useWarehouseShipment(noPosition ? taskId : undefined);
  const shipmentFound = !!shipment.data;
  const { user } = useAuth();
  const toast = useToast();
  // Manager only: gate records for positions of shipments that have none (from before every
  // import made one), read from their shipments.
  const repair = useRepairMissingGate();
  const runRepair = () =>
    repair.mutate(undefined, {
      onSuccess: (res) => {
        const failed = res.failed.map((f) => `${f.ref}: ${f.reason}`).join(" · ");
        if (res.failed.length)
          toast.notify({
            type: "warning",
            title: `${res.created} made, ${res.failed.length} failed`,
            description: failed,
          });
        else
          toast.success(
            res.created
              ? `${res.created} missing Gate Log job${res.created === 1 ? "" : "s"} made`
              : "No position was missing its Gate Log job",
          );
      },
      onError: (e) => toast.error(errorMessage(e, "Failed to make the missing Gate Log jobs")),
    });

  useEffect(() => {
    if (movementId) router.replace(`/warehouse/gate-log/${movementId}`);
  }, [movementId, router]);

  useEffect(() => {
    if (noPosition && shipmentFound) router.replace(`/warehouse/shipment/${taskId}`);
  }, [noPosition, shipmentFound, taskId, router]);

  if (isLoading || movementId || (noPosition && (shipment.isLoading || shipmentFound))) {
    return (
      <div className="flex justify-center p-20">
        <Spin size="large" />
      </div>
    );
  }
  // A Gate Log that could not be read says nothing about this position: no "no job yet", no repair.
  if (isError) {
    return (
      <div className="p-10 text-center text-slate-500">
        Could not load the Gate Log — reload the page.{" "}
        <Link href="/warehouse" className={LINK}>
          Back to Warehouse
        </Link>
      </div>
    );
  }

  return (
    <div className="p-10 text-center text-slate-500">
      This position has no Gate Log job yet.{" "}
      <Link href="/warehouse" className={LINK}>
        Back to Warehouse
      </Link>
      {isManager(user) && (
        <div className="mt-4">
          <Button onClick={runRepair} loading={repair.isPending}>
            Make missing Gate Log jobs from their shipments
          </Button>
        </div>
      )}
    </div>
  );
}
