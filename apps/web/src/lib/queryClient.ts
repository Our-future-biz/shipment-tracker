import { QueryClient } from "@tanstack/react-query";

/**
 * The app's query client, with its defaults.
 *
 * A read made with the network off is tried at once and fails with its error, as a save is: waiting
 * unseen for the network, a History said "No change is recorded" and the main search "Searching…"
 * for good (SH30-5664, SH30-5666). It is read again by itself once the network is back.
 * A read whose data is already here waits for the network instead: what is on screen stays as it
 * is - many screens show their error in place of the data - and is refreshed on reconnect.
 */
export function createQueryClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        // Data zustanou pouzitelna 1 minutu - prepnuti zalozky nebo navrat
        // na stranku pak zobrazi ulozena data okamzite a pripadnou aktualizaci
        // dohraje na pozadi, misto aby ukazoval prazdne "Loading...".
        staleTime: 60 * 1000,
        gcTime: 10 * 60 * 1000,
        refetchOnWindowFocus: false,
        retry: 1,
      },
      // A save made with the network off is tried at once and fails with its error, instead of waiting
      // unseen until the network is back: nothing looks saved (a PIN "Locked", a sent message) that is
      // not, and a second click does not queue a copy (SHP-0944, SHP-1299).
      mutations: {
        networkMode: "always",
      },
    },
  });

  // react-query takes one networkMode for all reads, not one by whether the data is here, so it is
  // set where every read gets its defaults. Set after them: refetchOnReconnect, which the library
  // turns off with networkMode "always", keeps its default (on).
  const withDefaults = client.defaultQueryOptions.bind(client);
  client.defaultQueryOptions = ((options: Parameters<typeof withDefaults>[0]) => {
    const defaulted = withDefaults(options);
    if (options._defaulted || defaulted.networkMode) return defaulted;
    const hasData = client.getQueryCache().get(defaulted.queryHash)?.state.data !== undefined;
    return { ...defaulted, networkMode: hasData ? "online" : "always" };
  }) as QueryClient["defaultQueryOptions"];

  return client;
}
