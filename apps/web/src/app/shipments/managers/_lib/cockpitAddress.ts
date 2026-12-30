import type { OpsCockpitDirection, OpsCockpitFilter, OpsCockpitMode, OpsCockpitReports, OpsCockpitRow, OpsCockpitTiles } from "@/hooks/useShipmentsManagersCockpit";

// Shipments → Managers keeps what it shows in its address - the tab (?tab=team, ?tab=money,
// ?tab=approvals, ?tab=settings), the mode (?mode=), the Trade Direction (?direction=), the Handled By person
// (?handledBy=), "My reports" (?reports=mine), the signal the Cockpit's cards are narrowed to
// (?signal=, read by _lib/cockpitSignals) and the one the Money tab's cards are (?msignal=, read by
// _lib/cockpitMoney) - so it survives a reload and can be linked to. This file reads that address,
// writes it, and builds the addresses the page leads to: the Shipments list behind a list tile, the
// shipment or the Master Job behind a row.

const SHIPMENTS_MANAGERS_PATH = "/shipments/managers";

/** Who opens the page; the server asks for the same roles (on the cockpit, on the money, and to answer each of the four approval queues). */
const SHIPMENTS_MANAGER_ROLES: readonly string[] = ["superadmin", "admin", "manager"];
export const canOpenShipmentsManagers = (user: { role: string } | null | undefined): boolean => !!user && SHIPMENTS_MANAGER_ROLES.includes(user.role);

export const OPS_MODES: { key: OpsCockpitMode; label: string }[] = [
  { key: "all", label: "All" },
  { key: "sea", label: "Sea" },
  { key: "air", label: "Air" },
  { key: "rail", label: "Rail" },
  { key: "road", label: "Road" },
];

export const OPS_DIRECTIONS: { value: OpsCockpitDirection; label: string }[] = [
  { value: "all", label: "All" },
  { value: "import", label: "Import" },
  { value: "export", label: "Export" },
  { value: "domestic", label: "Domestic" },
];

/** A row's mode in words; "" for a job with no Freight Mode (it gets no chip). */
export const modeLabel = (mode: string): string => OPS_MODES.find((m) => m.key !== "all" && m.key === mode)?.label ?? "";

export type ShipmentsManagersTab = "cockpit" | "team" | "money" | "approvals" | "settings";

const TABS: readonly ShipmentsManagersTab[] = ["cockpit", "team", "money", "approvals", "settings"];

/** The Handled By filter's value for the jobs nobody handles, in the address and in the request. */
export const NOBODY = "nobody";

/** The Handled By select's value for no filter. The address then names nobody at all; typed there by hand it means the same. */
export const EVERYONE = "everyone";

/** The tab an address names, or the cockpit. */
export const tabOf = (value: string | null): ShipmentsManagersTab => TABS.find((t) => t === value) ?? "cockpit";

/** The mode an address names, or All. */
export const modeOf = (value: string | null): OpsCockpitMode => OPS_MODES.find((m) => m.key === value)?.key ?? "all";

/** The Trade Direction an address names, or All. */
export const directionOf = (value: string | null): OpsCockpitDirection => OPS_DIRECTIONS.find((d) => d.value === value)?.value ?? "all";

/**
 * The Handled By person an address names: an e-mail in lower case (as the server's `people` has
 * it), "nobody", or null for everyone.
 */
export function handledByOf(value: string | null): string | null {
  const named = (value ?? "").trim().toLowerCase();
  return named && named !== EVERYONE ? named : null;
}

/** Whose jobs an address asks for: "mine" for the signed-in manager's reports - and the jobs of people who are no longer users - (?reports=mine), everyone's for anything else. */
export const reportsOf = (value: string | null): OpsCockpitReports => ((value ?? "").trim().toLowerCase() === "mine" ? "mine" : "all");

/**
 * The page's address, leaving out what is the default. `signal` is a signal family's key
 * (_lib/cockpitSignals) and `msignal` a money family's (_lib/cockpitMoney), null for none: each
 * tab keeps its own, so coming back to a tab finds its cards as they were left.
 */
