"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useCanSeeWarehouseConcept } from "./useWarehouseMode";
import { useWarehouseSection } from "./useWarehouseSection";
import { sectionKeys, warehouseTaskKeys } from "./warehouseKeys";

/** Warehouse Concept keeps its truck references (TCZ…) among the positions; they are no position (as shipments' pickupHome). */
const CONCEPT_TRUCK_TYPE = "Truck";

/**
 * A job's pick-up as its Shipments → Warehouse → Pick-up shows it live, read only (the Customs page's Trucking card): the
 * Warehouse Concept's for a job with a Concept position, seen by a user who may see the Concept - where Trucking writes
 * its plates and hauliers (TRC-2716) - else the normal Warehouse's, as before. Nobody who cannot see the Concept asks it.
 */
export function useJobPickupSection(shipmentId: string) {
  const { allowed: canSeeConcept } = useCanSeeWarehouseConcept();
  const basic = useWarehouseSection(shipmentId, "pickup");
  // The same keys and reads as the job's Pick-up tab, so both share what was read.
  const positions = useQuery({
    queryKey: warehouseTaskKeys.byShipment(shipmentId),
    queryFn: () => api.warehouseConcept.warehouseList({ shipmentId }),
    enabled: canSeeConcept && !!shipmentId,
  });
  const inConcept = !!positions.data?.tasks.some((t) => t.type !== CONCEPT_TRUCK_TYPE);
  const concept = useQuery({
    queryKey: sectionKeys.ofShipment(shipmentId, "pickup"),
    queryFn: () => api.warehouseConcept.warehouseSectionGet(shipmentId, "pickup"),
    enabled: inConcept && !!shipmentId,
  });
  if (inConcept) return { data: (concept.data?.section?.data as unknown) ?? null, isLoading: concept.isLoading, isError: concept.isError };
  // Until the positions are read, the normal pick-up waits too: one card, never first the one and then the other.
  return { data: basic.data, isLoading: basic.isLoading || positions.isLoading, isError: basic.isError };
}
