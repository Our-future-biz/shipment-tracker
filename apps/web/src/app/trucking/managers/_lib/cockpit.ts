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
  family("nobody", "Nobody handles it", "The consignment is in work and its road job has nobody in Handled By: nobody is nudged, and it is on nobody's row of the Team tab. Hand the job over from the row"),
  family("noTruck", "No trip or order to do", "The pick-up is due and there is no trip, its transport order has not gone out or cannot (dangerous goods), or the order changed after it was sent; LTL goods at our warehouse with no onward trip. URGENT from 14:00 the working day before"),
  family("haulier", "Haulier not confirmed", "The transport order is sent and the haulier has not confirmed it, or rejected it; the LTL runs too, named"),
  family("notPickedUp", "Not picked up", "The pick-up time or day has passed and the goods are not loaded, the haulier did not come, the truck stands at the loading over the free time, or a pick-up run arrived and the goods have no gate-in"),
  family("late", "Late", "The promised delivery day or time has passed and it is not delivered; the delivery slot ended with no delivery or arrival; from 15:00 also one promised today with no delivery stamped, and LTL goods whose planned run gets there after the promised day"),
  family("exceptions", "Failed or exception", "A delivery that failed, an exception not yet decided and closed, or a cargo claim open on the road job"),
  family("podMissing", "POD missing", "Delivered, and the proof of delivery is not in yet"),
  family("podToCheck", "POD to check", "The proof of delivery came in a working day ago or more, and nobody of ours has checked it"),
  family("noticeDue", "Delivery notice due", "The consignee is to be told before the delivery, it is due by the next working day, and nobody recorded telling them"),
  family("toApprove", "Waits for a manager", "A margin below the floor, a negative one, a notice to clear (charges to record, a credit owed), or a sanctions match. The Approvals tab holds what is answered, the haulier invoices too"),
  family("toTell", "Customer to tell", "A late or failed delivery, damage, a shortage or a refusal the customer has not been told of, or a promised day that moved. URGENT from the next working day; a day they moved themselves is only to be confirmed to them"),
  family("toComplete", "To complete", "Something to fill in: the value of the goods, the truck or driver, an agreed window not on the order, a promised day, a waiting time nobody recorded, or a price taken from a fallback"),
];

/**
 * A signal tile's figure. "Waits for a manager" counts the sanctions matches too, and "Failed or exception" the jobs' cargo
 * claims: while those are not read the figure is the least there is ("3+"), and none is not known ("–"), never 0.
 */
export function signalFigure(key: TruckingCockpitSignal, cockpit: Pick<TruckingManagersCockpit, "signals" | "screening" | "claimsKnown" | "peopleKnown">): { value: string; notKnown?: string } {
  const count = cockpit.signals[key];
  const notKnown =
    key === "toApprove" && !cockpit.screening
      ? "The sanctions screening could not be read: a match is not counted"
      : key === "exceptions" && !cockpit.claimsKnown
        ? "The cargo claims of the jobs could not be read: they are not counted"
        : key === "nobody" && !cockpit.peopleKnown
          ? "Who handles the jobs could not be read"
          : undefined;
  return notKnown ? { value: count ? `${count}+` : "–", notKnown } : { value: String(count) };
}

const SCOPES: readonly TruckingCockpitScope[] = ["FTL", "LTL"];
/** What ?scope= names; null for both, or for anything else. */
export const scopeOf = (param: string | null): TruckingCockpitScope | null => SCOPES.find((s) => s === param) ?? null;
/** The tile ?signal= names; null for none, or an unknown one. */
export const signalOf = (param: string | null): SignalFamily | null => SIGNAL_FAMILIES.find((f) => f.key === param) ?? null;

export type ManagersTab = "cockpit" | "approvals" | "team" | "money" | "hauliers";
const MANAGERS_TABS: readonly ManagersTab[] = ["cockpit", "approvals", "team", "money", "hauliers"];
/** The tab ?tab= names; the Cockpit for none, or an unknown one. */
export const managersTabOf = (param: string | null): ManagersTab => MANAGERS_TABS.find((t) => t === param) ?? "cockpit";

/** The person ?person= narrows the Cockpit to: an e-mail, or NOBODY for the jobs nobody handles. */
export const NOBODY = "nobody";
export const personOf = (param: string | null): string | null => param?.trim().toLowerCase() || null;

/** The customer ?customer= narrows the Cockpit to, by id. */
export const customerOf = (param: string | null): string | null => param?.trim() || null;

/** The signal is one of the tab's own; the person and the customer are the Cockpit's. */
export function managersHref({ tab = "cockpit", scope, signal, person = null, customer = null }: { tab?: ManagersTab; scope: TruckingCockpitScope | null; person?: string | null; customer?: string | null; signal: TruckingCockpitSignal | TruckingMoneySignal | TruckingHaulierSignal | null }): string {
  const params = new URLSearchParams();
  if (tab !== "cockpit") params.set("tab", tab);
  if (scope) params.set("scope", scope);
  if (person) params.set("person", person);
  if (customer) params.set("customer", customer);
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

/** A card in the words of what it shows: narrowed to a signal, a person or a customer, "nothing urgent" would be more than is known. `who`, `customer`: their names. */
export function cardShown(card: CockpitCardDef, key: CockpitCardKey, signal: CockpitSignalFamily | null, thing = "consignment", who: string | null = null, customer: string | null = null): CockpitCardDef {
  if (!signal && !who && !customer) return card;
  const empty = `No ${key.toUpperCase()} ${thing}${who ? ` of ${who === "Nobody" ? "a job nobody handles" : who}` : ""}${customer ? ` for ${customer}` : ""}${signal ? " with this signal" : ""}.`;
  return { ...card, empty, dialog: [card.dialog, who, customer, signal && showingLabel(signal)].filter(Boolean).join(" · ") };
}