export function shipmentsManagersHref({
  tab = "cockpit",
  mode = "all",
  direction = "all",
  handledBy = null,
  reports = "all",
  signal = null,
  msignal = null,
}: { tab?: ShipmentsManagersTab; signal?: string | null; msignal?: string | null } & Partial<OpsCockpitFilter> = {}): string {
  const params = new URLSearchParams();
  if (tab !== "cockpit") params.set("tab", tab);
  if (mode !== "all") params.set("mode", mode);
  if (direction !== "all") params.set("direction", direction);
  if (handledBy) params.set("handledBy", handledBy);
  if (reports === "mine") params.set("reports", "mine");
  if (signal) params.set("signal", signal);
  if (msignal) params.set("msignal", msignal);
  const qs = params.toString();
  return qs ? `${SHIPMENTS_MANAGERS_PATH}?${qs}` : SHIPMENTS_MANAGERS_PATH;
}

/**
 * The tiles that open the Shipments list: the list has a filter that lists exactly what they
 * count. Every other figure of the answer is counted by the cockpit's own rules (working days,
 * missed cut-offs, facts the list does not read), which no filter of the list repeats: those are
 * the signal tiles, and they narrow the cards on the page instead (_lib/cockpitSignals).
 */
export type OpsListTileKey = Extract<keyof OpsCockpitTiles, "active" | "noHandledBy" | "etdEtaMoved" | "notReleased" | "openClaims">;

/** A list tile; where it leads is tileHref. */
export interface ListTile {
  key: OpsListTileKey;
  label: string;
  /** What the tile counts, in one line, shown on hover. */
  hint: string;
  /** Its figure is red when it counts something. */
  danger?: boolean;
}

/** The list tiles, in the order they are drawn. */
export const LIST_TILES: readonly ListTile[] = [
  { key: "active", label: "Active jobs", hint: "Every job that is not invoiced or cancelled" },
  { key: "noHandledBy", label: "Nobody in Handled By", hint: "Active jobs with nobody in Handled By", danger: true },
  { key: "etdEtaMoved", label: "ETA Moved", hint: "An ETD or ETA moved in the last 7 days", danger: true },
  // Counted by the list's own rule (unbilled-arrivals), so the tile is the rows it opens.
  { key: "notReleased", label: "Arrived, not released for billing", hint: "Tax date reached (ATA, ATD or delivery) and the job is not in Billing yet" },
  // X8: an open claim outlives the job's billing - the list's tile=claims lists these same jobs.
  { key: "openClaims", label: "Open claims", hint: "Jobs with an open claim, invoiced or cancelled ones too" },
];

// The Shipments list's own filters that list what a tile counted (apps/api shipment.repository:
// TILE_PREDICATES, handledByMatch, the invoicing filter). The tiles count active jobs - but "Open
// claims", which counts every job with an open claim, Invoiced or cancelled too, as tile=claims
// lists them; a filter that is not narrowed to active jobs by itself (Handled By, unbilled
// arrivals) is joined by tile=active.
const TILE_FILTERS: Record<OpsListTileKey, Record<string, string>> = {
  active: { tile: "active" },
  noHandledBy: { tile: "active", handledBy: NOBODY },
  etdEtaMoved: { tile: "etamoved" },
  notReleased: { tile: "active", invoicing: "unbilled-arrivals" },
  openClaims: { tile: "claims" },
};

/**
 * What the "My reports" switch says on hover. Jobs whose Handled By is no longer a user are
 * counted in as well: a report who was deactivated must not take their jobs out of sight.
 */
export const MY_REPORTS_HINT = "Jobs handled by the people who report to you, and jobs whose Handled By is no longer a user";

/** What a list tile says on hover while "My reports" is on and it leads nowhere (tileHref). */
export const NO_LIST_FOR_MY_REPORTS = "The list cannot be narrowed to My reports: switch My reports off to open it.";

/**
 * The Shipments list behind a list tile, narrowed to the page's mode, Trade Direction and Handled
 * By person as the tile is; undefined where the list would not be what the tile counted. The
 * signal the cards are narrowed to does not go along: the list tiles do not change with it.
 * With "My reports" on there is no link: the list has no filter for whom somebody reports to, so
 * it would list everyone's jobs under a figure that counted only the reports'.
 */
