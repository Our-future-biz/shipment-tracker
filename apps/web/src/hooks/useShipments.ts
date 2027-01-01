"use client";

import { useState, useMemo, useCallback } from "react";
import { useMessages } from "@/lib/toast";
import { useIsMutating, useQuery, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { invalidateQuoteLists } from "./useSalesQuotes";
import { NEEDS_ATTENTION_KEY } from "./useShipmentsNeedingAttention";
import { INVOICE_KEYS } from "./useInvoiceQueue";
import { FX_KEYS } from "./useFx";
import { invoicingKeys } from "./useInvoicing";
import { customerShipmentFinancialsKeys, SHIPMENT_LIST_MONEY_KEY } from "./useCustomerShipmentFinancials";
import { CO_LOADING_KEY } from "./useCoLoadingServices";
import { api } from "@/lib/api";
import { saveProblem } from "@/lib/changedMeanwhile";
import { namesCustomsOffice } from "@/lib/customsOffices";
import { loadTypeLabel } from "@/lib/enums";
import { sendHeld } from "@/lib/heldSaves";
import { dropFromPlaces } from "@/lib/listPlace";
import { writeOrLookAgain } from "@/lib/masterJobLink";
import { CONTACT_ID_FIELD, isContactField, linkHeldTo } from "@/lib/partyLinks";
import { dayEditWarning } from "@/app/shipments/[jobNumber]/tabs/tracking/milestoneFollowUp";
import { statusLabel } from "@/lib/shipmentStatus";
import { CARRIER_BL_IN_HAND, carrierBlInHandText, COLUMNS, COLUMN_MAP, getComputedValue, COMPUTED_COLUMNS, dateTimeUpdate, joinDateTime } from "@/lib/columnConfig";
import type { interfaces, controllers } from "@/lib/api/client";

export type ShipmentItem = interfaces.ShipmentItem;

// What is cached under ["shipments"]: pages of the list, and a shipment read on its own (useShipment).
type CachedShipments = { data?: ShipmentItem[]; shipment?: ShipmentItem };

// Get the display value for a column from a shipment record
export function getFieldValue(shipment: ShipmentItem, key: string): string {
  // Computed columns
  if (COMPUTED_COLUMNS.has(key)) {
    const rowData = buildRowData(shipment);
    return getComputedValue(key, rowData);
  }

  // The Co-Loading sailing the job is on comes with its ids: the cell shows its name.
  if (key === "sailing") return shipment.sailing?.name ?? "";

  // No column: whether the carrier's release is in hand on its master job, for the red of an OBL (waitsForOriginalBl).
  if (key === CARRIER_BL_IN_HAND) {
    const release = shipment.masterJobRelease;
    return carrierBlInHandText(release ? !!(release.originalsReceivedDate || release.telexReleaseReceivedDate) : null);
  }

  const col = COLUMN_MAP.get(key);
  if (!col) return "";

  // A date kept with its time: one value, "YYYY-MM-DD HH:MM".
  if (col.apiField && col.timeField) {
    const date = shipment[col.apiField as keyof ShipmentItem];
    const time = shipment[col.timeField as keyof ShipmentItem];
    return joinDateTime(typeof date === "string" ? date : "", typeof time === "string" ? time : "");
  }

  // Direct API field
  if (col.apiField) {
    const val = shipment[col.apiField as keyof ShipmentItem];
    if (val == null) return "";
    if (typeof val === "object") return JSON.stringify(val);
    return String(val);
  }

  return "";
}

// Build a flat key→value map for a shipment (used for computed columns and conditional formatting)
export function buildRowData(shipment: ShipmentItem): Record<string, string> {
  const data: Record<string, string> = {};
  for (const col of COLUMNS) {
    // A computed column is never computed here (that would recurse), but one backed by a
    // stored field (Total Weight In Tons, Total Volume In CBM) still passes that stored
    // value on: it is what the column shows when there are no dimensions to compute from.
    if (col.apiField) {
      // The sailing comes with its ids: automations and conditional formatting get its name, as its cell shows it.
      if (col.key === "sailing") { data[col.key] = getFieldValue(shipment, col.key); continue; }
      const val = shipment[col.apiField as keyof ShipmentItem];
      if (val == null) { data[col.key] = ""; }
      else if (typeof val === "object") { data[col.key] = JSON.stringify(val); }
      else { data[col.key] = String(val); }
    }
  }
  data[CARRIER_BL_IN_HAND] = getFieldValue(shipment, CARRIER_BL_IN_HAND);
  return data;
}

export interface ShipmentQueryParams {
  /** Free-text search, executed server-side (in `searchColumns`, else the usual references and parties). */
  search?: string;
  /** The grid columns the search looks in: the ones the user has chosen to show. */
  searchColumns?: string[];
  /** Coarse status bucket, matched server-side. */
  statusBucket?: string;
  /** Overview tile filter, matched server-side. */
  tile?: string;
  /** Customs page filter (urgent), matched server-side. */
  customs?: string;
  /** Handled By: a user's e-mail, or "nobody" for the jobs nobody handles; matched server-side. */
  handledBy?: string;
  /** "My jobs": a user's e-mail in Handled By or Holiday Cover; matched server-side. */
  jobsOf?: string;
  /** How the job travels (sea | air | rail | road), matched server-side. */
  mode?: string;
  /** Trade Direction (import | export | domestic), matched server-side over every job. */
  direction?: string;
  /** Service Name (ISHA, Domestic), trimmed and in any case, matched server-side: a Co-Loading service's jobs. */
  serviceName?: string;
  /** A Co-Loading service's mode and direction: only the jobs its box takes, matched server-side. */
  boxMode?: string;
  boxDirection?: string;
  /** A Co-Loading sailing's id: its linked jobs; "none": the jobs on no sailing. Matched server-side. */
  sailing?: string;
  /** Invoicing filter (unbilled-arrivals: arrived, not released for billing), matched server-side. */
  invoicing?: string;
  /** The houses of the master job with this MCZ number, matched server-side. */
  masterJobMcz?: string;
  /** Refresh every this many ms — for lists that depend on the clock. */
  refetchInterval?: number;
  /** False to not load the list (yet), e.g. while the dialog that shows it is closed. */
  enabled?: boolean;
  /**
   * True: read anew on every showing and on coming back to the window - for a list other people change while it is
   * open (a Co-Loading sailing's Linked shipments: moved or removed from another tab). The app's default otherwise.
   */
  fresh?: boolean;
}

// Fields that trigger automation when changed
const AUTOMATION_FIELDS = new Set(["department", "status", "holidayCover"]);

/**
 * The values a field's save is held to (`expected`): it goes with the value the user saw, so the server refuses to
 * write over what a colleague saved meanwhile. `saw`: the value the field was opened on; a date with a time is held to
 * both, a picked contact to its link. `links`: what is written along with the field (a cancel's reason), held to what
 * the shipment shows. Leaving T1 clears the Customs Office on the server: that is held to the one shown.
 */
export function heldTo(fieldKey: string, value: string, saw: string, shipment?: ShipmentItem, links: controllers.ShipmentUpdateRequest = {}): Record<string, string> | undefined {
  const col = COLUMN_MAP.get(fieldKey);
  if (!col) return undefined;
  const row = (shipment ?? {}) as Record<string, unknown>;
  const stored = (field: string) => String(row[field] ?? "");
  // Still what the shipment shows: the values as they are stored, where the screen joins them (a date and its time).
  const asShown = !!shipment && saw === getFieldValue(shipment, fieldKey);
  if (asShown && isContactField(fieldKey) && CONTACT_ID_FIELD[fieldKey] in links) {
    return linkHeldTo(fieldKey, { name: saw, id: stored(CONTACT_ID_FIELD[fieldKey]) });
  }
  const held = Object.fromEntries(Object.entries(dateTimeUpdate(col, saw)).map(([field, was]) => [field, asShown ? stored(field) : was]));
  const along = shipment && !isContactField(fieldKey) ? Object.keys(links).filter((field) => !(field in held)) : [];
  const dropsOffice = fieldKey === "customsProcedure" && !!shipment && !namesCustomsOffice(value);
  return { ...held, ...Object.fromEntries(along.map((field) => [field, stored(field)])), ...(dropsOffice ? { customsOffice: stored("customsOffice") } : {}) };
}

/** A value of a field in the words its cell shows it in (a refused save says it). */
const fieldWords = (fieldKey: string, freightMode?: string | null) => (value: string) =>
  fieldKey === "status" ? statusLabel(value) : fieldKey === "loadType" ? loadTypeLabel(value, freightMode) : value;

/** Mutation key of every shipment write, so a reader can wait for writes of shipments only. */
export const SHIPMENT_WRITE_KEY = ["shipment-write"] as const;
/**
 * The saves of a shipment's Costs Breakdown lines (add, change, delete): closing the page is asked about while one runs
 * (askWhileSaving). A key of its own, not under SHIPMENT_WRITE_KEY: Cargo and Container Details wait for those only.
 */
export const SHIPMENT_COSTS_WRITE_KEY = ["shipment-costs-write"] as const;

/** Whether a pending shipment write (its variables) gives this shipment its customer or another one. */
export function changesCustomerOf(shipmentId: string, variables: unknown): boolean {
  const write = variables as { id?: string; data?: controllers.ShipmentUpdateRequest } | undefined;
  return write?.id === shipmentId && write.data?.customerId !== undefined;
}

/** True while the shipment's customer is being saved: its billing currency may move with it. */
export const useCustomerSaving = (shipmentId: string): boolean =>
  useIsMutating({ mutationKey: SHIPMENT_WRITE_KEY, predicate: (m) => changesCustomerOf(shipmentId, m.state.variables) }) > 0;

// Writes to one shipment (or one master job), chained so each starts after the previous one settled.
const writeQueues = new Map<string, Promise<unknown>>();
export function queuedWrite<T>(id: string, write: () => Promise<T>): Promise<T> {
  const run = (writeQueues.get(id) ?? Promise.resolve()).catch(() => undefined).then(write);
  writeQueues.set(id, run);
  const clear = () => {
    if (writeQueues.get(id) === run) writeQueues.delete(id);
  };
  run.then(clear, clear);
  return run;
}

/**
 * Cargo lines once the shipment's containers `before` are saved as `after`, the way the server
 * leaves them, so a screen opened before the refetch never shows or re-sends a line that is
 * gone: the lines of a removed container go with it - except when it was the only container,
 * whose cargo is the shipment's: it moves to the new only container, or becomes shipment-level
 * with none or several left. With exactly one container every line belongs to it.
 */
export function relinkCargo<T extends { containerId?: string | null }>(
  lines: T[],
  before: { id?: string }[],
  after: { id?: string }[],
): T[] {
  const ids = new Set(after.flatMap((c) => (c.id ? [c.id] : [])));
  const was = before.flatMap((c) => (c.id ? [c.id] : []));
  const only = ids.size === 1 ? [...ids][0]! : null;
  if (was.length === 1 && !ids.has(was[0]!)) {
    return lines.map((l) => (l.containerId === was[0] || !l.containerId ? { ...l, containerId: only } : l));
  }
  return lines.filter((l) => !l.containerId || ids.has(l.containerId)).map((l) => (only && !l.containerId ? { ...l, containerId: only } : l));
}

/** How many shipments one list holds: the newest this many (the list endpoint's maximum). */
export const SHIPMENT_LIST_LIMIT = 200;

/** Views computed from shipments (needs-attention list, tiles, the claims' deadlines) — stale after any change of status or date. */
export function invalidateShipmentDerivedViews(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: NEEDS_ATTENTION_KEY });
  queryClient.invalidateQueries({ queryKey: ["shipment-tile-counts"] });
  // The Claim tab's deadlines count from the delivery, else the arrival.
  queryClient.invalidateQueries({ queryKey: ["shipment-claims"] });
}

