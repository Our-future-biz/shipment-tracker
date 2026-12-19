import type { CockpitSignalFamily } from "@/components/cockpit/signals";
import { showingLabel } from "@/components/cockpit/signals";
import type { CockpitCardDef, CockpitCardKey } from "@/components/cockpit/CockpitCard";
import type { TruckingCockpitScope, TruckingCockpitSignal, TruckingManagersCockpit } from "@/hooks/useTruckingManagersCockpit";
import type { TruckingMoneySignal } from "@/hooks/useTruckingManagersMoney";
import type { TruckingHaulierSignal } from "@/hooks/useTruckingManagersHauliers";
import type { ConsignmentView } from "@/hooks/useTruckingConsignments";

// What Trucking → Managers says and where it leads. What is wrong, and how urgent, is worked out on the
// server (apps/api trucking/lib/consignmentSignals and managersCockpit); this names it.

export type SignalFamily = CockpitSignalFamily & { key: TruckingCockpitSignal };

const family = (key: TruckingCockpitSignal, label: string, hint: string): SignalFamily => ({ key, kinds: [key], label, hint });

/** The signal tiles, in the order the work goes: a truck, the pick-up, the delivery, the papers, the money. */
export const SIGNAL_FAMILIES: readonly SignalFamily[] = [
  family("noTruck", "No trip or order to do", "The pick-up is due and there is no trip, its transport order has not gone out or cannot (dangerous goods), or the order changed after it was sent; LTL goods at our warehouse with no onward trip"),
  family("haulier", "Haulier not confirmed", "The transport order is sent and the haulier has not confirmed it, or rejected it"),
  family("notPickedUp", "Not picked up", "The pick-up time or day has passed and the goods are not loaded, or the haulier did not come"),
  family("late", "Late", "The promised delivery day or time has passed and it is not delivered; from 15:00 also one promised today with no delivery stamped"),
  family("exceptions", "Failed or exception", "A delivery that failed, an exception not yet decided and closed, or a cargo claim open on the road job"),
  family("podMissing", "POD missing", "Delivered, and the proof of delivery is not in yet"),
  family("podToCheck", "POD to check", "The proof of delivery came in a working day ago or more, and nobody of ours has checked it"),
  family("noticeDue", "Delivery notice due", "The consignee is to be told before the delivery, it is due by the next working day, and nobody recorded telling them"),
  family("toApprove", "To approve", "Waiting for a manager: a margin below the floor, a negative one, a credit owed, or a sanctions match to clear"),
  family("toTell", "Customer to tell", "The promised delivery day moved, and the customer has not been told"),
  family("toComplete", "To complete", "Something to fill in: the value of the goods, the truck or driver, an agreed window not on the order, a promised day, a waiting time nobody recorded, or a price taken from a fallback"),
];

/**
 * A signal tile's figure. "To approve" counts the sanctions matches too, and "Failed or exception" the jobs' cargo
 * claims: while those are not read the figure is the least there is ("3+"), and none is not known ("–"), never 0.
 */
export function signalFigure(key: TruckingCockpitSignal, cockpit: Pick<TruckingManagersCockpit, "signals" | "screening" | "claimsKnown">): { value: string; notKnown?: string } {
  const count = cockpit.signals[key];
  const notKnown =
    key === "toApprove" && !cockpit.screening
      ? "The sanctions screening could not be read: a match is not counted"
      : key === "exceptions" && !cockpit.claimsKnown
        ? "The cargo claims of the jobs could not be read: they are not counted"
        : undefined;
  return notKnown ? { value: count ? `${count}+` : "–", notKnown } : { value: String(count) };
}

const SCOPES: readonly TruckingCockpitScope[] = ["FTL", "LTL"];
/** What ?scope= names; null for both, or for anything else. */
export const scopeOf = (param: string | null): TruckingCockpitScope | null => SCOPES.find((s) => s === param) ?? null;
/** The tile ?signal= names; null for none, or an unknown one. */
export const signalOf = (param: string | null): SignalFamily | null => SIGNAL_FAMILIES.find((f) => f.key === param) ?? null;

export type ManagersTab = "cockpit" | "approvals" | "money" | "hauliers";
const MANAGERS_TABS: readonly ManagersTab[] = ["cockpit", "approvals", "money", "hauliers"];
/** The tab ?tab= names; the Cockpit for none, or an unknown one. */
export const managersTabOf = (param: string | null): ManagersTab => MANAGERS_TABS.find((t) => t === param) ?? "cockpit";

/** The signal is one of the tab's own. */
export function managersHref({ tab = "cockpit", scope, signal }: { tab?: ManagersTab; scope: TruckingCockpitScope | null; signal: TruckingCockpitSignal | TruckingMoneySignal | TruckingHaulierSignal | null }): string {
  const params = new URLSearchParams();
  if (tab !== "cockpit") params.set("tab", tab);
  if (scope) params.set("scope", scope);
  if (signal) params.set("signal", signal);
  const search = params.toString();
  return `/trucking/managers${search ? `?${search}` : ""}`;
}

type ListTile = keyof TruckingManagersCockpit["lists"] & ConsignmentView;

/** The list tiles: each opens the Consignments list at the view that counted it. */
export const LIST_TILES: readonly { key: ListTile; label: string; hint: string }[] = [
  { key: "pickupToday", label: "Pick-up today", hint: "Planned to be picked up today (Prague)" },
  { key: "pickupNext", label: "Pick-up next working day", hint: "Planned for the days up to the next working day: on a Friday, Saturday to Monday" },
  { key: "onRoad", label: "On the road", hint: "Picked up and not delivered: picked up, on the line haul or out for delivery" },
  { key: "deliveryToday", label: "Delivery today", hint: "Promised for delivery today, and the late ones not delivered yet" },
  { key: "atWarehouse", label: "At our warehouse", hint: "LTL goods at our warehouse between two trucks" },
  { key: "adrSoon", label: "ADR, next 2 working days", hint: "Dangerous goods not picked up yet, with a pick-up at most two working days ahead" },
  { key: "expressSoon", label: "Express, next 2 working days", hint: "Express consignments not picked up yet, with a pick-up at most two working days ahead" },
];

/** The Consignments list at a view, of the scope the page shows. */
export const listHref = (view: ConsignmentView, scope: TruckingCockpitScope | null): string => `/trucking?view=${view}${scope ? `&scope=${scope}` : ""}`;

/** A card in the words of what it shows: narrowed to a signal, "nothing urgent" would be more than is known. */
export function cardShown(card: CockpitCardDef, key: CockpitCardKey, signal: CockpitSignalFamily | null, thing = "consignment"): CockpitCardDef {
  if (!signal) return card;
  return { ...card, empty: `No ${key.toUpperCase()} ${thing} with this signal.`, dialog: `${card.dialog} · ${showingLabel(signal)}` };
}
