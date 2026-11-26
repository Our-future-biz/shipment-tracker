"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { controllers, interfaces } from "@/lib/api/client";
import { withSavedCustomer } from "./useCustomers";

export type ScreeningEntry = interfaces.ScreeningEntry;

// A company's sanctions screening (Owl Council 2, C9): every screening kept (the history), and recording
// one. The saved company goes straight into the cache, as an edit of its fields does; the Co-Loading
// sailings' marks are read again, since they hang on it.
export const useScreening = (customerId: string, { historyEnabled = true } = {}) => {
  const queryClient = useQueryClient();
  const historyKey = ["customer-screening", customerId];

  const history = useQuery({
    queryKey: historyKey,
    queryFn: () => api.customers.screeningHistory(customerId),
    enabled: !!customerId && historyEnabled,
  });

  const record = useMutation({
    mutationFn: (params: { result: string; lists: string; note?: string }) => api.customers.screeningRecord(customerId, params),
    onSuccess: (res) => {
      queryClient.setQueryData<controllers.CustomerGetResponse>(["customer", customerId], withSavedCustomer(res.customer));
      queryClient.invalidateQueries({ queryKey: ["customer", customerId] });
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      queryClient.invalidateQueries({ queryKey: historyKey });
      // The board and each sailing's Screening card (their keys are all under "co-loading-services").
      queryClient.invalidateQueries({ queryKey: ["co-loading-services"] });
    },
  });

  return {
    history: history.data?.data ?? [],
    historyLoading: history.isLoading,
    historyError: history.isError,
    record: record.mutateAsync,
    saving: record.isPending,
  };
};