export function tileHref(key: OpsListTileKey, page: OpsCockpitFilter): string | undefined {
  if (page.reports === "mine") return undefined;
  const filters = TILE_FILTERS[key];
  const params = new URLSearchParams(filters);
  if (filters.handledBy) {
    // "Nobody in Handled By" names its own. On a page narrowed to one person it counts none of
    // their jobs, and the list of the jobs nobody handles would not be what it counted: no link.
    if (page.handledBy && page.handledBy !== filters.handledBy) return undefined;
  } else if (page.handledBy) {
    params.set("handledBy", page.handledBy);
  }
  if (page.mode !== "all") params.set("mode", page.mode);
  // The list's own Trade Direction filter (?direction=, _lib/addressFilters), matched on the server
  // as the cockpit matches it, over every job - not a column filter over the rows the list loaded.
  if (page.direction !== "all") params.set("direction", page.direction);
  return `/shipments?${params}`;
}

/**
 * The Master Jobs list - its Active ones - narrowed as the page is, by the list's own ?mode=, ?direction= and
 * ?handledBy=; `look`: only those with a "needs a look" mark. Undefined with "My reports" on, as for tileHref.
 */
export function masterJobsHref({ mode, direction, handledBy, reports }: OpsCockpitFilter, look = false): string | undefined {
  if (reports === "mine") return undefined;
  const params = new URLSearchParams({
    ...(look ? { look: "1" } : {}),
    ...(mode !== "all" ? { mode } : {}),
    ...(direction !== "all" ? { direction } : {}),
    ...(handledBy ? { handledBy } : {}),
  }).toString();
  return params ? `/master-jobs?${params}` : "/master-jobs";
}

export const MASTER_JOB_TILE = { key: "masterJobsToLook", label: "Master Jobs to look at", hint: "Master Jobs not Done with a mark under Needs a look, by their own Handled By" } as const;

// The shipment page's tab (its ?tab=) where a row's first signal is worked on. Billing is worked
// on from Costs Breakdown; "details" is the tab the page opens on, so it needs no parameter.
const AREA_TAB: Record<OpsCockpitRow["area"], string | null> = {
  tracking: "tracking",
  customs: "customs",
  finance: "costs",
  details: null,
};

/** The shipment page's tab where a job's money is worked on: Costs Breakdown, as for the cockpit's finance rows. */
const MONEY_TAB = AREA_TAB.finance;

/** Where a row of the Money tab leads: the job's shipment, on its Costs tab. Every Money row is a job. */
export const moneyRowHref = (row: { id: string }): string => `/shipments/${encodeURIComponent(row.id)}${MONEY_TAB ? `?tab=${MONEY_TAB}` : ""}`;

// A Master Job is a row only while no shipment is linked to it, and Linked Shipments is the tab
// where one is linked (master-jobs MasterJobsView: ?open=<id>&tab=<key>).
const MASTER_JOB_TAB = "shipments";

export const masterJobHref = (id: string, tab?: string): string => `/master-jobs?${new URLSearchParams({ open: id, ...(tab ? { tab } : {}) })}`;

/**
 * Where a row leads. A job: its shipment (the page is addressed by the shipment's id), on the tab
 * its first signal belongs to. A Master Job: its page, opened inside Master Jobs by its id.
 */
export function rowHref(row: Pick<OpsCockpitRow, "id" | "area"> & Partial<Pick<OpsCockpitRow, "kind" | "tags">>): string {
  if (row.kind === "masterJob") return masterJobHref(row.id, MASTER_JOB_TAB);
  // A value the page does not know (a newer server) opens the shipment where it always opens.
  // A claim is worked on in a tab of its own, which the areas do not name.
  const tab = row.tags?.[0]?.kind === "claim" ? "claim" : (AREA_TAB[row.area] ?? null);
  return `/shipments/${encodeURIComponent(row.id)}${tab ? `?tab=${tab}` : ""}`;
}
