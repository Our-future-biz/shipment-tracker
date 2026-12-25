"use client";

import { useCallback } from "react";
import { api } from "@/lib/api";

/**
 * Asks, as a branch is about to be saved in another country, how many noticeboard posts for both the branch and its
 * present country its users stop seeing; null when that could not be read. Read anew each time, never from a cache.
 */
export const useBranchMoveNotices = () =>
  useCallback(
    (branchId: string, countryCode: string): Promise<number | null> =>
      api.auth.branchMoveNotices(branchId, { countryCode }).then(
        ({ notices }) => notices,
        () => null,
      ),
    [],
  );
