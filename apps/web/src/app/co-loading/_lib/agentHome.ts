import { goodsWords } from "./agentBooking";
import type { interfaces } from "@/lib/api/client";
import { csvNumber } from "@/lib/csv";
import { addDays } from "@/lib/date";
import { agentRunsBoxes, countsOf, QUEUE_STATUS_LABEL } from "./agentQueue";
import { takesCargo } from "./agentPortal";
import { LOAD_STATE_LABEL } from "./loadState";
import { arrivalFacts } from "./manifest";
import { cutoffState } from "./sailings";

// The agent portal's home (Council Outlay 18, H1-H8): one service at a time, what there is to do on it, and its lists. Pure.

type Shipment = interfaces.AgentQueueShipment;
type Sailing = interfaces.AgentSailing;
type Queue = Pick<interfaces.AgentQueue, "services" | "shipments" | "asked" | "proposals" | "more" | "counts">;
type Sailings = Pick<interfaces.AgentSailings, "coming" | "onTheWater" | "serviceList" | "bookings" | "moreBookings">;

export interface HomeService {
  id: string;
  name: string;
  direction: string;
  origin: string;
  destination: string;
}

/** The services to pick from. An older API lists none: they are read from the queue and the sailings then. */
export function homeServices(sailings: Sailings | null, queue: Queue | null): HomeService[] {
  if (sailings?.serviceList) return sailings.serviceList;
  const found = new Map<string, HomeService>((queue?.services ?? []).map((s) => [s.id, { ...s, direction: "import" }]));
  for (const s of [...(sailings?.coming ?? []), ...(sailings?.onTheWater ?? [])]) if (!found.has(s.serviceId)) found.set(s.serviceId, { id: s.serviceId, name: s.serviceLabel, direction: s.direction, origin: "", destination: "" });
  return [...found.values()];
}

/** The service shown: the one in the address while the agent still has it, else the first. */
export const serviceShown = (services: readonly HomeService[], asked: string | null): HomeService | null => services.find((s) => s.id === asked) ?? services[0] ?? null;

/** Not in the agent's warehouse yet, and not known to be in a box: "Mark received" is still to come. */
export const toReceive = (s: Pick<Shipment, "status" | "receivedOn">): boolean => s.receivedOn === null && (s.status === "waiting_box" || s.status === "in_box");
/** In the agent's warehouse and in no box. */
export const receivedNoBox = (s: Pick<Shipment, "status" | "receivedOn">): boolean => s.status === "waiting_box" && s.receivedOn !== null;

/** What a count on top shows when it is pressed. */
export type HomeView = "receive" | "box" | "waiting" | "refused" | "closing";
export interface HomeCount {
  key: HomeView;
  label: string;
  count: number;
  /** Counted from a list that was cut short: there may be more. */
  atLeast?: boolean;
}

export const CLOSING_DAYS = 7;
/** Still takes cargo, and its cut-off is today or within a week. */
export const closesSoon = (s: Pick<Sailing, "stage" | "departureDate" | "cutoffDate"> & { cutoffTime?: string }, today: string): boolean => takesCargo(s, today) && s.cutoffDate !== null && cutoffState(s.cutoffDate, today, s.cutoffTime) !== "passed" && s.cutoffDate <= addDays(today, CLOSING_DAYS);

const ofService = <T extends { serviceId: string }>(list: readonly T[] | undefined, serviceId: string): T[] => (list ?? []).filter((x) => x.serviceId === serviceId);