/** Customer pages that show a customer's shipments and their rollups. */
export function invalidateShipmentCustomerViews(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: ["customer"] });
  queryClient.invalidateQueries({ queryKey: ["customer-shipments"] });
  // Only marked stale: the shipment page keeps the customers list mounted (CustomerLinkField)
  // and it must not be downloaded again on every cell edit.
  queryClient.invalidateQueries({ queryKey: ["customers"], refetchType: "none" });
  // The list's money and a customer's own figures follow the shipment's customer, status and dates.
  queryClient.invalidateQueries({ queryKey: customerShipmentFinancialsKeys.all, refetchType: "none" });
}

/**
 * The master jobs' views: the list with each one's shipment count, a master job and its houses, where they stand.
 * `refetchType: "none"` only marks them stale, to be read when next shown.
 */
export function invalidateMasterJobViews(queryClient: QueryClient, refetchType: "active" | "none" = "active") {
  queryClient.invalidateQueries({ queryKey: ["master-jobs"], refetchType });
  queryClient.invalidateQueries({ queryKey: ["master-job-tracking"], refetchType });
}

/** The fields a task ticks itself with, or loses its tick by when they are taken back (lib/trackingEvents on the server). */
const TICK_FIELDS = ["actualDeparture", "customsStatus", "invoicingStatus"] as const;

