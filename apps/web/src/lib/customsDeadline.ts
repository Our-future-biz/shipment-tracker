import dayjs, { type Dayjs } from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { isCancelled } from "./enums";

dayjs.extend(utc);
dayjs.extend(timezone);

/** Customs deadlines are Prague wall times ("YYYY-MM-DD HH:mm"), as the server reads them. */
export const CUSTOMS_TIMEZONE = "Europe/Prague";

/** The moment a customs deadline falls on, whatever the viewer's own timezone; null when unreadable. */
export function customsDeadlineAt(deadline: string | null | undefined): Dayjs | null {
  // Text that is no date (old data) is read as none: dayjs.tz throws on it, and the page with it.
  if (!deadline || !/^\d{4}-\d{2}-\d{2}/.test(deadline) || !dayjs(deadline).isValid()) return null;
  const at = dayjs.tz(deadline, "YYYY-MM-DD HH:mm", CUSTOMS_TIMEZONE);
  return at.isValid() ? at : null;
}

/** Whether customs is late: an Urgent shipment past its deadline, not released yet and not cancelled (as the server counts the urgent ones). */
export function customsOverdue(
  shipment: { customsPriority?: string | null; customsStatus?: string | null; customsDeadline?: string | null; status?: string | null },
  now: Date,
): boolean {
  if (shipment.customsPriority !== "Urgent" || shipment.customsStatus === "Customs Cleared/Released" || isCancelled(shipment.status)) return false;
  return !!customsDeadlineAt(shipment.customsDeadline)?.isBefore(now);
}

/** Further ahead than this a deadline is more likely a mistyped year. */
const FAR_AHEAD_DAYS = 365;

/** What to check about a deadline before it is saved ("" when nothing): a warning, never a stop. */
export function customsDeadlineWarning(deadline: string, now: Date): string {
  const at = customsDeadlineAt(deadline);
  if (!at) return "";
  if (at.isBefore(now)) return "This deadline has already passed. You can still save it.";
  return at.diff(now, "day") > FAR_AHEAD_DAYS ? "This deadline is more than a year away: check the year. You can still save it." : "";
}
