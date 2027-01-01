// Co-Loading's services as the module shows them: their words and the search through them.
// Pure, so it is tested without React. The server checks the same lists (api lib/coLoadingService).

import { businessDayOf } from "@/lib/date";
import { foldIncludesWords } from "@/lib/fold";

export const DIRECTION_OPTIONS = [
  { value: "import", label: "Import" },
  { value: "export", label: "Export" },
] as const;

export const MODE_OPTIONS = [
  { value: "sea_lcl", label: "Sea LCL" },
  { value: "sea_fcl", label: "Sea FCL" },
  { value: "air", label: "Air" },
  { value: "rail", label: "Rail" },
  { value: "road", label: "Road" },
] as const;

/** How often a service runs. */
export const FREQUENCY_OPTIONS = [
  { value: "weekly", label: "Weekly" },
  { value: "bi_weekly", label: "Bi-weekly" },
  { value: "ad_hoc", label: "Ad-hoc" },
] as const;

const labelOf = (options: readonly { value: string; label: string }[], value: string) => options.find((o) => o.value === value)?.label ?? value;

export const directionLabel = (value: string) => labelOf(DIRECTION_OPTIONS, value);
export const modeLabel = (value: string) => labelOf(MODE_OPTIONS, value);
export const frequencyLabel = (value: string) => labelOf(FREQUENCY_OPTIONS, value);

export interface ServiceWords {
  name: string;
  /** The shipments' Service Name it stands for: "ISHA". */
  serviceName: string;
  /** weekly | bi_weekly | ad_hoc */
  frequency: string;
  direction: string;
  mode: string;
  origin: string;
  destination: string;
  note: string;
}

/** The service's route, "Shanghai (CNSHA) → Prague (CZPRG)"; one end alone when only one is given. */
export function routeOf(s: Pick<ServiceWords, "origin" | "destination">): string {
  if (s.origin && s.destination) return `${s.origin} → ${s.destination}`;
  if (s.origin) return `From ${s.origin}`;
  if (s.destination) return `To ${s.destination}`;
  return "";
}

/** The line under the tile's name: "ISHA · Weekly · Import · Sea LCL · From Shanghai (CNSHA)", then the note. */
export const tileLine = (s: ServiceWords): string =>
  [s.serviceName, s.frequency && frequencyLabel(s.frequency), directionLabel(s.direction), modeLabel(s.mode), routeOf(s)].filter(Boolean).join(" · ");

/** The end of the lane the handling agent works at: the origin of an import, the destination of an export. */
export const agentEnd = (direction: string): string => (direction === "export" ? "destination" : "origin");

/** A field of Edit service a colleague changed meanwhile, as it is now: "Frequency is now Bi-weekly". */
export function serviceNowWords(now: Partial<ServiceWords>, key: keyof ServiceWords): string {
  const label: Record<keyof ServiceWords, string> = { name: "Name", serviceName: "Service Name", frequency: "Frequency", direction: "Direction", mode: "Mode", origin: "Origin", destination: "Destination", note: "Note" };
  const value = now[key] ?? "";
  const words = key === "frequency" ? frequencyLabel(value) : key === "direction" ? directionLabel(value) : key === "mode" ? modeLabel(value) : value;
  return `${label[key]} is now ${words || "empty"}`;
}

/**
 * The services the search finds: every word typed is in the name, the Service Name, the frequency, the
 * direction, the mode, the route or the note, whatever the case and the diacritics ("shanghai lcl" finds Import from
 * Shanghai, "isha" too, "tydenni" a "týdenní" one), as the main search reads them.
 */
export const searchServices = <T extends ServiceWords>(services: T[], query: string): T[] =>
  services.filter((s) => foldIncludesWords([s.name, s.serviceName, frequencyLabel(s.frequency), directionLabel(s.direction), modeLabel(s.mode), s.origin, s.destination, s.note].join(" "), query));

// ─── Who may make, close and reopen services, and what a closed one shows ───

/** Managers and higher make services (New Service), close and reopen them. The server checks the same. */
export const SERVICE_MANAGER_ROLES = ["superadmin", "admin", "manager"] as const;

