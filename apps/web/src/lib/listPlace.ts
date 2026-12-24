import type { ShipmentItem } from "@/hooks/useShipments";
import { onPageShown } from "@/lib/pageShown";

// Where the user was in a list when a shipment was opened from it: the page and the ticked rows. The list
// leaves the screen then, and coming back it started on the first page with nothing ticked (CU30 #65).
// Kept in the browser's memory only, for coming straight back from that shipment: another page visited in
// between, an hour gone by or a reload start the list anew.

export interface ListPlace {
  page: number;
  pageSize: number;
  /** What the list was narrowed by (listSignature): the page is one of those rows. */
  signature: string;
  selected: React.Key[];
  /** The ticked shipments as last seen, for those the list does not hold when it shows again. */
  seen: Map<string, ShipmentItem>;
}

/** How long the place waits for the user to come back from the shipment. */
export const PLACE_KEPT_MS = 60 * 60 * 1000;

interface KeptPlace extends ListPlace {
  /** The list's own page, and the shipment opened from it: the only pages that keep the place. */
  listPath: string;
  openedId: string;
  keptAt: number;
}
const places = new Map<string, KeptPlace>();

export const keepPlace = (list: string, place: ListPlace, listPath: string, openedId: string): void => {
  places.set(list, { ...place, selected: [...place.selected], seen: new Map(place.seen), listPath, openedId, keptAt: Date.now() });
};
export const placeIn = (list: string): ListPlace | undefined => {
  const place = places.get(list);
  return place && Date.now() - place.keptAt <= PLACE_KEPT_MS ? place : undefined;
};
export const forgetPlace = (list: string): void => {
  places.delete(list);
};

const pathOf = (href: string) => href.replace(/[?#].*$/, "").replace(/(.)\/$/, "$1");
/** Any page but the list and the shipment opened from it is a detour: the place is not come back to. */
onPageShown((href) => {
  const path = pathOf(href);
  for (const [list, { listPath, openedId }] of places) {
    if (path !== pathOf(listPath) && !path.split("/").includes(openedId)) places.delete(list);
  }
});

/** A deleted shipment is not ticked in any list any more. */
export const dropFromPlaces = (shipmentId: string): void => {
  for (const place of places.values()) {
    place.selected = place.selected.filter((key) => key !== shipmentId);
    place.seen.delete(shipmentId);
  }
};

/** The page to show: the one chosen, as long as the list is narrowed as it was then; the first otherwise. */
export const pageFor = (chosen: { page: number; signature: string }, signature: string): number => (chosen.signature === signature ? chosen.page : 1);

/** Whether a click on a link opens it here, not in a new tab or window: only then is the list left. */
export const opensHere = (e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): boolean => !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
