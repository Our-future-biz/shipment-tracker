// The company switch (Owl Council 3, T6 · D5): going live would have been a code change for every company at
// once - "superadmin" decided the menu, the pages and every Trucking call. Now a superadmin switches one company
// on, from a cut-over day, for its pilot desk (D1: 2-3 dispatchers and 2 managers; nobody named = all the
// company's people). Superadmins keep their way in always (the prototype, and preparing the hauliers, tariffs and
// service levels before the day). Pure.

import { isRealYmd } from "../../../lib/businessDate";

export type TruckingMode = "off" | "on";

export interface TruckingSwitch {
  mode: TruckingMode;
  /** YYYY-MM-DD (Prague); "" = from the day it was set. */
  cutoverDay: string;
  /** The pilot people (user ids, lower case); empty = every admin, manager and user of the company. */
  pilotUserIds: string[];
  /** The company was switched On at some time, whatever its day and also when it is Off again now (Test Council S13-Q2). */
  everOn?: boolean;
}

/**
 * Whether the company was ever switched On: it is On, or its row still holds the day of an earlier On, or its
 * history shows one. From then on Trucking holds real haulier costs and invoices of this company, and finance
 * sees them in Accounts Payable - before the cut-over day (the rehearsal's orders) and after a switch Off alike.
 */
export const everSwitchedOn = (row: { mode: string; cutoverDay: string; events?: readonly { mode: string }[] | null } | null | undefined): boolean =>
  !!row && (row.mode === "on" || !!row.cutoverDay || (row.events ?? []).some((e) => e.mode === "on"));

export const OFF_SWITCH: TruckingSwitch = { mode: "off", cutoverDay: "", pilotUserIds: [] };

/** The roles of a company that work in Trucking once it is switched on (each endpoint keeps the roles it names). */
export const PILOT_ROLES: readonly string[] = ["admin", "manager", "user"];

/** At most this many pilot people (one desk, D1, with room for a second). */
export const MAX_PILOT_PEOPLE = 30;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The company works in Trucking today: switched on, and the cut-over day has come. */
export const truckingOpen = (s: TruckingSwitch | null | undefined, today: string): boolean => !!s && s.mode === "on" && (!s.cutoverDay || s.cutoverDay <= today);

/** Whether this person is on the company's pilot (named, or nobody named and their role works in Trucking). */
export const onPilot = (s: TruckingSwitch, userId: string, role: string | null | undefined): boolean =>
  PILOT_ROLES.includes(role ?? "") && (s.pilotUserIds.length === 0 || s.pilotUserIds.includes((userId ?? "").toLowerCase()));

export const NOT_OPEN = "Trucking Concept is not open to your account.";

/**
 * Why a call to Trucking's own endpoints is refused, or null: a superadmin always goes through; a company's
 * pilot people once the company is switched on and its cut-over day has come.
 */
export function truckingCallRefusal(role: string | null | undefined, userId: string, s: TruckingSwitch, today: string): string | null {
  if (role === "superadmin") return null;
  return truckingOpen(s, today) && onPilot(s, userId, role) ? null : NOT_OPEN;
}

/** Why this switch setting is not saved, or null. */
export function switchRefusal(input: { mode: string; cutoverDay: string; pilotUserIds: readonly string[] }): string | null {
  if (input.mode !== "off" && input.mode !== "on") return "Trucking is Off or On";
  // A real calendar day: Date.parse rolls 31 February over to March and let it through (Test Council S13-09).
  if (input.cutoverDay && (!DAY.test(input.cutoverDay) || !isRealYmd(input.cutoverDay))) return "The cut-over day must be a date (YYYY-MM-DD), or empty for now";
  if (input.pilotUserIds.length > MAX_PILOT_PEOPLE) return `At most ${MAX_PILOT_PEOPLE} pilot people`;
  return null;
}

/** On with nobody named opens Trucking to the whole company: it has to be said, not left empty by accident (Test Council S13-02). */
export const EVERYONE_NOT_CHOSEN = "Name the pilot people, or choose “Everyone in the company”: an empty list opens Trucking to every admin, manager and user";

/**
 * What a save of the switch keeps of what is stored (Test Council S13-02). Off is a pause, not a reset: the
 * pilot desk, its finance people and the cut-over day stay for the next On - switching back On as the form came
 * back used to open Trucking to the whole company and turn the first weeks' jobs into "old" jobs. On with no day
 * given keeps the day once set (only another day moves it); the very first On "from now" is today.
 */
export function switchToSave(
  stored: { cutoverDay: string; pilotUserIds: string[]; financeUserIds: string[] } | null,
  input: { mode: TruckingMode; cutoverDay: string; pilotUserIds: string[]; financeUserIds: string[] },
  today: string,
): { cutoverDay: string; pilotUserIds: string[]; financeUserIds: string[] } {
  if (input.mode === "off") return { cutoverDay: stored?.cutoverDay ?? "", pilotUserIds: stored?.pilotUserIds ?? [], financeUserIds: stored?.financeUserIds ?? [] };
  return { cutoverDay: input.cutoverDay || stored?.cutoverDay || today, pilotUserIds: input.pilotUserIds, financeUserIds: input.financeUserIds };
}

/**
 * Why a booking is not put on this existing job, or null: a job opened before the company's cut-over day finishes the
 * old way (T6) - its road transport is booked as it always was, and a new one is booked on a new job. Only once the
 * company is switched on; while it is off (the prototype) nothing is refused.
 */
export function jobBeforeCutoverRefusal(s: TruckingSwitch, job: { jobNumber: string; createdDay: string; otherDepartment?: string }): string | null {
  if (s.mode !== "on" || !s.cutoverDay || !job.createdDay || job.createdDay >= s.cutoverDay) return null;
  const d = s.cutoverDay;
  const started = `Job ${job.jobNumber} was opened before Trucking started here (${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}): it finishes the old way.`;
  // Another department's job (an ocean export's pre-carriage, say) usually carries the truck in its own price:
  // a new Road job for it would bill the customer for the truck a second time (Test Council S13-06).
  if (job.otherDepartment) {
    return `${started} It is a job of ${job.otherDepartment}: order its truck the old way and put the cost on this job (Costs Breakdown). Do not open a new job for it — the customer would be billed for the truck twice.`;
  }
  return `${started} Book the road transport on a new job.`;
}
