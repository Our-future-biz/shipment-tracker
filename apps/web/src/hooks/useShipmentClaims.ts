"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage } from "@/lib/api";
import { useToast } from "@/lib/toast";
import type { controllers } from "@/lib/api/client";
import { supplierInvoiceKeys } from "@/hooks/supplierInvoiceKeys";

const key = (shipmentId: string) => ["shipment-claims", shipmentId];

/**
 * A shipment's claims (its Claims tab) and the ways to change them. After a write what shows the claims is read again:
 * the tab, the shipment's Claim field (Yes/No) and Accounts Payable, where an open claim on costs holds its supplier
 * invoice's payment (D15). A failed write says the server's reason.
 */
export function useShipmentClaims(shipmentId: string) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data, isLoading, isLoadingError, error, refetch } = useQuery({
    queryKey: key(shipmentId),
    queryFn: () => api.shipments.claimList(shipmentId),
  });
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: key(shipmentId) });
    void queryClient.invalidateQueries({ queryKey: ["shipments"] });
    void queryClient.invalidateQueries({ queryKey: supplierInvoiceKeys.all });
  };
  // the server's reason with it (not found: the claim was deleted meanwhile, …)
  const failed = (what: string) => (e: unknown) => toast.error(`${what}: ${apiErrorMessage(e)}`);

  const create = useMutation({
    mutationFn: (req: controllers.ClaimCreateRequest) => api.shipments.claimCreate(shipmentId, req),
    onSuccess: invalidate,
    onError: failed("Could not add the claim"),
  });
  const update = useMutation({
    mutationFn: ({ id, ...input }: { id: string } & controllers.ClaimUpdateRequest) => api.shipments.claimUpdate(shipmentId, id, input),
    onSuccess: invalidate,
    // A claim changed meanwhile is read again, so the window opened next shows the colleague's change (SHP-1141).
    onError: (e: unknown) => {
      invalidate();
      failed("Could not save the change")(e);
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.shipments.claimDelete(shipmentId, id),
    onSuccess: invalidate,
    onError: failed("Could not delete the claim"),
  });
  // The carrier was told too late: a manager confirms that the insurer knows (Owl Council 4, K26).
  const confirmLate = useMutation({
    mutationFn: (c: { id: string; updatedAt: string }) => api.shipments.claimLateNoticeConfirm(shipmentId, c.id, { expectedUpdatedAt: c.updatedAt }),
    onSettled: invalidate,
    onError: failed("Could not confirm it"),
  });

  /** loadError: why the claims could not be read, while none are known. */
  return { data, isLoading, loadError: isLoadingError ? apiErrorMessage(error) : null, reload: refetch, create, update, remove, confirmLate };
}
