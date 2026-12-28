import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import type { controllers, interfaces } from "@/lib/api/client";
import { SHORT_DATE_FORMATS } from "@/lib/date";

dayjs.extend(customParseFormat);

// Users' absences (Council Outlay 11, D12) as the web shows and asks for them: Settings → Users (a
// manager or an admin for anybody of the company) and the user menu's "Away…" (everybody for
// themself). The server decides (apps/api services/auth lib/absenceRules): what is checked here is
// only what keeps an obviously wrong absence from being sent - the overlap with another absence,
// who may change whose, and whether the cover is still a user are the server's, and its refusals
// are shown as they come. Days are Prague days, YYYY-MM-DD, both ends included.

export type UserAbsence = interfaces.UserAbsenceItem;

/** The longest absence and note the server keeps (MAX_ABSENCE_DAYS, MAX_ABSENCE_NOTE). */
export const MAX_ABSENCE_DAYS = 366;
export const MAX_ABSENCE_NOTE = 500;

/** Whether the text is a day that exists, written as YYYY-MM-DD (2026-02-31 is not one). */
export const isDay = (day: string): boolean => dayjs(day, "YYYY-MM-DD", true).isValid();

/** "24.11.2026" of a YYYY-MM-DD day; "" for anything else. */
export const czDay = (day: string | null | undefined): string => (day && isDay(day) ? `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}` : "");

/** An absence's days: "24.11.2026–28.11.2026", or the one day it is. */
export const absenceDays = (a: Pick<UserAbsence, "fromDate" | "toDate">): string =>
  a.fromDate === a.toDate ? czDay(a.fromDate) : `${czDay(a.fromDate)}–${czDay(a.toDate)}`;

/** Who covers, in words: the cover's name (or e-mail), or "no cover". */
export const coverText = (a: Pick<UserAbsence, "coverName" | "coverEmail">): string => a.coverName?.trim() || a.coverEmail?.trim() || "no cover";

const sameId = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether the absence takes in `today`. */
export const isAwayOn = (a: Pick<UserAbsence, "fromDate" | "toDate">, today: string): boolean => a.fromDate <= today && a.toDate >= today;

/** The absences not yet over on `today` (the one in force and the coming ones), the earliest first. */
export function comingAbsences<A extends Pick<UserAbsence, "fromDate" | "toDate">>(list: readonly A[], today: string): A[] {
  return list.filter((a) => a.toDate >= today).sort((a, b) => (a.fromDate < b.fromDate ? -1 : a.fromDate > b.fromDate ? 1 : 0));
}

/** What Settings → Users says of one user: the absence they are on today, else the next one. */
export interface AwaySummary {
  /** Away today (amber), or an absence to come (grey). */
  now: boolean;
  /** "Away until 28.11.2026" · "Away 24.11.2026–28.11.2026". */
  text: string;
  /** "cover: Jana Nováková" · "no cover". */
  cover: string;
  absence: UserAbsence;
}

/** A user's current absence, else their next; null for none. */
export function awaySummary(list: readonly UserAbsence[], userId: string, today: string): AwaySummary | null {
  const mine = comingAbsences(
    list.filter((a) => sameId(a.userId, userId)),
    today,
  );
  const current = mine.find((a) => isAwayOn(a, today));
  if (current) return { now: true, text: `Away until ${czDay(current.toDate)}`, cover: coverLine(current), absence: current };
  const next = mine[0];
  return next ? { now: false, text: `Away ${absenceDays(next)}`, cover: coverLine(next), absence: next } : null;
}

// By the name, not the id: a cover deactivated since still stands in the absence by id, but covers nothing.
const coverLine = (a: UserAbsence) => (a.coverName?.trim() || a.coverEmail?.trim() ? `cover: ${coverText(a)}` : "no cover");

/** What the dialog's form holds: the days, the cover by e-mail (the user picker's value), the note. */
export interface AbsenceDraft {
  /** YYYY-MM-DD, "" for none - or, as it was typed, a text that is no day (typedDay): it is never sent. */
  fromDate: string;
  toDate: string;
  /** "" for nobody. */
  coverEmail: string;
  note: string;
}

