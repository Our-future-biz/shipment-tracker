import { businessDay, businessMinutes } from "../../../lib/businessDate";
import { isWorkingDay } from "../../../lib/workingDays";

// The e-mails to a handling agent (Council Outlay 18, T4): its news at once or once a day, and our reminder. Plain text, in
// the agent's words only: never who of our people did it, nor why within our company. Pure.

/** How a line of the record goes to the agent by e-mail; "" when it does not - e-mail was off when it was written, or it is not for the agent. */
export type MailState = "" | "now" | "sent" | "daily";

/** The daily e-mail goes from 7:00 on a working day, Prague time; a run that comes late still sends it until 10:00. */
const DIGEST_FROM = 7 * 60;
const DIGEST_TO = 10 * 60;
export const digestDue = (at: Date): boolean => isWorkingDay(businessDay(at)) && businessMinutes(at) >= DIGEST_FROM && businessMinutes(at) < DIGEST_TO;

/** News older than this is not sent any more: it is in the portal. */
export const AT_ONCE_HOURS = 24;
export const DIGEST_DAYS = 7;
export const DIGEST_LINES = 50;

export const REMINDER_SUBJECT_MAX = 200;
export const REMINDER_TEXT_MAX = 10_000;
/** How long our own page shows when a shipment's agent was reminded. */
export const REMINDED_SHOWN_DAYS = 30;

const PORTAL = "/co-loading/agent";
export const portalUrl = (appUrl: string, at: { serviceId?: string; sailingId?: string | null }): string =>
  `${appUrl}${PORTAL}${at.sailingId ? `/${at.sailingId}` : at.serviceId ? `?service=${at.serviceId}` : ""}`;

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export interface MailLine {
  serviceId: string;
  service: string;
  sailingId: string | null;
  text: string;
}

const foot = (ourCompany: string) => ["", ourCompany || "Your forwarder", "", "You can switch these e-mails off on the first page of the portal."];

/** A refusal or an approved box, sent at once. */
export function atOnceMail(line: MailLine, ourCompany: string, appUrl: string): { subject: string; text: string } {
  return {
    subject: cut(oneLine(line.text), 120),
    text: ["Hello,", "", `${oneLine(line.text)}.`, `Service: ${oneLine(line.service)}`, "", "Open it in the agent portal:", portalUrl(appUrl, line), ...foot(ourCompany)].join("\n"),
  };
}

/** The daily e-mail, by service, the oldest first. `more`: how many are only in the portal. */
export function digestMail(lines: readonly MailLine[], more: number, ourCompany: string, appUrl: string): { subject: string; text: string } {
  const n = lines.length + more;
  const services = [...new Set(lines.map((l) => l.serviceId))];
  const blocks = services.flatMap((id) => {
    const own = lines.filter((l) => l.serviceId === id);
    return [oneLine(own[0]!.service), ...own.map((l) => `- ${oneLine(l.text)}`), ""];
  });
  return {
    subject: `Agent portal${ourCompany ? ` of ${oneLine(ourCompany)}` : ""}: ${n} new`,
    text: ["Hello,", "", "This is new on your services:", "", ...blocks, ...(more > 0 ? [`And ${more} more in the portal.`, ""] : []), "Open the agent portal:", portalUrl(appUrl, { serviceId: services.length === 1 ? services[0] : undefined }), ...foot(ourCompany)].join("\n"),
  };
}

/** Why a reminder cannot be sent or recorded, or null. */
export function reminderProblem(subject: string, text: string): string | null {
  if (!oneLine(subject) || !text.trim()) return "Write the subject and the text of the reminder.";
  if (subject.trim().length > REMINDER_SUBJECT_MAX) return `Keep the subject to ${REMINDER_SUBJECT_MAX} characters.`;
  return text.trim().length > REMINDER_TEXT_MAX ? `Keep the text to ${REMINDER_TEXT_MAX.toLocaleString("en-US")} characters.` : null;
}
export const reminderSubject = (subject: string): string => oneLine(subject);
