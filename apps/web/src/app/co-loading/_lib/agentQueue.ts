import type { interfaces } from "@/lib/api/client";
import type { PillTone } from "@/components/Pill";
import { overBy } from "./boxUtilization";
import { cutoffState, cutoffWords, LINK_AT_ONCE_MAX } from "./sailings";

// The queue of a handling agent who runs the consolidation of an import service, in words (the server keeps the rules:
// shipments lib/coLoadingAgentQueue). Pure.

type Status = interfaces.AgentQueueStatus;
type Shipment = interfaces.AgentQueueShipment;
type Sailing = interfaces.AgentSailing;

/** The agent fills the boxes itself on import services only. */
export const agentRunsBoxes = (s: { direction: string }): boolean => s.direction.trim().toLowerCase() === "import";

export const QUEUE_STATUS_LABEL: Record<Status, string> = { waiting_box: "Waiting for a box", in_box: "In a box", loaded: "Loaded", short_shipped: "Short-shipped", sailed: "Sailed", cancelled: "Cancelled" };
export const QUEUE_STATUS_TONE: Record<Status, PillTone> = { waiting_box: "amber", in_box: "indigo", loaded: "green", short_shipped: "red", sailed: "slate", cancelled: "slate" };
export const QUEUE_STATUSES = Object.keys(QUEUE_STATUS_LABEL) as Status[];

/** How many stand at each status, only those with any, in the order cargo goes through them. */
export const statusCounts = (shipments: readonly Pick<Shipment, "status">[]): { status: Status; count: number }[] =>
  QUEUE_STATUSES.map((status) => ({ status, count: shipments.filter((s) => s.status === status).length })).filter((c) => c.count > 0);

/** As statusCounts, for one service: from the server's own counts when the list is cut short, as those not listed are missing from it. */
export function countsOf(queue: { shipments: readonly Pick<Shipment, "status" | "serviceId">[]; counts?: readonly interfaces.AgentQueueCount[] | null }, serviceId: string): { status: Status; count: number }[] {
  const { counts } = queue;
  if (!counts) return statusCounts(queue.shipments.filter((s) => s.serviceId === serviceId));
  return QUEUE_STATUSES.flatMap((status) => counts.filter((c) => c.serviceId === serviceId && c.status === status && c.count > 0).map(({ count }) => ({ status, count })));
}

/** The shipments still with the agent: in its warehouse, in a box that has not left, or left behind. They leave its list with the service. */
const WITH_AGENT: readonly Status[] = ["waiting_box", "in_box", "loaded", "short_shipped"];
export const stillWithAgent = (queue: Parameters<typeof countsOf>[0] | null, serviceId: string): number => (queue ? countsOf(queue, serviceId).reduce((n, c) => n + (WITH_AGENT.includes(c.status) ? c.count : 0), 0) : 0);

export interface Added {
  shipments: number;
  weightKg: number;
  volumeCbm: number;
}
export const addUp = (shipments: readonly { weightKg: number; volumeCbm: number }[]): Added =>
  shipments.reduce<Added>((sum, s) => ({ shipments: sum.shipments + 1, weightKg: sum.weightKg + s.weightKg, volumeCbm: sum.volumeCbm + s.volumeCbm }), { shipments: 0, weightKg: 0, volumeCbm: 0 });

/** The boxes the agent may put cargo of this service in: open, their departure not passed. `but`: the one it is in. */
export const boxesFor = (sailings: readonly Sailing[], serviceId: string, today: string, but = ""): Sailing[] =>
  sailings.filter((s) => s.serviceId === serviceId && s.id !== but && s.stage === "open" && !(s.departureDate !== null && s.departureDate < today));

/** The warning that this cargo takes the box over its planning limit, or null. The server refuses only what the container itself cannot hold. */
export function overPlanWords(free: Sailing["free"], added: Pick<Added, "weightKg" | "volumeCbm">): string | null {
  const over = (left: number | null, more: number, kind: "volume" | "weight") => (left !== null && more > left && more > 0 ? overBy(kind, more - left) : "");
  const parts = [over(free.cbm, added.volumeCbm, "volume"), over(free.kg, added.weightKg, "weight")].filter(Boolean);
  return parts.length > 0 ? `This goes over the box's planned limit by ${parts.join(" and ")}. You can still do it, up to what the container itself holds.` : null;
}

/** What asking for cargo shows in the booking form's own terms. */
export const askedAsBooking = (a: interfaces.AgentAskedCargo): interfaces.AgentBooking => ({ ...a, jobNumber: "", notCounted: "", bookedByName: a.askedByName });

