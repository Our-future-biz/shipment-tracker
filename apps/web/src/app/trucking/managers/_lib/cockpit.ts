import type { CockpitSignalFamily } from "@/components/cockpit/signals";
import { showingLabel } from "@/components/cockpit/signals";
import type { CockpitCardDef, CockpitCardKey } from "@/components/cockpit/CockpitCard";
import type { TruckingCockpitScope, TruckingCockpitSignal, TruckingManagersCockpit, TruckingStuckJob } from "@/hooks/useTruckingManagersCockpit";
import type { TruckingMoneySignal } from "@/hooks/useTruckingManagersMoney";
import type { TruckingHaulierSignal } from "@/hooks/useTruckingManagersHauliers";
import type { ConsignmentView } from "@/hooks/useTruckingConsignments";
import { businessDateTime } from "@/lib/date";
import { personName, type PeopleNames } from "@/lib/personNames";
import { fromWorkingDay, limitText, workingDays, type Limits, type LimitText } from "./limits";

// What Trucking → Managers says and where it leads. What is wrong, and how urgent, is worked out on the
// server (apps/api trucking/lib/consignmentSignals and managersCockpit); this names it.

export type SignalFamily = CockpitSignalFamily & { key: TruckingCockpitSignal };

interface Family {
  key: TruckingCockpitSignal;
  label: string;
  hint: LimitText;
}
const family = (key: TruckingCockpitSignal, label: string, hint: LimitText): Family => ({ key, label, hint });

const NO_TRUCK = "The pick-up is due and there is no trip, its transport order has not gone out or cannot (dangerous goods), or the order changed after it was sent; LTL goods at our warehouse with no onward trip";
const LATE = "The promised delivery day or time has passed and it is not delivered; the delivery slot ended with no delivery or arrival";
const TO_TELL = "A late or failed delivery, damage, a shortage or a refusal the customer has not been told of, or a promised day that moved";

/** The signal tiles, in the order the work goes: a truck, the pick-up, the delivery, the papers, the money. */
const FAMILIES: readonly Family[] = [
  family("nobody", "Nobody handles it", "The consignment is in work and its road job has nobody in Handled By: nobody is nudged, and it is on nobody's row of the Team tab. Hand the job over from the row"),
  family("noTruck", "No trip or order to do", { soon: NO_TRUCK, text: (l) => `${NO_TRUCK}. URGENT from ${l.dayBeforeFrom} the working day before` }),
  family("haulier", "Haulier not confirmed", "The transport order is sent and the haulier has not confirmed it, or rejected it; the LTL runs too, named"),
  family("notPickedUp", "Not picked up", "The pick-up time or day has passed and the goods are not loaded, the haulier did not come, the truck stands at the loading over the free time, or a pick-up run arrived and the goods have no gate-in"),
  family("late", "Late", {
    soon: LATE,
    text: (l) => `${LATE}, URGENT after ${l.slotUrgentMinutes} minutes; from ${l.deliveryUnstampedFrom} also one promised today with no delivery stamped, and LTL goods whose planned run gets there after the promised day`,
  }),
  family("exceptions", "Failed or exception", "A delivery that failed, an exception not yet decided and closed, or a cargo claim open on the road job"),
  family("podMissing", "POD missing", { soon: "Delivered, and the proof of delivery is not in yet", text: (l) => `Delivered ${workingDays(l.podMissingDays)} ago or more, and the proof of delivery is not in yet. URGENT from ${workingDays(l.podMissingUrgentDays)}` }),
  family("podToCheck", "POD to check", { soon: "The proof of delivery is in, and nobody of ours has checked it", text: (l) => `The proof of delivery came in ${workingDays(l.podCheckDays)} ago or more, and nobody of ours has checked it. URGENT from ${workingDays(l.podCheckUrgentDays)}` }),
  family("noticeDue", "Delivery notice due", "The consignee is to be told before the delivery, it is due by the next working day, and nobody recorded telling them"),
  family("toApprove", "Waits for a manager", "A margin below the floor, a negative one, a notice to clear (charges to record, a credit owed), or a sanctions match. The Approvals tab holds what is answered, the haulier invoices too"),
  family("toTell", "Customer to tell", { soon: TO_TELL, text: (l) => `${TO_TELL}. URGENT ${fromWorkingDay(l.customerUntoldUrgentDays)}; a day they moved themselves is only to be confirmed to them` }),
  family("toComplete", "To complete", "Something to fill in: the value of the goods, the truck or driver, an agreed window not on the order, a promised day, a waiting time nobody recorded, or a price taken from a fallback"),
];

export const signalFamilies = (limits?: Limits | null): SignalFamily[] => FAMILIES.map(({ key, label, hint }) => ({ key, kinds: [key], label, hint: limitText(hint, limits) }));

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
export const signalOf = (param: string | null): SignalFamily | null => signalFamilies().find((f) => f.key === param) ?? null;

