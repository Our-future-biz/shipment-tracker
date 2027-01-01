import type { AgentQueueShipment } from "@/hooks/useCoLoadingServices";
import { formatDayWords } from "@/lib/date";
import { mailtoLink } from "@/lib/mailto";
import { agentHomeHref } from "./agentPortal";
import { agentAge, shipmentsWords } from "./agentQueue";
import { holdWords } from "./agentRecord";
import { cutoffText } from "./sailings";

// Our reminder to a handling agent of the cargo that waits with it (Council Outlay 18, T4): which shipments, and the text to start from. Pure.

export const REMINDER_SUBJECT_MAX = 200;
export const REMINDER_TEXT_MAX = 10_000;
/** More are only counted: the text stays short enough to read, and to store. */
const LISTED_MAX = 40;
/** A longer link is cut or refused by some mail programs. */
const MAILTO_MAX = 1900;

type Shipment = Pick<AgentQueueShipment, "id" | "jobNumber" | "houseBolNumber" | "shipper" | "consignee" | "status" | "receivedOn" | "sailing" | "hold">;

const WAITS = {
  receive: "Not marked as received in your warehouse:",
  box: "Received, in no box yet:",
  cutoff: "The cut-off has passed and they are not marked as loaded:",
  hold: "On hold:",
} as const;
type Wait = keyof typeof WAITS;

/** What a shipment waits for from the agent; null for nothing we would remind it of. */
export function waitsFor(s: Shipment, today: string): Wait | null {
  if (s.status === "in_box") return agentAge(s, "", today)?.tone === "red" ? "cutoff" : null;
  if (s.status !== "waiting_box") return null;
  return s.hold ? "hold" : s.receivedOn ? "box" : "receive";
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const line = (s: Shipment, wait: Wait) =>
  `- ${[
    s.jobNumber || "(no number yet)",
    s.houseBolNumber && `HBL ${s.houseBolNumber}`,
    [s.shipper, s.consignee].filter(Boolean).map((p) => cut(p, 30)).join(" → "),
    wait === "box" && s.receivedOn && `received ${formatDayWords(s.receivedOn)}`,
    wait === "hold" && s.hold && cut(holdWords(s.hold), 100),
    wait === "cutoff" && s.sailing && `box ${s.sailing.name}, cut-off ${cutoffText(s.sailing.cutoffDate, s.sailing.cutoffTime, formatDayWords)}`,
  ]
    .filter(Boolean)
    .join(", ")}`;

/** The text to start from, in plain English: the shipments by what they wait for, and the link to the portal. `by`: who signs it. */
export function reminderDraft(shipments: readonly Shipment[], service: { id: string; name: string }, by: string, origin: string, today: string): { subject: string; text: string } {
  const waiting = shipments.flatMap((s) => {
    const wait = waitsFor(s, today);
    return wait ? [{ s, wait }] : [];
  });
  const listed = (Object.keys(WAITS) as Wait[]).flatMap((wait) => waiting.filter((w) => w.wait === wait)).slice(0, LISTED_MAX);
  const blocks = (Object.keys(WAITS) as Wait[]).flatMap((wait) => {
    const own = listed.filter((w) => w.wait === wait);
    return own.length > 0 ? [WAITS[wait], ...own.map((w) => line(w.s, wait)), ""] : [];
  });
  const more = waiting.length - listed.length;
  return {
    subject: cut(`Reminder: ${shipmentsWords(waiting.length)} on ${service.name}`, REMINDER_SUBJECT_MAX),
    text: [
      "Hello,",
      "",
      `Please look at ${waiting.length === 1 ? "this shipment" : "these shipments"} on ${service.name}:`,
      "",
      ...blocks,
      ...(more > 0 ? [`And ${more} more: they are all in the portal.`, ""] : []),
      "Please update them in the agent portal:",
      `${origin}${agentHomeHref(undefined, service.id)}`,
      "",
      "Thank you",
      ...(by ? [by] : []),
    ].join("\n"),
  };
}

/** The link that opens the user's mail program; `whole` false: the text is too long for a link and has to be pasted. */
export function reminderMailto(to: readonly string[], subject: string, message: string): { href: string; whole: boolean } {
  const href = mailtoLink({ to: to.join(", "), subject, message });
  return href.length <= MAILTO_MAX ? { href, whole: true } : { href: mailtoLink({ to: to.join(", "), subject }), whole: false };
}

type Reminder = { at: string; byName: string; shipmentIds: string[] };
/** When the agent was last reminded of this shipment, or null. `reminders`: the latest first; `day` writes an instant's day. */
export function remindedOf(id: string, reminders: readonly Reminder[], day: (at: string) => string): string | null {
  const own = reminders.filter((r) => r.shipmentIds.includes(id));
  if (own.length === 0) return null;
  return `Reminded ${day(own[0]!.at)}${own[0]!.byName ? ` by ${own[0]!.byName}` : ""}${own.length > 1 ? ` · ${own.length} times in 30 days` : ""}`;
}
