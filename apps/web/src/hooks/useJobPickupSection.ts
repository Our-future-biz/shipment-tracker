"use client";

import { useJobPosition } from "./useJobPosition";
import { useWarehouseSection } from "./useWarehouseConceptSection";

/**
 * A job's pick-up as its Shipments → Warehouse → Pick-up shows it, read only (the Customs page's Trucking card):
 * Warehouse's, where Trucking writes its plates and hauliers. A job not in the warehouse has none
 * yet: its pick-up is set up once it is brought in.
 */
export function useJobPickupSection(shipmentId: string) {
  // The same keys and reads as the job's Pick-up tab, so both share what was read.
  const job = useJobPosition(shipmentId);
  const pickup = useWarehouseSection(job.position ? shipmentId : "", "pickup");
  if (!job.position) return { data: null, isLoading: job.isLoading, isError: job.isError };
  return { data: pickup.data, isLoading: pickup.isLoading, isError: pickup.isError };
}