/** What a Co-Loading box reads of a shipment: its cargo, a cancelled status, and whether it belongs in the box. */
const BOX_FIELDS = ["status", "pcs", "totalWeightTons", "totalVolumeCbm", "cargoDimensions", "cargoItems", "containers", "freightMode", "loadType"] as const;

/**
 * The Co-Loading screens a shipment write leaves stale: a box's fill on the list of sailings and on
 * the sailing, its earnings, its "Taken off" list. All are marked stale, to be read when next shown;
 * a write that moves a box (`movesBox`) also reads again those on screen - a service's list of
 * sailings stands over its shipments grid, where a status is set to Cancelled.
 */
export function invalidateCoLoadingViews(queryClient: QueryClient, movesBox: boolean) {
  queryClient.invalidateQueries({ queryKey: CO_LOADING_KEY, refetchType: movesBox ? "active" : "none" });
}

/** What chooses a job's ČNB rates on the server: its dates, its direction and its department (costsRows jobFxDates). */
const RATE_FIELDS = ["tradeDirection", "department", "estimatedArrival", "estimatedDeparture", "actualArrival", "actualDeparture", "plannedDeliveryDate", "actualDeliveryDate"] as const;

/**
 * What a saved (or refused) shipment edit leaves stale. The shipments are read again once the last
 * pending write is done: a refetch between two queued writes would show the first one's data over
 * the second's optimistic edit.
 */
