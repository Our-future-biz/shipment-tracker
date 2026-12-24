/** What staleSince needs of a query (@tanstack/react-query's own fields). */
export interface QueryFreshness {
  data: unknown;
  isError: boolean;
  /** "paused": the network is off, so the read waits */
  fetchStatus: string;
  dataUpdatedAt: number;
}

/**
 * When what a page shows was last read (ms), if it could not be read again since: the last refresh failed, or waits for
 * the network. Null while the data is fresh, and with no data at all (that is a failed load, said as one).
 */
export function staleSince(query: QueryFreshness): number | null {
  if (query.data === undefined || !query.dataUpdatedAt) return null;
  return query.isError || query.fetchStatus === "paused" ? query.dataUpdatedAt : null;
}
