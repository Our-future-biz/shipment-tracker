// A Co-Loading service's page (Council Outlay 19, K10): its four tabs, the sections of its Settings window, and its list
// of sailings in groups. Pure, so it is tested without React.

import { onTheWater } from "./attention";
import { sailingsInOrder, stageBehind } from "./sailings";

export const SERVICE_TABS = [
  { key: "work", label: "Work" },
  { key: "agent", label: "Agent" },
  { key: "shipments", label: "Shipments" },
  { key: "figures", label: "Figures" },
] as const;
export type ServiceTab = (typeof SERVICE_TABS)[number]["key"];

/** A service worked without a handling agent has no Agent tab. */
export const serviceTabsFor = (hasAgent: boolean) => SERVICE_TABS.filter((t) => hasAgent || t.key !== "agent");

/** The tab an address asks for (?tab=), Work for anything else. */
export const serviceTabOf = (asked: string | null, hasAgent: boolean): ServiceTab => serviceTabsFor(hasAgent).find((t) => t.key === asked)?.key ?? "work";

/** A tab's name, with how much waits for an answer in it: "Agent (3)". */
export const serviceTabLabel = (t: { label: string }, waiting: number): string => (waiting > 0 ? `${t.label} (${waiting})` : t.label);

export const SETTINGS_SECTIONS = [
  { key: "service", label: "Service" },
  { key: "money", label: "Money" },
  { key: "inland", label: "Inland weight" },
  { key: "transit", label: "Transit days" },
  { key: "deliver", label: "Deliver cargo to" },
  { key: "agent", label: "Handling agent" },
  { key: "coordinators", label: "Coordinators" },
  { key: "close", label: "Close service" },
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]["key"];

/** What can be changed on a service: a closed one keeps only its name and its money, and can be reopened. */
export const settingsSectionsFor = (closed: boolean): { key: SettingsSection; label: string }[] =>
  SETTINGS_SECTIONS.filter((s) => !closed || ["service", "money", "close"].includes(s.key)).map((s) => (closed && s.key === "close" ? { ...s, label: "Reopen service" } : s));

type Listed = { stage?: string | null; direction?: string | null; departureDate: string | null; cutoffDate?: string | null; createdAt: string; agentBookings?: number };

/**
 * The list of sailings in groups: those to work on - late or with a booking of the agent to answer first, then those to
 * come, the soonest first - those on the water, and those that are done, the last one to leave first.
 */
export function sailingGroups<T extends Listed>(sailings: readonly T[], today: string): { ahead: T[]; water: T[]; done: T[] } {
  const { coming, departed } = sailingsInOrder(sailings, today);
  const behind = departed.filter((s) => stageBehind(s, today) || !!s.agentBookings);
  const left = departed.filter((s) => !behind.includes(s));
  return { ahead: [...behind, ...coming], water: left.filter(onTheWater), done: left.filter((s) => !onTheWater(s)) };
}

/** How many sailings that are done the page starts with (api lib/coLoadingServicePage LEFT_SHOWN), and how many more a click adds. */
export const LEFT_SHOWN = 8;
export const OLDER_STEP = 20;

/** "Show 20 older sailings (34 in all)", "Show the 5 older sailings". */
export const olderWords = (older: number): string =>
  older > OLDER_STEP ? `Show ${OLDER_STEP} older sailings (${older} in all)` : older === 1 ? "Show the 1 older sailing" : `Show the ${older} older sailings`;
