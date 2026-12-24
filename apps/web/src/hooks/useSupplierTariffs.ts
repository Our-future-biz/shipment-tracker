"use client";

import { useEffect, useState } from "react";
import { keepPreviousData, skipToken, useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import type { interfaces } from "@/lib/api/client";

// What the suppliers' tariff hooks (useRailTariffs, useCollectionTariffs, useOceanTariffs) have in
// common: a version as a supplier's page lists it, the refresh after a manager's action, and the
// offers Sales asks for on a quote.

/** A tariff version as a supplier's page lists it; the summary is the same for every kind of tariff. */
export type SupplierTariffVersion = interfaces.SupplierTariffVersion;

/** A version as the page showed it: the server refuses a change made from an outdated page. */
export interface SeenVersion {
  id: string;
  /** Its updatedAt */
  seenAt: string;
}

/** An approved version's new dates, YYYY-MM-DD (no end when validTo is null) */
export interface VersionDatesChange extends SeenVersion {
  validFrom: string;
  validTo: string | null;
}

// After a manager's action every query of the module is read again (`all`): a version's change
// shows on its supplier's page, in the suppliers list and in the offers on a quote too. `keep`
// first puts the version the server answered with in place, so its page shows it straight away.
// `refused` reads everything again too: what was asked for no longer fits what is there. `shownAt` is
// the updatedAt of the version its page shows. `discarded` leaves the version's own queries alone
// while its page is still open and drops them once it is left, so Back cannot show the draft again.
export const useSupplierTariffCache = <V extends { id: string; updatedAt: string }>(all: QueryKey, versionKey: (id: string) => QueryKey) => {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: all });
  const keep = (version: V) => {
    queryClient.setQueryData(versionKey(version.id), version);
    void refresh();
    return version;
  };
  // Nothing returned: the refusal is told at once, not after everything was read again.
  const refused = () => void refresh();
  const shownAt = (id: string) => queryClient.getQueryData<V>(versionKey(id))?.updatedAt;

  const [gone] = useState(() => new Set<string>());
  const discarded = (_answer: unknown, { id }: SeenVersion) => {
    gone.add(id);
    return queryClient.invalidateQueries({ queryKey: all, predicate: (q) => !q.queryKey.includes(id) });
  };
  useEffect(
    () => () => {
      for (const id of gone) queryClient.removeQueries({ predicate: (q) => q.queryKey[0] === all[0] && q.queryKey.includes(id) });
    },
    [gone, queryClient, all],
  );
  return { refresh, keep, refused, shownAt, discarded };
};

// What a module's tariffs offer for a quote (Sales → Pricing): nothing is asked while `req` is null.
// The last answer stays shown while a changed request is asked again.
export const useSupplierTariffOffers = <Req, Res>(queryKey: QueryKey, fetchOffers: (req: Req) => Promise<Res>, req: Req | null) => {
  const query = useQuery({
    queryKey,
    queryFn: req === null ? skipToken : () => fetchOffers(req),
    placeholderData: keepPreviousData,
  });
  return { result: req !== null ? (query.data ?? null) : null, isLoading: query.isLoading, isFetching: query.isFetching, error: query.error };
};
