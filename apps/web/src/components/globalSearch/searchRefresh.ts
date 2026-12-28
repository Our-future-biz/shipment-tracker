/** How soon a kind of records whose answer failed, or was not whole, is asked again. */
export const SEARCH_RETRY_MS = 5_000;

/**
 * How often a kind of records is asked again by itself (false: not): while its answer failed or could not search
 * everything (`notRead`), and only while its results are shown - the top bar's list open, or the results page. The
 * box keeps its text once the list is closed: asked on every page then, it would go on asking for nobody.
 */
export function searchRefetchInterval({ shown, failing, notRead }: { shown: boolean; failing: boolean; notRead: boolean }): number | false {
  return shown && (failing || notRead) ? SEARCH_RETRY_MS : false;
}
