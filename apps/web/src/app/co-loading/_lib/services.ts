// Co-Loading's services as the module shows them: their words and the search through them.
// Pure, so it is tested without React. The server checks the same lists (api lib/coLoadingService).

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

/** A field of Edit service a colleague changed meanwhile, as it is now: "Frequency is now Bi-weekly". */
export function serviceNowWords(now: Partial<ServiceWords>, key: keyof ServiceWords): string {
  const label: Record<keyof ServiceWords, string> = { name: "Name", serviceName: "Service Name", frequency: "Frequency", direction: "Direction", mode: "Mode", origin: "Origin", destination: "Destination", note: "Note" };
  const value = now[key] ?? "";
  const words = key === "frequency" ? frequencyLabel(value) : key === "direction" ? directionLabel(value) : key === "mode" ? modeLabel(value) : value;
  return `${label[key]} is now ${words || "empty"}`;
}

/**
 * The services the search finds: every word typed is in the name, the Service Name, the frequency, the
 * direction, the mode, the route or the note, whatever the case ("shanghai lcl" finds Import from Shanghai, "isha" too).
 */
export function searchServices<T extends ServiceWords>(services: T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return services;
  return services.filter((s) => {
    const text = [s.name, s.serviceName, frequencyLabel(s.frequency), directionLabel(s.direction), modeLabel(s.mode), s.origin, s.destination, s.note].join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

// ─── Who may make, close and reopen services, and what a closed one shows ───

/** Managers and higher make services (New Service), close and reopen them. The server checks the same. */
export const SERVICE_MANAGER_ROLES = ["superadmin", "admin", "manager"] as const;

export const canManageServices = (role: string | null | undefined): boolean =>
  !!role && (SERVICE_MANAGER_ROLES as readonly string[]).includes(role);

/** "Closed on 23.11.2026 by Lukas Slavik": when and by whom a closed service was closed. */
export function closedLine(s: { closedAt: string | null; closedByName: string }, formatDate: (iso: string) => string): string {
  if (!s.closedAt) return "";
  return `Closed on ${formatDate(s.closedAt)}${s.closedByName ? ` by ${s.closedByName}` : ""}`;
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

/** A service as its shipments' list tells it from another of its Service Name. */
type NamedService = { id: string; serviceName: string; direction: string; closedAt?: string | null };

/**
 * Whether another open service has this one's Service Name and goes the other way (owner's decision, 29 Dec 2026: an
 * import and an export service may share one). Each then lists only the shipments going its own way.
 */
export const hasOppositeService = (service: NamedService, all: readonly NamedService[]): boolean =>
  all.some((s) => s.id !== service.id && !s.closedAt && s.direction !== service.direction && isServiceShipment(s.serviceName, service.serviceName));

/** Whether a shipment says it goes the other way than `direction` ("import" | "export"); one with no direction does not. */
export function goesOtherWay(tradeDirection: string | null | undefined, direction: string): boolean {
  const way = (tradeDirection ?? "").trim().toLowerCase();
  return (way === "import" || way === "export") && way !== direction.trim().toLowerCase();
}

/**
 * A second open service of one lane, in words for its tile (Test Council S1-13): both count the
 * same waiting shipments and offer them to link. "" when it shares its lane with none.
 */
export const sameLaneWords = (s: { sameLaneAs?: string | null }): string =>
  s.sameLaneAs ? `"${s.sameLaneAs}" is open too and takes the same shipments: both count them as waiting. Close one of the two.` : "";
