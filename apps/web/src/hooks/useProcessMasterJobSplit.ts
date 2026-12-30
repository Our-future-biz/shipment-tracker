"use client";

import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage } from "@/lib/api";
import { writeOrLookAgain } from "@/lib/masterJobLink";
import { useMessages } from "@/lib/toast";
import { supplierInvoiceKeys } from "./supplierInvoiceKeys";
import { invalidateInvoicingDerived } from "./useInvoiceQueue";
import { MASTER_JOB_COSTS_WRITE_KEY } from "./useMasterJobs";

/** A master job's Costs Breakdown. Under "master-jobs": linking or unlinking a shipment (which refreshes those) shows the new split too. */
export const masterJobCostsKey = (masterJobId: string) => ["master-jobs", masterJobId, "costs"] as const;

/** What follows from a master job's cost lines and their split, beside its own Costs tab. */
export function refreshAfterMasterJobCosts(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ["invoicing"] });
  void queryClient.invalidateQueries({ queryKey: ["shipments"] });
  // The shares are cost lines of the shipments: what is worked out from those refreshes too, as after a job's own
  // cost write (Costs Breakdown) - the Invoicing queue, the invoice preview, the customer's Shipments tab figures,
  // and the suppliers' What we owe and Open jobs.
  invalidateInvoicingDerived(queryClient);
  void queryClient.invalidateQueries({ queryKey: ["supplier-costs"] });
  void queryClient.invalidateQueries({ queryKey: ["supplier-usage"] });
  // A buying line books, moves or sends back for approval its supplier invoice on Finance → Accounts Payable.
  void queryClient.invalidateQueries({ queryKey: supplierInvoiceKeys.all });
}

/** "Process the split" away from the master job's Costs tab: after an invoice was read onto one of its lines. */
export function useProcessMasterJobSplit(masterJobId: string) {
  const queryClient = useQueryClient();
  const message = useMessages();
  return useMutation({
    mutationKey: [...MASTER_JOB_COSTS_WRITE_KEY, masterJobId],
    mutationFn: () =>
      writeOrLookAgain(
        () => api.invoicing.invoicingMasterJobProcessSplit(masterJobId),
        () => api.invoicing.invoicingMasterJobCosts(masterJobId),
        (now) => now.split.inSync,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: masterJobCostsKey(masterJobId) });
      refreshAfterMasterJobCosts(queryClient);
      message.success("The split is in the shipments' Costs Breakdowns");
    },
    onError: (err) => message.error(`Could not process the split: ${apiErrorMessage(err)}`),
  });
}
