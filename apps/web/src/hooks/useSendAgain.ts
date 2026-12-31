"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { controllers } from "@/lib/api/client";
import { gateKeys } from "./warehouseKeys";
import { truckingKeys } from "./truckingKeys";
import { useCustomer } from "./useCustomers";
import { refreshShipmentCopies } from "./useShipments";
import { refreshQuoteCopies } from "./useSalesQuotes";

// "Not sent — Send again" (managers): updates to other services that failed for good, and the
// action that sends them again. Trucking: a consignment's job updates, or those of the
// consignments on a trip. Warehouse: a gate record's shipment updates and events for Trucking.
// Shipments: a job's changes, or its deletion, the other modules missed.
// Customer Database: the changes of a company and its contacts the services copying names missed.

/** A consignment's (or a trip's) failed job updates; only fetched for managers. */
export function useTruckingUnsent(about: { consignmentId?: string; tripId?: string }, manager: boolean) {
  const queryClient = useQueryClient();
  const key = [...truckingKeys.all, "unsent", about.consignmentId ?? "", about.tripId ?? ""] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: () => api.trucking.truckingOutboxFailed(about),
    enabled: manager && !!(about.consignmentId || about.tripId),
  });
  const sendAgain = useMutation({
    mutationFn: () => (about.tripId ? api.trucking.truckingTripSendAgain(about.tripId) : api.trucking.truckingConsignmentSendAgain(about.consignmentId ?? "")),
    onSuccess: (res) => {
      queryClient.setQueryData(key, { updates: res.unsent });
      void queryClient.invalidateQueries({ queryKey: truckingKeys.consignments() });
      void queryClient.invalidateQueries({ queryKey: truckingKeys.trips() });
    },
  });
  return { updates: query.data?.updates ?? [], readFailed: query.isLoadingError, readError: query.error, readAgain: query.refetch, sendAgain };
}

/** What shipments could not pass on to Trucking, the warehouse and Invoicing: one shipment's, or the company's. */
export function useShipmentsUnsent(shipmentId: string | undefined, manager: boolean) {
  const queryClient = useQueryClient();
  const all = ["shipments-unsent"] as const;
  const query = useQuery({
    queryKey: [...all, shipmentId ?? ""],
    queryFn: () => api.shipments.shipmentsUnsent({ shipmentId }),
    enabled: manager,
  });
  const sendAgain = useMutation({
    mutationFn: (id: string) => api.shipments.shipmentSendAgain(id),
    // Refused as nothing failed (another manager was first): read again too.
    onSettled: () => queryClient.invalidateQueries({ queryKey: all }),
  });
  return { unsent: query.data?.unsent ?? [], readFailed: query.isLoadingError, readError: query.error, readAgain: query.refetch, sendAgain };
}

/** A gate record's failed shipment updates and gate events; only fetched for managers. */
export function useGateUnsent(movementId: string, manager: boolean) {
  const queryClient = useQueryClient();
  const key = [...gateKeys.one(movementId), "unsent"] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: () => api.warehouse.gateMovementUnsent(movementId),
    enabled: manager,
  });
  const sendAgain = useMutation({
    mutationFn: () => api.warehouse.gateMovementSendAgain(movementId),
    onSuccess: (res) => {
      queryClient.setQueryData(gateKeys.one(movementId), { movement: res.movement });
      queryClient.setQueryData(key, { unsent: res.unsent });
    },
  });
  return { unsent: query.data?.unsent ?? null, readFailed: query.isLoadingError, readError: query.error, readAgain: query.refetch, sendAgain };
}

/** A company's and its contacts' changes not passed on for good: on its own record, for managers only. */
export function useCustomerUnsent(customerId: string) {
  const queryClient = useQueryClient();
  const { unsent } = useCustomer(customerId);
  const sendAgain = useMutation({
    mutationFn: () => api.customers.customerSendAgain(customerId),
    onSuccess: (res) => {
      queryClient.setQueryData<controllers.CustomerGetResponse>(["customer", customerId], (prev) => (prev ? { ...prev, unsent: res.unsent } : prev));
      // The names reach the shipments and quotes that copy them a moment later: those lists are read again then.
      refreshShipmentCopies(queryClient);
      refreshQuoteCopies(queryClient);
    },
    // Refused as nothing failed (sent meanwhile by the minute's run or another manager): the record is read again.
    onError: () => void queryClient.invalidateQueries({ queryKey: ["customer", customerId] }),
  });
  return { unsent, sendAgain };
}
