"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";

export type SupplierCostLine = interfaces.SupplierCostLine;
export type SupplierCosts = interfaces.SupplierCostsResponse;

const NONE: SupplierCosts = {
  owed: [],
  expected: [],
  untracked: [],
  totals: [],
  counts: { owed: 0, expected: 0, untracked: 0, withoutAmount: 0, dueUnknown: 0 },
  paymentDays: null,
  typedNames: [],
  haulierInvoices: { status: "none", owed: [], untracked: [], totals: [], counts: { owed: 0, untracked: 0, dueUnknown: 0 }, truncated: false },
};

// A supplier's buying lines not yet paid in the shipments' and master jobs' Costs Breakdown, with the totals over all of
// them, and the typed vendor names that name it without a link (What we owe, Council Outlay 7 step 6b);
// for a haulier, its approved Trucking invoices not yet paid, when the server says the user sees them.
// Read again on each visit, after a cost line is changed and after a haulier invoice is approved or paid.
export function useSupplierCosts(customerId: string, { enabled = true }: { enabled?: boolean } = {}) {
  const query = useQuery({
    queryKey: ["supplier-costs", customerId],
    queryFn: () => api.invoicing.invoicingSupplierCosts(customerId),
    enabled: enabled && !!customerId,
  });
  return { costs: query.data ?? NONE, isLoading: query.isLoading, isError: query.isError };
}
