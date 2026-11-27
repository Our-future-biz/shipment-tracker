// The company switch (Owl Council 3, T6 · D5): going live would have been a code change for every company at
// once - "superadmin" decided the menu, the pages and every Trucking call. Now a superadmin switches one company
// on, from a cut-over day, for its pilot desk (D1: 2-3 dispatchers and 2 managers; nobody named = all the
// company's people). Superadmins keep their way in always (the prototype, and preparing the hauliers, tariffs and
// service levels before the day). Pure.

export type TruckingMode = "off" | "on";

export interface TruckingSwitch {
  mode: TruckingMode;
  /** YYYY-MM-DD (Prague); "" = from the day it was set. */
  cutoverDay: string;
  /** The pilot people (user ids, lower case); empty = every admin, manager and user of the company. */
  pilotUserIds: string[];
}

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
  if (input.cutoverDay && (!DAY.test(input.cutoverDay) || Number.isNaN(Date.parse(`${input.cutoverDay}T00:00:00Z`)))) return "The cut-over day must be a date (YYYY-MM-DD), or empty for now";
  if (input.pilotUserIds.length > MAX_PILOT_PEOPLE) return `At most ${MAX_PILOT_PEOPLE} pilot people`;
  return null;
}

/**
 * Why a booking is not put on this existing job, or null: a job opened before the company's cut-over day finishes the
 * old way (T6) - its road transport is booked as it always was, and a new one is booked on a new job. Only once the
 * company is switched on; while it is off (the prototype) nothing is refused.
 */
export function jobBeforeCutoverRefusal(s: TruckingSwitch, job: { jobNumber: string; createdDay: string }): string | null {
  if (s.mode !== "on" || !s.cutoverDay || !job.createdDay || job.createdDay >= s.cutoverDay) return null;
  const d = s.cutoverDay;
  return `Job ${job.jobNumber} was opened before Trucking started here (${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}): it finishes the old way. Book the road transport on a new job.`;
}