export type ManagersTab = "cockpit" | "approvals" | "team" | "money" | "hauliers";
const MANAGERS_TABS: readonly ManagersTab[] = ["cockpit", "approvals", "team", "money", "hauliers"];
/** The tab ?tab= names; the Cockpit for none, or an unknown one. */
export const managersTabOf = (param: string | null): ManagersTab => MANAGERS_TABS.find((t) => t === param) ?? "cockpit";

/** The person ?person= narrows the Cockpit to: their key from the Team tab (never an e-mail: an address is kept and passed on), or NOBODY for the jobs nobody handles. */
export const NOBODY = "nobody";
export const personOf = (param: string | null): string | null => param?.trim().toLowerCase() || null;

/** Who the Cockpit is narrowed to, by name. The server says whose key it is; until it answers, "one person". */
export const whoText = (person: string | null, cockpit: Pick<TruckingManagersCockpit, "person"> | null, names: PeopleNames): string | null =>
  !person ? null : person === NOBODY ? "Nobody" : !cockpit ? "one person" : cockpit.person ? personName(cockpit.person, names) : "somebody no longer here";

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
const LISTS: readonly { key: ListTile; label: LimitText; hint: LimitText }[] = [
  { key: "pickupToday", label: "Pick-up today", hint: "Planned to be picked up today (Prague)" },
  { key: "pickupNext", label: "Pick-up next working day", hint: "Planned for the days up to the next working day: on a Friday, Saturday to Monday" },
  { key: "onRoad", label: "On the road", hint: "Picked up and not delivered: picked up, on the line haul or out for delivery" },
  { key: "deliveryToday", label: "Delivery today", hint: "Promised for delivery today, and the late ones not delivered yet" },
  { key: "atWarehouse", label: "At our warehouse", hint: "LTL goods at our warehouse between two trucks" },
  { key: "adrSoon", label: { soon: "ADR soon", text: (l) => `ADR, next ${workingDays(l.soonDays)}` }, hint: { soon: "Dangerous goods not picked up yet", text: (l) => `Dangerous goods not picked up yet, with a pick-up at most ${workingDays(l.soonDays)} ahead` } },
  { key: "expressSoon", label: { soon: "Express soon", text: (l) => `Express, next ${workingDays(l.soonDays)}` }, hint: { soon: "Express consignments not picked up yet", text: (l) => `Express consignments not picked up yet, with a pick-up at most ${workingDays(l.soonDays)} ahead` } },
];

export const listTiles = (limits?: Limits | null): { key: ListTile; label: string; hint: string }[] => LISTS.map(({ key, label, hint }) => ({ key, label: limitText(label, limits), hint: limitText(hint, limits) }));

/** "1 person is away, or will be within 2 working days, with nobody covering 3 jobs": the days are the server's (lib/cockpitPeopleRules). */
export const awayText = (away: { people: number; jobs: number }, limits: Pick<Limits, "awaySoonDays">): string =>
  `${away.people === 1 ? "1 person is" : `${away.people} people are`} away, or will be within ${workingDays(limits.awaySoonDays)}, with nobody covering ${away.jobs} job${away.jobs === 1 ? "" : "s"}`;

/**
 * "The daily VAT register check has stopped: the last good run was 17.12.2026 04:30. Until it runs again, …" - or, for a
 * job that runs for the other companies but went without this one, "… has not been done for this company: …".
 */
export const stuckJobText = (j: TruckingStuckJob): string =>
  j.thisCompanyOnly
    ? `${j.name} has not been done for this company: ${j.lastOkAt ? `the last run that did it was ${businessDateTime(j.lastOkAt)}` : "no run has done it yet"}. Until it is, ${j.means}.`
    : `${j.name} has stopped: ${j.lastOkAt ? `the last good run was ${businessDateTime(j.lastOkAt)}` : "it has not finished a run yet"}. Until it runs again, ${j.means}.`;

/** The Consignments list at a view, of the scope the page shows. */
export const listHref = (view: ConsignmentView, scope: TruckingCockpitScope | null): string => `/trucking?view=${view}${scope ? `&scope=${scope}` : ""}`;

/** A card in the words of what it shows: narrowed to a signal, a person or a customer, "nothing urgent" would be more than is known. `who`, `customer`: their names. */
export function cardShown(card: CockpitCardDef, key: CockpitCardKey, signal: CockpitSignalFamily | null, thing = "consignment", who: string | null = null, customer: string | null = null): CockpitCardDef {
  if (!signal && !who && !customer) return card;
  const empty = `No ${key.toUpperCase()} ${thing}${who ? ` of ${who === "Nobody" ? "a job nobody handles" : who}` : ""}${customer ? ` for ${customer}` : ""}${signal ? " with this signal" : ""}.`;
  return { ...card, empty, dialog: [card.dialog, who, customer, signal && showingLabel(signal)].filter(Boolean).join(" · ") };
}