/** The counts on top of the home, for one service. What is not read yet is left out, never shown as 0. */
export function homeCounts(service: HomeService, queue: Queue | null, sailings: Sailings | null, today: string, changes: readonly { serviceId: string; status: string }[] = []): HomeCount[] {
  const fills = agentRunsBoxes(service);
  if (!sailings || (fills && !queue)) return [];
  const bookings = ofService(sailings.bookings, service.id);
  const asks = fills ? [...ofService(queue!.asked, service.id), ...ofService(queue!.proposals, service.id)] : [];
  const waits = (s: string) => s === "waiting" || s === "asked";
  const all = [...bookings, ...asks, ...ofService(changes, service.id)];
  const atLeast = !!sailings.moreBookings;
  return [
    ...(fills
      ? [
          { key: "receive" as const, label: "To receive", count: ofService(queue!.shipments, service.id).filter(toReceive).length, atLeast: queue!.more },
          { key: "box" as const, label: "To put in a box", count: countsOf(queue!, service.id).find((c) => c.status === "waiting_box")?.count ?? 0 },
        ]
      : []),
    { key: "waiting", label: "Waiting for our answer", count: all.filter((b) => waits(b.status)).length, atLeast },
    { key: "refused", label: "Refused in the last 30 days", count: all.filter((b) => b.status === "refused").length, atLeast },
    { key: "closing", label: `${fills ? "Boxes" : "Sailings"} closing within ${CLOSING_DAYS} days`, count: ofService(sailings.coming, service.id).filter((s) => closesSoon(s, today)).length },
  ];
}

/** Of a service's bookings and requests, those a count on top stands for; all of them while none is pressed. */
export const answersShown = <T extends { status: string }>(list: readonly T[], view: HomeView | null): T[] => list.filter((b) => (view === "waiting" ? b.status === "waiting" || b.status === "asked" : view === "refused" ? b.status === "refused" : true));

export const AHEAD_DAYS = 42;
/** The sailings of the next six weeks, by what closes - the cut-off, else the departure. One with neither date is among the later ones. */
export const sailingsSoon = <T extends Pick<Sailing, "cutoffDate" | "departureDate">>(sailings: readonly T[], today: string): T[] => {
  const until = addDays(today, AHEAD_DAYS);
  return sailings.filter((s) => (s.cutoffDate ?? s.departureDate ?? "9999-12-31") <= until);
};

/** Every word typed is found somewhere in the row, in any order. */
export function matches(search: string, fields: readonly (string | null | undefined)[]): boolean {
  const text = fields.filter(Boolean).join(" \n").toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}
export const shipmentMatches = (s: Shipment, search: string): boolean => matches(search, [s.jobNumber, s.houseBolNumber, s.shipper, s.consignee, s.reference, s.cargoDescription, s.plan?.orderReference, s.sailing?.name]);
export const bookingMatches = (b: { jobNumber?: string; shipper: string; consignee: string; reference: string; cargoDescription: string; sailing?: string }, search: string): boolean => matches(search, [b.jobNumber, b.shipper, b.consignee, b.reference, b.cargoDescription, b.sailing]);

export type ReceivedSort = "" | "oldest" | "newest";
export const NEXT_SORT: Record<ReceivedSort, ReceivedSort> = { "": "oldest", oldest: "newest", newest: "" };
/** By the day received; what has not come stays last either way. "" leaves the order of the list. */
export function byReceived<T extends Pick<Shipment, "receivedOn">>(shipments: readonly T[], sort: ReceivedSort): T[] {
  if (!sort) return [...shipments];
  const way = sort === "oldest" ? 1 : -1;
  return [...shipments].sort((a, b) => Number(a.receivedOn === null) - Number(b.receivedOn === null) || way * (a.receivedOn ?? "").localeCompare(b.receivedOn ?? ""));
}

const figure = (n: number, places: number) => (n > 0 ? csvNumber(n.toFixed(places)) : "");
const dangerousWords = (s: { dangerous: boolean; adr: readonly string[] }) => (s.adr.length > 0 ? s.adr.join(", ") : s.dangerous ? "Yes" : "");

