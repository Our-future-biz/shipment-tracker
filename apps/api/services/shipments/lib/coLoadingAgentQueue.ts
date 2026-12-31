import type { AgentQueueStatus } from "../interfaces/interfaces";
import { jobsWords, markWords, sentences } from "./coLoadingAgentRecord";
import { stageHasLeft } from "./coLoadingSailing";

// The rules of the queue of a handling agent who runs the consolidation (owner's request and answers, 31 Dec 2026):
// on an import service we confirm cargo to the agent, and the agent puts it in the boxes, at once. On an export
// service it books onto a sailing and we accept, as before (lib/coLoadingBooking). Pure.

/** The agent at the origin fills the boxes itself: import services only. */
export const agentRunsBoxes = (service: { direction: string }): boolean => service.direction.trim().toLowerCase() === "import";

/** The most bookings one agent has waiting for us on one service, and the most proposed boxes. */
export const ASKED_MAX = 200;
export const PROPOSALS_MAX = 20;
/** The most requests one account of an agent sends in a day: bookings, changes and proposed boxes together (services/coLoadingAgentLimit). */
export const AGENT_DAILY_MAX = 100;
/** How long a refused booking or proposal stays on the agent's list. */
export const REFUSED_SHOWN_DAYS = 30;
/** How long the bell keeps what the agent did, unless it is taken off. */
export const ACTS_SHOWN_DAYS = 14;
export const REFUSE_REASON_MAX = 300;
export const PROPOSAL_NOTE_MAX = 500;

/** Where a confirmed shipment stands, from its link to a sailing. */
export function queueStatus(s: { cancelled: boolean; sailing: { stage: string; loadState: string } | null }): AgentQueueStatus {
  if (s.cancelled) return "cancelled";
  if (!s.sailing) return "waiting_box";
  if (s.sailing.loadState === "short_shipped") return "short_shipped";
  if (stageHasLeft(s.sailing.stage)) return "sailed";
  return s.sailing.loadState === "loaded" ? "loaded" : "in_box";
}

type Meter = { used: number; max: number } | null;
const n = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 1 });

/**
 * Why the agent cannot put this cargo in the box, or null: it may pass the planning limit, never the containers' own
 * inside volume or greatest weight (owner's answer). A box whose capacity is not known is not held. Our own people
 * overfill by hand as before. `then`: what the agent can do instead.
 */
export function overRealBox(box: { volume: Meter; weight: Meter }, added: { volumeCbm: number; weightKg: number }, then = "Nothing was changed. Pick another box, or propose a new one."): string | null {
  const over = (meter: Meter, more: number, unit: string) => {
    if (!meter || more <= 0 || meter.used + more <= meter.max + 1e-6) return "";
    return `${n(meter.used + more)} of at most ${n(meter.max)} ${unit}`;
  };
  const parts = [over(box.volume, added.volumeCbm, "cbm"), over(box.weight, added.weightKg, "kg")].filter(Boolean);
  return parts.length > 0 ? `This does not fit in the box: ${parts.join(" and ")}. ${then}` : null;
}

/** Why the agent cannot put cargo in this box, or null: only while it is open and its departure date has not passed. */
export function boxTakesNoCargo(sailing: { stage: string; departureDate: string | null }, today: string): string | null {
  if (sailing.stage !== "open") return "This box is closed for cargo: nothing can be put in it.";
  return sailing.departureDate !== null && sailing.departureDate < today ? "The departure date of this box has passed: ask us before putting cargo in it." : null;
}

/** Why the agent cannot take these shipments out of the box or move them, or null. A Short-shipped one is moved at any stage: it was left behind. */
export function takeOutRefusal(stage: string, shipments: readonly { jobNumber: string; loadState: string; onMasterJob: boolean }[], doing: "take out" | "move"): string | null {
  const held = shipments.filter((s) => s.onMasterJob);
  if (held.length > 0) return `${held.map((s) => s.jobNumber).join(", ")} ${held.length === 1 ? "is" : "are"} on our Master Job of this box already: ask us to ${doing === "move" ? "move" : "take out"} ${held.length === 1 ? "it" : "them"}.`;
  if (stage === "open") return null;
  if (doing === "move" && shipments.every((s) => s.loadState === "short_shipped")) return null;
  return doing === "move" ? "This box is closed: only a Short-shipped shipment can be moved to another one." : "This box is closed: nothing can be taken out of it. Ask us.";
}