/** From how many days in the agent's warehouse without a box a shipment is marked for us (Council Outlay 18, D10). */
export const NO_BOX_DAYS = 3;
const daysSince = (day: string, today: string) => Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
const agoWords = (n: number) => (n <= 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`);

/**
 * How long a shipment has stood with the agent, for our own people: red once its box's cut-off has passed and it is not marked
 * Loaded, amber after three days received without a box. `confirmedDay`: the day we confirmed it, on Prague's calendar. Null when there is nothing to say.
 */
export function agentAge(s: Pick<Shipment, "status" | "receivedOn" | "sailing">, confirmedDay: string, today: string): { tone: "red" | "amber" | "plain"; text: string } | null {
  if (s.status === "in_box" && s.sailing && cutoffState(s.sailing.cutoffDate ?? null, today) === "passed") return { tone: "red", text: `Cut-off passed ${cutoffWords(s.sailing.cutoffDate!, today)}, not marked Loaded` };
  if (s.status !== "waiting_box") return null;
  if (s.receivedOn) {
    const days = daysSince(s.receivedOn, today);
    return days >= NO_BOX_DAYS ? { tone: "amber", text: `Received, ${days} days without a box` } : null;
  }
  return confirmedDay ? { tone: "plain", text: `Confirmed ${agoWords(daysSince(confirmedDay, today))}` } : null;
}

/** What "Tick all" ticks: the first ones, up to what the server takes at once. */
export const tickedAll = (ids: readonly string[]): string[] => ids.slice(0, LINK_AT_ONCE_MAX);
/** Nothing more can be ticked: said beside the ticks, in words. */
export const ticksFull = (ticked: number): boolean => ticked >= LINK_AT_ONCE_MAX;
export const TICKS_FULL_WORDS = `${LINK_AT_ONCE_MAX} are ticked: that is the most at once.`;

export const shipmentsWords = (n: number): string => `${n} ${n === 1 ? "shipment" : "shipments"}`;

/** A proposed box starts from the service's last sailing: its ports, hub and container; the vessel and the dates are new. */
export function proposalStart(sailings: readonly Sailing[], serviceId: string) {
  const last = sailings.filter((s) => s.serviceId === serviceId).at(-1);
  return { vessel: "", voyage: "", pol: last?.pol ?? "", pod: last?.pod ?? "", hub: last?.hub ?? "", containerType: last?.containerType ?? "", containerCount: 1 as number | null, cutoffDate: null as string | null, departureDate: null as string | null };
}

type Box = Pick<interfaces.AgentBoxProposal, "vessel" | "voyage" | "pol" | "pod" | "hub" | "containerType" | "containerCount" | "cutoffDate" | "departureDate">;
/** A proposed box as the form to approve it starts. */
export const boxForm = ({ vessel, voyage, pol, pod, hub, containerType, containerCount, cutoffDate, departureDate }: Box) => ({ vessel, voyage, pol, pod, hub, containerType, containerCount: containerCount as number | null, cutoffDate, departureDate });
/** Whether it was corrected before it is approved. */
export const boxChanged = (box: Box, form: ReturnType<typeof boxForm>): boolean => {
  const was = boxForm(box);
  return (Object.keys(was) as (keyof typeof was)[]).some((k) => (typeof form[k] === "string" ? form[k].trim() : form[k]) !== was[k]);
};

/** The places the service's sailings name, each once, to pick from. */
export const placesOf = (sailings: readonly Sailing[], serviceId: string, of: "pol" | "pod" | "hub"): string[] => [...new Set(sailings.filter((s) => s.serviceId === serviceId).map((s) => s[of]).filter(Boolean))];

/** A service's route; "" when neither end is given, so no lone arrow is shown. */
export const routeWords = (s: { origin: string; destination: string }): string => [s.origin, s.destination].filter(Boolean).join(" → ");

/** How long a request waits for our answer: "today", "1 day", "4 days"; red from the third day on. */
export function waitsWords(sinceDay: string, today: string): { text: string; late: boolean } {
  const days = Math.max(0, Math.round((Date.parse(today) - Date.parse(sinceDay)) / 86_400_000) || 0);
  return { text: days === 0 ? "since today" : `for ${days} ${days === 1 ? "day" : "days"}`, late: days >= NO_BOX_DAYS };
}

/** The agent's bookings, changes, charges and proposed boxes that wait on the service: they hold its closing and another agent on it. */
export const askedOf = (waiting: readonly { serviceId: string; asked: number; proposals: number; changes?: number; charges?: number }[], serviceId: string): number => waiting.reduce((n, w) => n + (w.serviceId === serviceId ? w.asked + w.proposals + (w.changes ?? 0) + (w.charges ?? 0) : 0), 0);