/** The shipments listed, as a file. Days as 2026-12-25: read the same by a spreadsheet anywhere. */
export const queueCsv = (shipments: readonly Shipment[]): string[][] => [
  ["Shipment", "HBL", "Reference", "Shipper", "Consignee", "Cargo", "Colli", "Weight (kg)", "Volume (cbm)", "Dangerous goods", "Received", "Measured colli", "Measured weight (kg)", "Measured volume (cbm)", "Damage", "Cargo ready", "Shipper contact", "Pick-up", "Order reference", "Pieces", "Not stackable", "Out of gauge", "Status", "Box", "Cut-off", "Departure"],
  ...shipments.map((s) => [
    s.jobNumber,
    s.houseBolNumber,
    s.reference ?? "",
    s.shipper,
    s.consignee,
    s.cargoDescription,
    figure(s.colli, 0),
    figure(s.weightKg, 1),
    figure(s.volumeCbm, 3),
    dangerousWords(s),
    s.receivedOn ?? "",
    figure(s.measured?.colli ?? 0, 0),
    figure(s.measured?.weightKg ?? 0, 1),
    figure(s.measured?.volumeCbm ?? 0, 3),
    s.damage ?? "",
    s.plan?.readyOn ?? "",
    s.plan?.contact ?? "",
    s.plan?.pickup ?? "",
    s.plan?.orderReference ?? "",
    s.plan?.pieces.join("; ") ?? "",
    s.plan?.notStackable ? "Yes" : "",
    s.plan?.outOfGauge ? "Yes" : "",
    QUEUE_STATUS_LABEL[s.status],
    s.sailing?.name ?? "",
    s.sailing?.cutoffDate ?? "",
    s.sailing?.departureDate ?? "",
  ]),
];

/** What is in a box, as a file: the agent's shipments and waiting bookings, then all other cargo as the page shows it - figures only, or by its papers - and at the end the container and its dates where they are given. */
export function boxCsv(box: Pick<interfaces.AgentBox, "own" | "bookings" | "others">, arrival?: interfaces.AgentArrival | null): string[][] {
  const figures = (f: { colli: number; weightKg: number; volumeCbm: number; freightTons: number }) => [figure(f.colli, 0), figure(f.weightKg, 1), figure(f.volumeCbm, 3), figure(f.freightTons, 3)];
  return [
    ["Shipment", "HBL", "Shipper", "Consignee", "Colli", "Weight (kg)", "Volume (cbm)", "W/M", "Dangerous goods", "Status"],
    ...box.own.map((s) => [s.jobNumber, s.houseBolNumber, s.shipper, s.consignee, ...figures(s), dangerousWords(s), s.cancelled ? "Cancelled" : LOAD_STATE_LABEL[s.loadState]]),
    ...box.bookings.map((b) => [b.jobNumber || b.reference || "Booking", "", b.shipper, b.consignee, ...figures(b), goodsWords(b), b.notCounted ? `Booking waiting, not counted: ${b.notCounted}` : "Booking waiting"]),
    ...box.others.map((o) => ["Other cargo", o.named?.houseBolNumber ?? "", o.named?.shipper ?? "", o.named?.consignee ?? "", ...figures(o), o.named ? dangerousWords(o.named) : "", o.waiting ? "Booking waiting" : ""]),
    ...(arrival ? [[], ...arrivalFacts(arrival, (day) => day)] : []),
  ];
}

/** A name a file may have on any computer. */
export const fileName = (...parts: string[]): string => `${parts.join("-").replace(/[\\/:*?"<>|\s]+/g, "-")}.csv`;

/** The words of the portal, for an agent who meets them the first time. */
export const PORTAL_WORDS: readonly (readonly [string, string])[] = [
  ["Sailing", "One departure of a ship, with the box we send on it."],
  ["Box", "The container of a sailing: one, or several of the same kind."],
  ["HUB", "The warehouse where the box is packed or unpacked."],
  ["Cut-off", "The last day cargo is taken for a sailing. After it you can still ask, but it may not be accepted."],
  ["Nominated", "Cargo of our customer, sent through you."],
  ["Routed", "Your own cargo, paid by you."],
  ["Collectable", "An amount we collect from the consignee for you."],
  ["Colli", "The number of pieces."],
  ["HBL", "House bill of lading."],
  ["W/M", "Weight or measure: the greater of the tonnes and the cubic metres."],
  ["Box utilization", "How full the box is planned to be, by volume and by weight. The fuller of the two decides."],
  ["Room left", "What still fits up to the limit we plan the box to, not up to its walls."],
  ["On hold", "Cargo that has to wait before it goes in a box, with the reason you gave."],
  ["Booked", "It has a place in the box and is not marked further yet."],
  ["In hub", "It has come to the warehouse where the box is packed."],
  ["Loaded", "It is in the box."],
  ["Short-shipped", "Cargo that was meant for the box and was left behind."],
  ["VGM", "The weight of the container with its cargo, as the ship needs it."],
];
