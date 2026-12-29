"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api, apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";

export type ShipmentFinancials = interfaces.ShipmentFinancials;

export type CustomerListMoney = interfaces.CustomerListMoney;

/** Every customer's shipment financials (the list's money too): what a change of a job's rows, rates or invoices marks out of date. */
export const customerShipmentFinancialsKeys = { all: ["customer-shipment-financials"] as const };

/** The money columns of the Shipments list (useShipmentListMoney): the same figures by another page, so the same writes mark them out of date. */
export const SHIPMENT_LIST_MONEY_KEY = [...customerShipmentFinancialsKeys.all, "shipment-list"] as const;

/** A customer's shipment financials for a set of shipments in a currency. */
export const customerShipmentFinancialsKey = (customerId: string, shipmentIds: readonly string[], currency: string) =>
  [...customerShipmentFinancialsKeys.all, customerId, currency, ...shipmentIds] as const;

/**
 * Revenue, cost and profit of the given shipments of a customer, worked out on the server as each
 * job's Costs Breakdown does (its Invoicing rows and the job's ČNB rates), in `currency`. One request
 * for the whole page of rows. A shipment's figures are null when a rate is missing — a total that
 * leaves something out is not shown — and `isError` tells a failed request from that.
 */
export function useCustomerShipmentFinancials(customerId: string, shipmentIds: readonly string[], currency: string) {
  const query = useQuery({
    queryKey: customerShipmentFinancialsKey(customerId, shipmentIds, currency),
    queryFn: () => api.customers.customerShipmentFinancials(customerId, { shipmentIds: [...shipmentIds], currency }),
    enabled: !!customerId && shipmentIds.length > 0,
    placeholderData: keepPreviousData,
  });
  const byShipment = new Map((query.data?.items ?? []).map((item) => [item.shipmentId, item]));
  // While another set's figures stand in (keepPreviousData), the rows asked for now are still loading:
  // isLoading alone is false then, and their cells showed the "missing rate" dash (CDB#10).
  return { byShipment, isLoading: query.isLoading || query.isPlaceholderData, isError: query.isError };
}

const NO_LIST_MONEY: ReadonlyMap<string, CustomerListMoney> = new Map();

/**
 * Revenue and profit of every company of the Customer Database list, worked out on the server as each one's own page
 * shows them, in one request for the whole list. Asked only while the list uses them (`enabled`).
 */
export function useCustomerListMoney({ enabled }: { enabled: boolean }) {
  const query = useQuery({
    queryKey: [...customerShipmentFinancialsKeys.all, "list"],
    queryFn: async () => {
      const { items } = await api.customers.customerListMoney();
      return new Map(items.map((item) => [item.customerId, item]));
    },
    enabled,
  });
  return {
    byCustomer: query.data ?? NO_LIST_MONEY,
    isLoading: query.isLoading,
    isError: query.isLoadingError,
    /** Why the figures could not be read, while none are known. */
    loadError: query.isLoadingError ? apiErrorMessage(query.error) : null,
    reload: () => void query.refetch(),
  };
}

// The most shipments one request takes (the server's limit).
const IDS_PER_REQUEST = 100;

/** The same figures for every shipment given, asked in as many requests as the server's limit needs. */
export function useAllCustomerShipmentFinancials(customerId: string, shipmentIds: readonly string[], currency: string) {
  const query = useQuery({
    // "all-rows" keeps it apart from a page of the same ids, which holds the answer in another shape.
    queryKey: [...customerShipmentFinancialsKey(customerId, shipmentIds, currency), "all-rows"],
    queryFn: async () => {
      const items: ShipmentFinancials[] = [];
      for (let from = 0; from < shipmentIds.length; from += IDS_PER_REQUEST) {
        const res = await api.customers.customerShipmentFinancials(customerId, { shipmentIds: shipmentIds.slice(from, from + IDS_PER_REQUEST), currency });
        items.push(...res.items);
      }
      return items;
    },
    enabled: !!customerId && shipmentIds.length > 0,
  });
  return { items: query.data, isLoading: query.isLoading, isError: query.isLoadingError };
}