/** Why the agent cannot mark shipments of this box, or null: until it leaves; afterwards the marks are ours. */
export const markRefusal = (stage: string): string | null => (stageHasLeft(stage) ? "This box has left: ask us to correct what was loaded." : null);

/** The marks the agent gives: "booked" takes a mark back. */
export const AGENT_MARKS = ["booked", "loaded", "short_shipped"] as const;
export type AgentMark = (typeof AGENT_MARKS)[number];
export const isAgentMark = (v: unknown): v is AgentMark => (AGENT_MARKS as readonly unknown[]).includes(v);

/** What the agent did, for the record and the bell. `jobs`: the shipments' numbers; `said`: what was said with a mark. */
export function actWords(did: "put" | "out" | "moved" | "closed" | AgentMark, jobs: readonly string[], to = "", notes: readonly string[] = [], said = ""): string {
  const shown = jobsWords(jobs);
  const words =
    did === "closed" ? "Box closed for cargo" : did === "put" ? `Put in the box: ${shown}` : did === "out" ? `Taken out of the box: ${shown}` : did === "moved" ? `Moved to ${to}: ${shown}` : markWords(did, shown, said);
  return sentences(words, ...notes);
}

/** The latest calendar day anywhere on Earth at this moment (UTC+14), YYYY-MM-DD: an agent's own today is never after it. */
export const latestDayAnywhere = (at: Date): string => new Date(at.getTime() + 14 * 3_600_000).toISOString().slice(0, 10);

/** Why the day the agent gives for cargo that came in is not taken, or null: YYYY-MM-DD, not after `latest`. It is a day of the agent's own calendar, ahead of ours in the east. */
export function receivedDayProblem(day: string, latest: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) return "Give the day the cargo was received.";
  return day > latest ? "The day the cargo was received cannot be in the future." : null;
}

/** Why a service is not taken from its handling agent, or null: shipments still with it leave its list, which is agreed to first (Council Outlay 18, R7). */
export const stillWithAgentRefusal = (jobs: readonly string[]): string | null =>
  jobs.length > 0
    ? `${jobs.length} ${jobs.length === 1 ? "shipment is" : "shipments are"} still with this handling agent (${jobs.slice(0, 5).join(", ")}${jobs.length > 5 ? ` and ${jobs.length - 5} more` : ""}): ${jobs.length === 1 ? "it leaves" : "they leave"} its list, and no other agent gets ${jobs.length === 1 ? "it" : "them"} until the shipment names that agent. Open the dialog again and agree to it, or take ${jobs.length === 1 ? "it" : "them"} back first.`
    : null;

type ProposedBox = { vessel: string; voyage: string; pol: string; pod: string; hub: string; containerType: string; containerCount: number; cutoffDate: string | null; departureDate: string | null };
/** What we corrected on a proposed box before we approved it: "2 containers (was 1), departure 05.01.2027 (was none)"; "" for nothing. */
export function boxCorrectionsWords(was: ProposedBox, now: ProposedBox): string {
  const day = (d: string | null) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : "none");
  const name = (b: ProposedBox) => [b.vessel, b.voyage].filter(Boolean).join(" ");
  const parts: [string, string, string][] = [
    ["sailing", name(was), name(now)],
    ["Port of Loading", was.pol, now.pol],
    ["Port of Discharge", was.pod, now.pod],
    ["HUB", was.hub, now.hub],
    ["container", was.containerType, now.containerType],
    ["number of containers", String(was.containerCount), String(now.containerCount)],
    ["cut-off", day(was.cutoffDate), day(now.cutoffDate)],
    ["departure", day(was.departureDate), day(now.departureDate)],
  ];
  return parts.filter(([, before, after]) => before !== after).map(([what, before, after]) => `${what} ${after} (was ${before})`).join(", ");
}

export function refuseReasonProblem(reason: string): string | null {
  const text = reason.trim();
  if (!text) return "Say why it is refused: the agent sees it.";
  return text.length > REFUSE_REASON_MAX ? `Keep the reason to ${REFUSE_REASON_MAX} characters.` : null;
}