export const EMPTY_DRAFT: AbsenceDraft = { fromDate: "", toDate: "", coverEmail: "", note: "" };

/** The form filled with an absence, to change it. */
export const draftOf = (a: UserAbsence): AbsenceDraft => ({ fromDate: a.fromDate, toDate: a.toDate, coverEmail: a.coverEmail ?? "", note: a.note ?? "" });

/** What a date field holds after typing: the day typed (5.1.2027, 05.01.2027) as YYYY-MM-DD, else the text itself, so that it is never mistaken for the day before it. */
export function typedDay(text: string): string {
  const day = dayjs(text.trim(), SHORT_DATE_FORMATS, true);
  return day.isValid() ? day.format("YYYY-MM-DD") : text;
}

/**
 * The last day away once the first one is changed: one before it is moved along, one click less for a one-day
 * absence. `picked` is the last day as the user chose it, so a first day on the way to another - typed digit by
 * digit, or picked by mistake - moves it only while it stands.
 */
export const lastDayAfter = (fromDate: string, picked: string): string => (isDay(picked) && isDay(fromDate) && picked < fromDate ? fromDate : picked);

/** Whether the form holds something closing it would lose. `editing`: the absence being changed, if one is. */
export function isDraftChanged(draft: AbsenceDraft, editing: UserAbsence | null): boolean {
  const start = editing ? draftOf(editing) : EMPTY_DRAFT;
  return (Object.keys(start) as (keyof AbsenceDraft)[]).some((field) => draft[field] !== start[field]);
}

/** A user as the cover is looked up. */
interface Person {
  id: string;
  email: string;
}

/** The id of the user an e-mail names (without regard to case); null for none. */
export function userIdOf(email: string, users: readonly Person[]): string | null {
  const named = email.trim().toLowerCase();
  if (!named) return null;
  return users.find((u) => u.email.trim().toLowerCase() === named)?.id ?? null;
}

const daysLong = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

// The cover is the one the changed absence already has: not checked again (nor by the server), and left out of the request.
const coverKept = (draft: AbsenceDraft, editing: UserAbsence | null) => !!draft.coverEmail.trim() && !!editing?.coverEmail && sameId(draft.coverEmail, editing.coverEmail);

const dayProblem = (day: string, which: string): string | null => {
  if (isDay(day)) return null;
  return day.trim() ? `"${day.trim()}" is not a date: write the ${which} day away like 5.1.2027` : `Pick the ${which} day away`;
};

/**
 * Why the form can't be sent yet, in the server's words where it has them; null when it can.
 * `absentUserId` is who is away; `users` the company's users the cover is picked from, null while they
 * are not read (nothing is then said about who is one); `editing` the absence being changed, if one is.
 */
export function absenceProblem(draft: AbsenceDraft, absentUserId: string, users: readonly Person[] | null, today: string, editing: UserAbsence | null = null): string | null {
  const days = dayProblem(draft.fromDate, "first") ?? dayProblem(draft.toDate, "last");
  if (days) return days;
  if (draft.toDate < draft.fromDate) return "An absence cannot end before it starts";
  if (daysLong(draft.fromDate, draft.toDate) > MAX_ABSENCE_DAYS) return `An absence can be at most ${MAX_ABSENCE_DAYS} days long`;
  // One that has begun may be shortened to past days of its own: back earlier than planned.
  const shortened = !!editing && draft.fromDate >= editing.fromDate && draft.toDate <= editing.toDate;
  if (draft.toDate < today && !shortened) return "An absence that is already over can't be recorded: the last day away must be today or later";
  if (draft.coverEmail.trim() && !coverKept(draft, editing)) {
    if (!users) return "The cover can't be checked: the list of users is not loaded";
    const cover = userIdOf(draft.coverEmail, users);
    if (!cover) return "The cover must be an active user of the company";
    if (sameId(cover, absentUserId)) return "The cover cannot be the person who is away";
  }
  if (draft.note.trim().length > MAX_ABSENCE_NOTE) return `The note is too long (at most ${MAX_ABSENCE_NOTE} characters)`;
  return null;
}

