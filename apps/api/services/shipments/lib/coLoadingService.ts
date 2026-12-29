// Co-Loading's services: the consolidation hub customer service works in, one service per
// lane ("Import from Shanghai"). A service is made in the Co-Loading module; the shipments in it
// come from the Shipments module later. Pure, so it is tested without the database.

export const CO_LOADING_DIRECTIONS = ["import", "export"] as const;
export type CoLoadingDirection = (typeof CO_LOADING_DIRECTIONS)[number];

export const CO_LOADING_MODES = ["sea_lcl", "sea_fcl", "air", "rail", "road"] as const;
export type CoLoadingMode = (typeof CO_LOADING_MODES)[number];

/**
 * The Service Names a service is picked from: a shipment's Service Name list (the web's
 * DROPDOWN_OPTIONS["Service Name"], columnConfig), the same two. A service carries one, so it knows
 * the shipments that are its own.
 */
export const CO_LOADING_SERVICE_NAMES = ["ISHA", "Domestic"] as const;

/** How often the service runs: weekly, every two weeks, or when there is cargo for it. */
export const CO_LOADING_FREQUENCIES = ["weekly", "bi_weekly", "ad_hoc"] as const;
export type CoLoadingFrequency = (typeof CO_LOADING_FREQUENCIES)[number];

/** What a new service is made from, as typed in the form. */
export interface CoLoadingServiceInput {
  name: string;
  serviceName: string;
  frequency: string;
  direction: string;
  mode: string;
  origin?: string;
  destination?: string;
  note?: string;
}

/** A service as it is saved: every field trimmed, the optional ones "" when left out. */
export interface CoLoadingServiceValues {
  name: string;
  serviceName: string;
  frequency: CoLoadingFrequency;
  direction: CoLoadingDirection;
  mode: CoLoadingMode;
  origin: string;
  destination: string;
  note: string;
}

export const NAME_MAX = 80;
/** The most characters a service's note takes. The API takes four times as many bytes, so a Czech note is judged by its characters here. */
export const NOTE_MAX = 1000;

const isOneOf = <T extends string>(list: readonly T[], value: string): value is T => (list as readonly string[]).includes(value);

/** The values to save, or what is wrong with the input, in words for the form. */
export function checkServiceInput(input: CoLoadingServiceInput): { values: CoLoadingServiceValues } | { error: string } {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (!name) return { error: "Give the service a name." };
  if (name.length > NAME_MAX) return { error: `The name can be at most ${NAME_MAX} characters.` };
  const serviceName = input.serviceName.trim();
  if (!isOneOf(CO_LOADING_SERVICE_NAMES, serviceName)) return { error: "Pick the Service Name." };
  if (!isOneOf(CO_LOADING_FREQUENCIES, input.frequency)) return { error: "Pick the frequency." };
  if (!isOneOf(CO_LOADING_DIRECTIONS, input.direction)) return { error: "Pick Import or Export." };
  if (!isOneOf(CO_LOADING_MODES, input.mode)) return { error: "Pick the mode of transport." };
  const note = (input.note ?? "").trim();
  if (note.length > NOTE_MAX) return { error: `The note can be at most ${NOTE_MAX.toLocaleString("en-US")} characters.` };
  return {
    values: {
      name,
      serviceName,
      frequency: input.frequency,
      direction: input.direction,
      mode: input.mode,
      origin: (input.origin ?? "").trim(),
      destination: (input.destination ?? "").trim(),
      note,
    },
  };
}

// ─── Who may make, close and reopen services, and what a closed one means ───

/** Managers and higher make services with New Service, and close and reopen them. */
export const CO_LOADING_MANAGER_ROLES = ["superadmin", "admin", "manager"] as const;

export const canManageServices = (role: string): boolean => (CO_LOADING_MANAGER_ROLES as readonly string[]).includes(role);

/**
 * The services `role` sees as tiles: a manager all of them, closed ones too (to reopen them), anybody
 * else the open ones only. A closed service stays in the app; only its tile is hidden from users.
 */
export const servicesSeenBy = <T extends { closedAt: Date | null }>(services: T[], role: string): T[] =>
  canManageServices(role) ? services : services.filter((s) => s.closedAt === null);

/**
 * Why nothing new can be put in a service, or null when it is open. Every write of a service's data
 * (its shipments, once they come from the Shipments module) asks this first.
 */