export function invalidateAfterShipmentUpdate(queryClient: QueryClient, data: controllers.ShipmentUpdateRequest) {
  if (queryClient.isMutating({ mutationKey: SHIPMENT_WRITE_KEY }) <= 1) queryClient.invalidateQueries({ queryKey: ["shipments"] });
  // An edited date can put the shipment on, or take it off, the Needs Attention list.
  invalidateShipmentDerivedViews(queryClient);
  invalidateShipmentCustomerViews(queryClient);
  // The Invoicing queue lists the jobs with their status, invoicing status, customer and dates.
  queryClient.invalidateQueries({ queryKey: INVOICE_KEYS.queueAll });
  // The billing currency follows the shipment's new customer on the server, and the invoice preview with it.
  if (data.customerId !== undefined) {
    queryClient.invalidateQueries({ queryKey: invoicingKeys.all });
    queryClient.invalidateQueries({ queryKey: INVOICE_KEYS.previewAll });
  }
  // The page asks for the rates of the new day as soon as it is typed, before it is saved: that answer can still be
  // the old day's, and Costs kept it until a reload (SHP-1403). A first read still under way is dropped before: making
  // it stale alone leaves it running, and its answer then counts as fresh (SH31-2128).
  if (RATE_FIELDS.some((field) => data[field] !== undefined))
    void queryClient.cancelQueries({ queryKey: FX_KEYS.jobs }).then(() => queryClient.invalidateQueries({ queryKey: FX_KEYS.jobs }));
  // The list's money columns stand beside the cell just changed: a new customer moves their currency, a new day the
  // rates, a new sales quote the Sales Person, who sees them.
  if (data.customerId !== undefined || data.salesNumber !== undefined || RATE_FIELDS.some((field) => data[field] !== undefined))
    queryClient.invalidateQueries({ queryKey: SHIPMENT_LIST_MONEY_KEY });
  // A sales quote remembers the shipment that carries its number.
  if (data.salesNumber !== undefined) invalidateQuoteLists(queryClient);
  if (TICK_FIELDS.some((field) => data[field] !== undefined)) queryClient.invalidateQueries({ queryKey: ["shipment-tasks"] });
  // Only an import has Import Instructions (hooks/useImportInstructions).
  if (data.tradeDirection !== undefined) queryClient.invalidateQueries({ queryKey: ["import-instructions"] });
  // A master job shows its houses: their customer, cargo and status, and their container numbers (a Full Load its
  // containers too). Marked stale, to be read when next shown; read again at once only for the containers.
  queryClient.invalidateQueries({ queryKey: ["master-jobs"], refetchType: data.containers !== undefined ? "active" : "none" });
  // A Co-Loading box counts its shipments' cargo and leaves a cancelled one out.
  invalidateCoLoadingViews(queryClient, BOX_FIELDS.some((field) => data[field] !== undefined));
}