export const canManageServices = (role: string | null | undefined): boolean =>
  !!role && (SERVICE_MANAGER_ROLES as readonly string[]).includes(role);

/** "Closed on 23.11.2026 by Lukas Slavik": when and by whom a closed service was closed. */
export function closedLine(s: { closedAt: string | null; closedByName: string }, formatDate: (iso: string) => string): string {
  if (!s.closedAt) return "";
  return `Closed on ${formatDate(businessDayOf(s.closedAt))}${s.closedByName ? ` by ${s.closedByName}` : ""}`;
}

/**
 * The services in the order the tiles show them: open ones first, closed ones (a manager's only)
 * after them, each in the order they came.
 */
export const tilesInOrder = <T extends { closedAt: string | null }>(services: T[]): T[] => [
  ...services.filter((s) => !s.closedAt),
  ...services.filter((s) => s.closedAt),
];

/**
 * Whether a shipment is a service's own: its Service Name is the service's, trimmed and in any case,
 * as the server lists them. Never for a service without a Service Name.
 */
export function isServiceShipment(shipmentServiceName: string | null | undefined, serviceName: string): boolean {
  const own = serviceName.trim().toLowerCase();
  return !!own && (shipmentServiceName ?? "").trim().toLowerCase() === own;
}

/**
 * A second open service of one lane, in words for its tile (Test Council S1-13): both count the
 * same waiting shipments and offer them to link. "" when it shares its lane with none. Only a manager is told to close one.
 */
export const sameLaneWords = (s: { sameLaneAs?: string | null }, isManager: boolean): string =>
  s.sameLaneAs ? `"${s.sameLaneAs}" is open too and takes the same shipments: both count them as waiting. ${isManager ? "Close one of the two." : "A manager can close one of the two."}` : "";

/** The most coordinators a service has (api lib/coLoadingAgentRecord COORDINATORS_MAX). */
export const COORDINATORS_MAX = 10;
/** The coordinators by name, in the order they were named; one who left the company is said to be a former user. */
export const coordinatorNames = (ids: readonly string[], users: readonly { id: string; email: string; displayName?: string | null }[]): string =>
  ids.map((id) => users.find((u) => u.id === id)).map((u) => (u ? u.displayName || u.email : "a former user")).join(", ");

/** After "Closed on ... by ...": what a closed service still takes, on its own page. */
export const closedServiceWords = (isManager: boolean): string =>
  isManager
    ? "Users no longer see its tile, and nothing new can be put in it until you reopen it. The Service and Money sections of Settings still work, and on its sailings the box costs, the customers told and screenings."
    : "Users no longer see its tile, and nothing new can be put in it until a manager reopens it. On its sailings, customers told and screenings can still be recorded.";

/** After "The service is closed:" in a sailing's header: what stands still, and what does not. */
export const closedSailingWords = (isManager: boolean): string =>
  `the sailing, its shipments and its checklist don't change until ${isManager ? "you reopen it" : "a manager reopens it"}. ${isManager ? "Box costs, customers told and screenings" : "Customers told and screenings"} can still be recorded.`;

/** Why Edit service keeps the Service Name, direction and mode locked: its sailings are read, could not be read, or are there; null when it has none. */
export type LaneLock = "reading" | "failed" | "sailings" | null;
export const laneLock = (read: { isLoading: boolean; isError: boolean; sailings: readonly unknown[] }): LaneLock =>
  read.sailings.length > 0 ? "sailings" : read.isLoading ? "reading" : read.isError ? "failed" : null;

export const LANE_LOCK_WORDS: Record<Exclude<LaneLock, null>, string> = {
  reading: "Reading the service's sailings: the Service Name, direction and mode can change only while it has none.",
  failed: "The service's sailings could not be read, so the Service Name, direction and mode stay locked. Close Settings and open it again to try once more.",
  sailings:
    "The Service Name, direction and mode stay as they are once the service has sailings: they decide its shipments, checklist and money. For another lane, close this service and create a new one.",
};