export const closedServiceError = (s: { name: string; closedAt: Date | null }): string | null =>
  s.closedAt === null ? null : `"${s.name}" is closed. Nothing new can be put in it until a manager reopens it.`;

// ─── One open service per Service Name, direction and kind of freight ───

/** A service as its lane is judged: the Service Name it finds its shipments by, its direction and its mode of transport. */
export interface ServiceLane {
  serviceName: string;
  /** "import" | "export" */
  direction: string;
  mode: string;
}

// The kind of freight a service's box takes. Sea LCL and Sea FCL both take sea freight (oddInBox,
// lib/coLoadingSailing), so the two would share the LCL shipments of one Service Name.
const FREIGHT_OF: Record<string, { key: string; words: string }> = {
  sea_lcl: { key: "sea", words: "sea freight" },
  sea_fcl: { key: "sea", words: "sea freight" },
  air: { key: "air", words: "air freight" },
  rail: { key: "rail", words: "rail freight" },
  road: { key: "road", words: "road freight" },
};

const laneKey = (s: ServiceLane) => `${s.serviceName.trim().toLowerCase()} ${s.direction} ${FREIGHT_OF[s.mode]?.key ?? s.mode}`;

/**
 * The open service that already takes this Service Name's shipments going the same way by the same kind
 * of freight, or null (Owl Council 2, M2). A service finds its shipments by Service Name (read trimmed,
 * in any case), and its box takes its own direction and kind of freight only: two open services alike in
 * all three would both count the same shipments as waiting and both offer to link them. An import and an
 * export service may share a Service Name (owner's decision, 29 Dec 2026). A closed service takes
 * nothing new, so it is no clash. `exceptId`: the service itself, when it is the one being reopened.
 */
export function sameLaneService<T extends ServiceLane & { id: string; closedAt: Date | null }>(services: readonly T[], lane: ServiceLane, exceptId?: string): T | null {
  const wanted = laneKey(lane);
  return services.find((s) => s.id !== exceptId && s.closedAt === null && laneKey(s) === wanted) ?? null;
}

type ServiceRun = { serviceName: string; direction: string; mode: string };

/** Whether an edit changes a service's Service Name (read as the lane reads it), direction or mode. */
export const serviceRunChanges = (before: ServiceRun, after: ServiceRun): boolean =>
  before.serviceName.trim().toLowerCase() !== after.serviceName.trim().toLowerCase() || before.direction !== after.direction || before.mode !== after.mode;

/** What a manager is told when an edit would change the Service Name, direction or mode of a service with sailings. */
export const SERVICE_RUN_LOCKED =
  "The Service Name, direction and mode can't change once the service has sailings: they decide its shipments, checklist and money. Close it and create a new service instead.";

/**
 * Why an edit of a service is refused, or null. A service's Service Name, direction and mode say which
 * shipments are its, which checklist and money its sailings go by and what Master Jobs they make: once
 * it has a sailing they stay as they are (a service for another lane is a new service). Its name,
 * frequency, origin, destination and note can always change.
 */
export function serviceEditProblem(before: ServiceRun, after: ServiceRun, sailings: number): string | null {
  return sailings > 0 && serviceRunChanges(before, after) ? SERVICE_RUN_LOCKED : null;
}

/** What a manager is told when a second open service of a lane is refused, naming the one that has it. */
export const sameLaneError = (taken: ServiceLane & { name: string }): string =>
  `"${taken.name}" is open and already takes the ${taken.serviceName.trim()} ${taken.direction} shipments by ${FREIGHT_OF[taken.mode]?.words ?? taken.mode}. A second open service would claim the same shipments: use that one, or close it first.`;

/**
 * The Co-Loading service a quote names, as a booking made from it is put on that service's waiting list (Owl Council 2,
 * L2): only a Sea LCL quote's `coLoadingServiceId`, and only an id; null for any other quote.
 */
export function quoteCoLoadingServiceId(quoteData: unknown): string | null {
  if (!quoteData || typeof quoteData !== "object" || Array.isArray(quoteData)) return null;
  const q = quoteData as Record<string, unknown>;
  const id = typeof q.coLoadingServiceId === "string" ? q.coLoadingServiceId.trim() : "";
  return q.serviceType === "Sea LCL" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id.toLowerCase() : null;
}