/**
 * A new absence as the server takes it. Recorded for oneself (`self`), the user is left out - the
 * server takes the caller - so a user never names an id the server would have to refuse.
 */
export function createRequest(draft: AbsenceDraft, absentUserId: string, self: boolean, users: readonly Person[]): controllers.AbsenceCreateRequest {
  const coverUserId = userIdOf(draft.coverEmail, users);
  return {
    ...(self ? {} : { userId: absentUserId }),
    fromDate: draft.fromDate,
    toDate: draft.toDate,
    ...(coverUserId ? { coverUserId } : {}),
    note: draft.note.trim(),
  };
}

/** A change of an absence: everything the form holds; a cover taken away is an explicit null (it clears it), one left as it was is left out. */
export function updateRequest(draft: AbsenceDraft, users: readonly Person[], editing: UserAbsence | null = null): controllers.AbsenceUpdateRequest {
  return {
    fromDate: draft.fromDate,
    toDate: draft.toDate,
    ...(coverKept(draft, editing) ? {} : { coverUserId: userIdOf(draft.coverEmail, users) }),
    note: draft.note.trim(),
  };
}

type Days = Pick<UserAbsence, "fromDate" | "toDate">;

/** The days `others` share with the draft's, each absence cut to them; none while the draft's are not picked. */
function sharedDays(draft: Pick<AbsenceDraft, "fromDate" | "toDate">, others: readonly Days[]): string[] {
  if (!isDay(draft.fromDate) || !isDay(draft.toDate) || draft.toDate < draft.fromDate) return [];
  return comingAbsences(
    others.filter((a) => a.fromDate <= draft.toDate && a.toDate >= draft.fromDate),
    draft.fromDate,
  ).map((a) => absenceDays({ fromDate: a.fromDate < draft.fromDate ? draft.fromDate : a.fromDate, toDate: a.toDate > draft.toDate ? draft.toDate : a.toDate }));
}

/**
 * What the cover picker says of one user before they are picked: the person who is away can't be; one who is
 * away on some of the same days still can (K24), so they are only marked. `absences`: the company's.
 */
export function coverMark(draft: Pick<AbsenceDraft, "fromDate" | "toDate">, absentUserId: string, userId: string, absences: readonly UserAbsence[]): { text: string; disabled: boolean } | null {
  if (sameId(userId, absentUserId)) return { text: "This is the person who is away", disabled: true };
  const days = sharedDays(
    draft,
    absences.filter((a) => sameId(a.userId, userId)),
  );
  return days.length ? { text: `Away too: ${days.join(", ")}`, disabled: false } : null;
}

/**
 * A warning - never a refusal - when the cover picked is away on some of the same days (K24): "Jana Nováková is away
 * 24.11.2026–26.11.2026 too: on those days nobody stands in." `coverAbsences`: the cover's own absences; the one
 * being changed is never among them (it is the absent person's). Null when the days are not picked yet, or the cover
 * is not away then.
 */
export function coverAwayWarning(draft: Pick<AbsenceDraft, "fromDate" | "toDate">, coverName: string, coverAbsences: readonly Pick<UserAbsence, "fromDate" | "toDate">[]): string | null {
  // Only the days both are away.
  const days = sharedDays(draft, coverAbsences);
  if (days.length === 0) return null;
  const oneDay = days.length === 1 && !days[0]!.includes("–");
  return `${coverName.trim() || "The cover"} is away ${days.join(", ")} too: on ${oneDay ? "that day" : "those days"} nobody stands in. Pick another cover, or record it as it is`;
}

/**
 * The line beside the cover picker: what the cover does (the cover job, every 15 minutes, sets it as
 * the Holiday Cover of the jobs the absent person handles that have none, and takes it off when the
 * absence is over - where it is still the one it set).
 */
export function coverHint(self: boolean, name: string): string {
  return self
    ? "While you are away, each active job you handle with no Holiday Cover gets this cover as its Holiday Cover (within 15 minutes), and loses it when you are back."
    : `While ${name.trim() || "this user"} is away, each active job they handle with no Holiday Cover gets this cover as its Holiday Cover (within 15 minutes), and loses it when they are back.`;
}
