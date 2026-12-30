import type { Tone } from "@/components/Badge";
import type { PillTone } from "@/components/Pill";
import type { MasterJobFiling } from "@/hooks/useMasterJobFilings";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { businessDateTime, formatDate } from "@/lib/date";
import { deadlineDayLabel } from "@/lib/shipmentDeadlines";

// The filings of a master job and its next deadline in words (Council Outlay 17, E1 and E3).

type NextDeadline = NonNullable<MasterJobItem["nextDeadline"]>;

const DEADLINE_NAMES: Record<NextDeadline["key"], string> = { closingDate: "Closing", vgmClosing: "VGM closing", siClosing: "SI closing", amsDeadline: "AMS deadline", isfDeadline: "ISF deadline" };

/** "SI closing tomorrow 12:00", "VGM closing in 4 days", "SI closing overdue 2 days", "VGM closing overdue since 10:00". */
export function nextDeadlineWords(due: MasterJobItem["nextDeadline"]): string {
  if (!due) return "";
  const late = due.state === "missed";
  const when = late && due.days === 0 ? `overdue since ${due.time}` : [deadlineDayLabel(due.days), late ? "" : due.time].filter(Boolean).join(" ");
  return `${DEADLINE_NAMES[due.key]} ${when}`;
}

export const DUE_TONES: Record<NextDeadline["state"], PillTone> = { missed: "red", urgent: "red", attention: "amber", ahead: "slate" };

/** The earliest first; those with nothing due last. */
export const compareNextDeadlines = (a: Pick<MasterJobItem, "nextDeadline">, b: Pick<MasterJobItem, "nextDeadline">): number => {
  const moment = ({ nextDeadline: d }: Pick<MasterJobItem, "nextDeadline">) => (d ? `${d.date} ${d.time || "24:00"}` : "9999");
  return moment(a).localeCompare(moment(b));
};

/** The deadline of a filing: "05.01.2027 12:00"; one counted from the ETD says so. */
export const dueWords = (f: Pick<MasterJobFiling, "date" | "time" | "workedOut">): string =>
  f.date ? [formatDate(f.date), f.time, f.workedOut && "(4 working days before the ETD)"].filter(Boolean).join(" ") : "No deadline entered";

/** The time left, once it matters: "tomorrow", "2 h 15 min left", "overdue 1 day". */
export function leftWords({ state, due, days, minutesLeft, time }: Pick<MasterJobFiling, "state" | "due" | "days" | "minutesLeft" | "time">): string {
  if (due === null || days === null || (state !== "open" && state !== "again")) return "";
  if (due === "missed" && days === 0) return `overdue since ${time}`;
  if (minutesLeft === null) return deadlineDayLabel(days);
  const hours = Math.floor(minutesLeft / 60);
  return `${[hours > 0 && `${hours} h`, `${minutesLeft % 60} min`].filter(Boolean).join(" ")} left`;
}

/** Where a filing stands, and how it is coloured. */
export function filingState(f: MasterJobFiling): { text: string; tone: Tone } {
  if (f.state === "sent") return { text: f.sent?.late ? "Sent late" : "Sent", tone: f.sent?.late ? "a" : "g" };
  if (f.state === "again") return { text: "Send again", tone: "r" };
  if (f.state === "not_needed") return { text: "Not needed", tone: "" };
  if (f.state === "left") return { text: "Not marked, has left", tone: "" };
  return { text: "To send", tone: f.due === "missed" || f.due === "urgent" ? "r" : f.due === "attention" ? "a" : "" };
}

/** "by Eva, 30.12.2026 10:15, for 2 shipments"; "" for one not sent. */
export const sentWords = ({ sent }: Pick<MasterJobFiling, "sent">): string =>
  sent ? [sent.byName && `by ${sent.byName}`, businessDateTime(sent.at), `for ${sent.shipments} ${sent.shipments === 1 ? "shipment" : "shipments"}`].filter(Boolean).join(", ") : "";