/**
 * A shipment linked to a master job or taken off one: the shipments, what the master jobs show of
 * their houses, and the Co-Loading sailings' views - a sailing's Master Job card lists which of its
 * shipments are on it, and Earnings marks one in a master job. Its share of the master job's costs comes and goes
 * with it, so its Buying and Profit in the list and on its page too. `refetchType: "none"` only marks them stale.
 */
export function invalidateAfterMasterJobLink(queryClient: QueryClient, refetchType: "active" | "none" = "active") {
  invalidateMasterJobViews(queryClient, refetchType);
  queryClient.invalidateQueries({ queryKey: [...CO_LOADING_KEY, "sailing"], refetchType });
  // Its marks on the board, which the bell counts (TO_LOOK_AT_KEY): a mark of the cargo goes this way too.
  queryClient.invalidateQueries({ queryKey: [...CO_LOADING_KEY, "to-look-at"], refetchType });
  // An ATD of the master job cleared takes its shipments' Cargo shipped tick back.
  queryClient.invalidateQueries({ queryKey: ["shipment-tasks"], refetchType });
  queryClient.invalidateQueries({ queryKey: customerShipmentFinancialsKeys.all, refetchType });
  queryClient.invalidateQueries({ queryKey: invoicingKeys.all, refetchType });
  // Charges shared out of the master job go with it too: the Invoicing queue and the invoice preview are made of them.
  queryClient.invalidateQueries({ queryKey: INVOICE_KEYS.queueAll, refetchType });
  queryClient.invalidateQueries({ queryKey: INVOICE_KEYS.previewAll, refetchType });
  return queryClient.invalidateQueries({ queryKey: ["shipments"], refetchType });
}

/**
 * Takes a shipment off the master job the screen showed it on: on another one by now, the server refuses it. With the
 * answer lost the shipment is read, and counts as taken off when it is no longer on that one.
 */
export const takeOffMasterJob = ({ shipmentId, masterJobId }: { shipmentId: string; masterJobId: string | null }) =>
  writeOrLookAgain<{ shipment: ShipmentItem }>(
    () => api.shipments.shipmentUnlinkMasterJob(shipmentId, masterJobId ? { masterJobId } : {}),
    () => api.shipments.shipmentGet(shipmentId),
    ({ shipment }) => (masterJobId ? shipment.masterJobId !== masterJobId : !shipment.masterJobId),
  );

/** How long after a customer or contact is saved the server has rewritten the shipments' copies of it. */
const COPIES_SETTLE_MS = 1500;

/**
 * Shipments keep copies of their customer's, parties' and contacts' names, which the server
 * rewrites when the Customer Database announces a change - a moment after the save, not with it.
 * So they are marked stale now (read again when next shown) and read again shortly after (what is
 * on screen then shows the new name without a reload).
 */
