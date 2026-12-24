"use client";

import { useCallback } from "react";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";

// Has what the Tariffs pages show read again from the server, by the keys of the suppliers' tariff hooks:
// after a read that failed, or when two answers do not belong together. One key covers all that start with it.
export const useTariffReread = () => {
  const queryClient = useQueryClient();
  return useCallback((...keys: QueryKey[]) => keys.forEach((queryKey) => void queryClient.invalidateQueries({ queryKey })), [queryClient]);
};
