"use client";

import { useEffect, useRef } from "react";
import { hashKey, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { onBellBeat } from "@/lib/bellBeat";

/**
 * Reads a query of the bell again every `everyMs` (a multiple of 15 seconds) on the bell's one beat, in place of
 * a `refetchInterval` of its own. Its queryFn asks through lib/bellRead, so a beat is one request.
 */
export function useBellBeat(queryKey: QueryKey, everyMs: number, enabled = true): void {
  const queryClient = useQueryClient();
  const key = useRef(queryKey);
  const hash = hashKey(queryKey);
  useEffect(() => {
    key.current = queryKey;
  });
  useEffect(() => {
    if (!enabled) return;
    // A read still under way is left to finish; two hooks of the same query read it once.
    return onBellBeat({ everyMs, read: () => void queryClient.refetchQueries({ queryKey: key.current, exact: true, type: "active" }, { cancelRefetch: false }) });
  }, [queryClient, hash, everyMs, enabled]);
}