export function refreshShipmentCopies(queryClient: QueryClient, settleMs = COPIES_SETTLE_MS) {
  const keys = [["shipments"], ["customer-shipments"], NEEDS_ATTENTION_KEY];
  for (const queryKey of keys) queryClient.invalidateQueries({ queryKey, refetchType: "none" });
  setTimeout(() => {
    for (const queryKey of keys) queryClient.invalidateQueries({ queryKey });
  }, settleMs);
}

/** A shipment as some cached shipments query holds it: a list page or a shipment read on its own. */
function cachedShipment(queryClient: QueryClient, id: string): ShipmentItem | undefined {
  for (const [, cached] of queryClient.getQueriesData<CachedShipments>({ queryKey: ["shipments"] })) {
    const found = cached?.shipment?.id === id ? cached.shipment : cached?.data?.find((s) => s.id === id);
    if (found) return found;
  }
  return undefined;
}

/**
 * The shipment writes, without loading any list: what a page that only edits shipments needs.
 * (useShipments adds them to its list.)
 */
export const useShipmentMutations = () => {
  const queryClient = useQueryClient();
  const message = useMessages();

  // Shipment writes recompute the linked customer's rollups server-side and change the rows of
  // the customer page, so its caches must not keep serving the old copy.
  // Any shipment write can also move it onto or off the Needs Attention cards and tiles.
  const invalidateDerivedViews = () => invalidateShipmentDerivedViews(queryClient);
  const invalidateCustomerViews = () => invalidateShipmentCustomerViews(queryClient);

  // A sales quote remembers the shipment that carries its number, and may become Won by it: a
  // shipment created, deleted or given another Sales Number changes what Sales shows of its quote.
  const invalidateQuoteViews = () => {
    invalidateQuoteLists(queryClient);
  };

  const createMutation = useMutation({
    mutationFn: (params: controllers.ShipmentCreateRequest) => api.shipments.shipmentCreate(params),
    onSuccess: () => {
      invalidateCustomerViews();
      invalidateDerivedViews();
      invalidateQuoteViews();
      return queryClient.invalidateQueries({ queryKey: ["shipments"] });
    },
  });

  const updateMutation = useMutation({
    mutationKey: SHIPMENT_WRITE_KEY,
    // Writes to the same shipment go out one after another (a second save, e.g. a blur right
    // after a container number was completed, waits for the first), so the server never runs
    // two syncs of the same rows at once. Different shipments still save in parallel.
    mutationFn: ({ id, data }: { id: string; data: controllers.ShipmentUpdateRequest }) =>
      queuedWrite(id, () => sendHeld(id, data, (request) => api.shipments.shipmentUpdate(id, request), (answer) => answer.shipment)),
    // Optimistic update for snappy inline editing. The query key carries the active
    // search/status, so patch every cached shipments page rather than one fixed key - and the
    // shipment read on its own, which is what the page of a shipment outside the list shows.
    // The rollback below restores every one of them.
    onMutate: async ({ id, data }) => {
      await queryClient.cancelQueries({ queryKey: ["shipments"] });
      const prev = queryClient.getQueriesData<CachedShipments>({ queryKey: ["shipments"] });
      const patched = (s: ShipmentItem): ShipmentItem => {
        if (s.id !== id) return s;
        // Merge update request into shipment using Object.assign for type safety
        const updated: ShipmentItem = { ...s };
        Object.assign(updated, data);
        // The cargo lines sent along with the containers (document reading sends both), or
        // else the cached ones, linked to the containers as the server will link them.
        if (data.containers) {
          updated.cargoItems = relinkCargo(updated.cargoItems ?? [], s.containers ?? [], data.containers);
          updated.cargoDimensions = relinkCargo(updated.cargoDimensions ?? [], s.containers ?? [], data.containers);
        }
        // Mirrors the server rule: a HUB with no CFS makes the HUB the CFS.
        if (updated.hub?.trim() && !updated.cfs?.trim()) updated.cfs = updated.hub.trim();
        return updated;
      };
      queryClient.setQueriesData<CachedShipments>({ queryKey: ["shipments"] }, (old) => {
        if (old?.shipment) return { ...old, shipment: patched(old.shipment) };
        if (old?.data) return { ...old, data: old.data.map(patched) };
        return old;
      });
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      // The snapshot was taken before this write; with later writes still pending it would
      // also undo their edits, so then the refetch after the last write puts things right.
      if (queryClient.isMutating({ mutationKey: SHIPMENT_WRITE_KEY }) > 1) return;
      ctx?.prev?.forEach(([key, value]) => queryClient.setQueryData(key, value));
    },
    onSettled: (_data, _err, { data }) => invalidateAfterShipmentUpdate(queryClient, data),
  });

  // A deleted shipment also leaves its master job (whose houses and costs it was among), the Invoicing
  // queue and the Co-Loading box it was in.
  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.shipments.shipmentDelete(id),
    onSuccess: (_data, id) => {
      dropFromPlaces(id);
      invalidateCustomerViews();
      invalidateDerivedViews();
      invalidateQuoteViews();
      invalidateMasterJobViews(queryClient);
      invalidateCoLoadingViews(queryClient, true);
      queryClient.invalidateQueries({ queryKey: INVOICE_KEYS.queueAll });
      return queryClient.invalidateQueries({ queryKey: ["shipments"] });
    },
  });

  const unlinkMasterJobMutation = useMutation({
    mutationFn: takeOffMasterJob,
    // Refused too: a colleague moved the shipment or took it over, and the page shows it as it was.
    onSettled: () => invalidateAfterMasterJobLink(queryClient),
  });

  // Update a single field (handles API field vs extra field routing). `loaded` is the shipment as
  // the caller shows it; without it the shipment is looked up in whatever shipments are cached
  // (the list on screen, a shipment page), so an edit of any shown row knows its old value.
  // `links` go with the value: the id of the record it names (a picked contact's id). `saw`: the value the
  // edit was opened on, when the shipment may have been read again since; else the shipment's.
  const updateField = useCallback(
    (shipmentId: string, fieldKey: string, value: string, loaded?: ShipmentItem, links?: controllers.ShipmentUpdateRequest, saw?: string) => {
      const col = COLUMN_MAP.get(fieldKey);
      if (!col) return;

      // Get old value for automation comparison - before the optimistic edit below changes it.
      const shipment = loaded ?? cachedShipment(queryClient, shipmentId);
      const oldValue = shipment ? getFieldValue(shipment, fieldKey) : "";

      if (!col.apiField) return;

      const expected = shipment || saw !== undefined ? heldTo(fieldKey, value, saw ?? oldValue, shipment, links) : undefined;
      const edit = { ...dateTimeUpdate(col, value), ...links, ...(expected ? { expected } : {}) } as controllers.ShipmentUpdateRequest;
      // A day typed in its column is checked as Record an event checks it, once saved (mock council S7-4).
      const dayCheck = value !== oldValue ? dayEditWarning(fieldKey, value, shipment) : "";
      // The automations of a watched field run on a change that was saved, never on one refused.
      const saved = () => {
        if (dayCheck) message.warning(dayCheck);
        if (!AUTOMATION_FIELDS.has(fieldKey) || value === oldValue || !shipment) return;
        // Actor (triggeredById) is derived server-side from the token.
        api.automation
          .automationTrigger({ shipmentId, column: col.title, oldValue, newValue: value, shipmentData: buildRowData(shipment) })
          .catch(() => { /* fire and forget */ });
      };

      // Each write's own promise: callbacks handed to mutate run for the last write only, so a
      // second edit made before the first was saved would lose the first one's answer.
      updateMutation.mutateAsync({ id: shipmentId, data: edit }).then(saved, (err) => {
        // The edit is rolled back on failure; say why (e.g. a customs status the paperwork does not allow yet).
        const labels = { customsOffice: "Customs Office", cancelReason: "Cancel Reason", ...(col.timeField ? { [col.timeField]: `${col.title} (time)` } : {}) };
        message.error(saveProblem(err, col.title, value, labels, fieldWords(fieldKey, shipment?.freightMode)));
      });
    },
    [updateMutation, queryClient, message],
  );

  return {
    createShipment: createMutation.mutateAsync,
    updateShipment: updateMutation.mutateAsync,
    updateField,
    deleteShipment: deleteMutation.mutateAsync,
    unlinkMasterJob: unlinkMasterJobMutation.mutateAsync,
    isCreating: createMutation.isPending,
    isDeleting: deleteMutation.isPending,
  };
};

