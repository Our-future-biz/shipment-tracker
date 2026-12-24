"use client";

import { keepPreviousData, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { controllers, interfaces } from "@/lib/api/client";
import { invalidateInvoicingDerived } from "./useInvoiceQueue";

export type InvoiceProfile = interfaces.InvoiceProfileItem;
export type InvoiceProfileInput = controllers.SaveProfileRequest;
export type BankAccount = InvoiceProfile["bankAccounts"][number];

const PROFILE_KEY = ["invoice-profile"];
const CHANGES_KEY = ["invoice-profile-changes"];

/** Issuer details printed on invoices (Settings → Organization → Invoicing details). */
export function useInvoiceProfile() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: PROFILE_KEY,
    queryFn: () => api.invoicing.invoiceProfileGet(),
  });

  const save = useMutation({
    mutationFn: (input: InvoiceProfileInput) => api.invoicing.invoiceProfileSave(input),
    onSuccess: (res) => {
      queryClient.setQueryData(PROFILE_KEY, res);
      void queryClient.invalidateQueries({ queryKey: CHANGES_KEY });
      // previews show the issuer, and missing details block issuing
      invalidateInvoicingDerived(queryClient);
    },
  });

  return {
    profile: query.data?.profile,
    isLoading: query.isLoading,
    /** The details could not be read (and none were before): not the same as none filled in. */
    loadError: query.isLoadingError ? query.error : null,
    /** Reads the saved details again; throws when they can't be read. */
    readAgain: async () => (await query.refetch({ throwOnError: true })).data!.profile,
    /** Reads the newest changes again, those on screen too. */
    readChanges: async () => {
      void queryClient.invalidateQueries({ queryKey: CHANGES_KEY });
      return (await api.invoicing.invoiceProfileChanges()).changes;
    },
    saveProfile: save.mutateAsync,
    isSaving: save.isPending,
  };
}

/**
 * Who changed the issuer details, when, and what was there before: the newest `limit`, read each time the list is
 * opened and when its window is returned to, so a colleague's change is there.
 */
export function useInvoiceProfileChanges(open: boolean, limit: number) {
  return useQuery({
    queryKey: [...CHANGES_KEY, limit],
    queryFn: () => api.invoicing.invoiceProfileChanges({ limit }),
    enabled: open,
    staleTime: 0,
    refetchOnWindowFocus: true,
    placeholderData: keepPreviousData,
  });
}