/** The newest 200 shipments the filters find (filtered server-side), with the shipment writes. */
export const useShipments = (params: ShipmentQueryParams = {}) => {
  const search = params.search?.trim() || undefined;
  const statusBucket = params.statusBucket && params.statusBucket !== "all" ? params.statusBucket : undefined;
  const tile = params.tile && params.tile !== "all" ? params.tile : undefined;
  const customs = params.customs || undefined;
  const handledBy = params.handledBy?.trim() || undefined;
  const jobsOf = params.jobsOf?.trim() || undefined;
  const mode = params.mode || undefined;
  const direction = params.direction || undefined;
  const serviceName = params.serviceName?.trim() || undefined;
  const boxMode = params.boxMode || undefined;
  const boxDirection = params.boxDirection || undefined;
  const sailing = params.sailing?.trim() || undefined;
  const invoicing = params.invoicing || undefined;
  const masterJobMcz = params.masterJobMcz?.trim() || undefined;
  // The columns only matter to a search: changing them without one doesn't reload the list.
  const searchColumns = search && params.searchColumns?.length ? params.searchColumns : undefined;

  // Search and status are applied server-side (scoped to the company), so they cover the
  // whole dataset rather than only the rows already loaded in the browser.
  const query = useQuery({
    queryKey: [
      "shipments",
      search ?? "",
      statusBucket ?? "",
      tile ?? "",
      customs ?? "",
      masterJobMcz ?? "",
      searchColumns?.join(",") ?? "",
      handledBy ?? "",
      mode ?? "",
      direction ?? "",
      invoicing ?? "",
      jobsOf ?? "",
      serviceName ?? "",
      sailing ?? "",
      boxMode ?? "",
      boxDirection ?? "",
    ],
    queryFn: () =>
      api.shipments.shipmentList({ limit: SHIPMENT_LIST_LIMIT, search, searchColumns, statusBucket, tile, customs, masterJobMcz, handledBy, jobsOf, mode, direction, serviceName, boxMode, boxDirection, sailing, invoicing }),
    placeholderData: (prev) => prev,
    refetchInterval: params.refetchInterval,
    enabled: params.enabled ?? true,
    ...(params.fresh ? { staleTime: 0, refetchOnWindowFocus: true } : {}),
  });

  const shipments: ShipmentItem[] = useMemo(() => query.data?.data ?? [], [query.data]);
  const mutations = useShipmentMutations();

  return {
    shipments,
    // How many shipments the search and filters find in all - the list above holds the newest of them.
    total: query.data?.pagination.total ?? 0,
    isLoading: query.isLoading,
    // A new search is on its way while the rows of the one before are still held (placeholderData): a picker
    // says "Searching…" then, rather than the old rows or the old "No shipments match" (SHP-0245).
    isSearching: query.isFetching && query.isPlaceholderData,
    // The last request failed; rows read earlier may still be listed.
    isError: query.isError,
    error: query.error,
    /** The search could not look among the customs invoices' numbers just now: a list says so. */
    customsInvoicesNotRead: !!search && !query.isError && !!query.data?.customsInvoicesNotRead,
    refetch: query.refetch,
    ...mutations,
  };
};

export const useShipmentFilter = (shipments: ShipmentItem[]) => {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  const filtered = useMemo(() => {
    return shipments.filter((s) => {
      if (statusFilter !== "all" && s.status !== statusFilter) return false;
      if (search) {
        const q = search.toLowerCase();
        // Search across all visible columns
        for (const col of COLUMNS) {
          const val = getFieldValue(s, col.key);
          if (val && val.toLowerCase().includes(q)) return true;
        }
        return false;
      }
      return true;
    });
  }, [shipments, search, statusFilter]);

  return { filtered, search, setSearch, statusFilter, setStatusFilter };
};
