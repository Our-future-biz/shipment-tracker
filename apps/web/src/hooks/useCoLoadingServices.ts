"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, isNotFound } from "@/lib/api";
import type { controllers, interfaces } from "@/lib/api/client";
import { bellRead } from "@/lib/bellRead";
import { isUuid } from "@/lib/uuid";
import { useBellBeat } from "./useBellBeat";
import { invalidateAfterMasterJobLink, invalidateMasterJobViews } from "./useShipments";

export type CoLoadingService = interfaces.CoLoadingServiceItem;
export type CoLoadingServiceNew = controllers.CoLoadingServiceCreateRequest;

const LIST_KEY = ["co-loading-services"] as const;

/** What every Co-Loading query's key starts with: a shipment write elsewhere marks them all stale (useShipments). */
export const CO_LOADING_KEY = LIST_KEY;

/**
 * The key of one sailing's own read, and with `view` of every other view of it (its fill, earnings,
 * checklist and history, customer notices, Master Job...): all start with the sailing's, so a write
 * that reads the sailing again reads each of them again too.
 */
export const sailingKey = (id: string, ...view: string[]) => [...LIST_KEY, "sailing", id, ...view];

/** A read that worked before failed when read again: what was last read stays on the screen, and that is said (RefreshFailed), not while it is tried once more. */
export const refreshFailed = (query: { isRefetchError: boolean; isFetching: boolean }): boolean => query.isRefetchError && !query.isFetching;

/** What a move to another sailing may take with it (Owl Council 2, L4): the new sailing's vessel and dates on the shipments, and off the old sailing's Master Job. */
export interface RollOptions {
  copyFacts: boolean;
  leaveMasterJob: boolean;
}

/** What linking shipments to a sailing or taking them off leaves stale: see useSailingShipmentLinks. */
export function invalidateAfterSailingLinks(qc: QueryClient, sailingId: string) {
  // A removal may take the shipment off the sailing's Master Job too (Test Council S1-01).
  invalidateMasterJobViews(qc);
  return Promise.all([
    // The shipments lists: the sailing's Linked shipments and what Link shipments offers are both lists of them.
    qc.invalidateQueries({ queryKey: ["shipments"] }),
    // Everything read of this sailing: its fill, its removed list, its earnings (the profit in its header moves too),
    // its history, its customers to tell and its Master Job's list of the sailing's shipments.
    qc.invalidateQueries({ queryKey: sailingKey(sailingId) }),
    // The service's list of sailings shows each box's fill too.
    qc.invalidateQueries({ queryKey: [...LIST_KEY, "sailings"] }),
  ]);
}

/** The board: every sailing on it carries its count of customers still to tell. */
const BOARD_KEY = [...LIST_KEY, "board"];

/**
 * Every sailing's customer notices: a "sailed" or "rolled" notice recorded on a shipment's own page
 * (Tell the customer) stands on its sailing's Customers to tell too, and changes the count of
 * customers not told that its own read and the board bring. Which sailing is not known there, so all
 * of them; only the ones on screen are read at once.
 */
export const invalidateSailingNotices = (qc: QueryClient) =>
  Promise.all([
    qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === LIST_KEY[0] && q.queryKey[1] === "sailing" && (q.queryKey.length === 3 || q.queryKey[3] === "notices") }),
    qc.invalidateQueries({ queryKey: BOARD_KEY, exact: true }),
  ]);

/** A tick or a note saved: the log as the server gives it back, and the Earnings record of changes, which words a tick and a note too. */
export function afterSailingLogWrite(qc: QueryClient, id: string, log: interfaces.SailingLog) {
  qc.setQueryData(sailingKey(id, "log"), log);
  // How far its checklist is stands in the sailing's header, on its tab and on the board (Council Outlay 19, K11).
  void qc.invalidateQueries({ queryKey: sailingKey(id), exact: true });
  void qc.invalidateQueries({ queryKey: BOARD_KEY, exact: true });
  return qc.invalidateQueries({ queryKey: sailingKey(id, "box-cost-changes") });
}

/** The company's Co-Loading services, the oldest first: the module's tiles (closed ones a manager's only). */
export function useCoLoadingServices() {
  const qc = useQueryClient();
  // Read again on coming back to the window, as the board beside it: a colleague's new, renamed or closed service shows.
  const query = useQuery({ queryKey: LIST_KEY, queryFn: () => api.shipments.coLoadingServiceList(), staleTime: 0, refetchOnWindowFocus: true });
  const create = useMutation({
    mutationFn: (input: CoLoadingServiceNew) => api.shipments.coLoadingServiceCreate(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: LIST_KEY }),
  });
  // A failed first read is said (isLoadingError); a failed refresh keeps the services as last read.
  return { services: query.data?.data ?? [], isLoading: query.isLoading, isError: query.isLoadingError, error: query.error, refreshFailed: refreshFailed(query), refetch: query.refetch, create };
}

/**
 * A save of a service refused, as when a colleague changed it since the dialog opened (every save sends what the dialog
 * showed, `expected`): the service is read again, so the dialog shows it as it is now, not the same refusal until a reload.
 */
export const afterServiceRefused = (qc: QueryClient, id: string) => qc.invalidateQueries({ queryKey: [...LIST_KEY, "one", id] });

/** A manager edits a service after it was made (its tile, its page and the lists that name it are read again). */
export function useCoLoadingServiceEdit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: CoLoadingServiceNew & { id: string; expected?: CoLoadingServiceNew }) => api.shipments.coLoadingServiceUpdate(id, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: LIST_KEY }),
    onError: (_err, { id }) => afterServiceRefused(qc, id),
  });
}

/** A manager closes a service (its tile hidden from users, nothing new put in it) or reopens it. */
export function useCoLoadingServiceClosing() {
  const qc = useQueryClient();
  const settle = () => qc.invalidateQueries({ queryKey: LIST_KEY });
  const close = useMutation({ mutationFn: (id: string) => api.shipments.coLoadingServiceClose(id), onSuccess: settle });
  const reopen = useMutation({ mutationFn: (id: string) => api.shipments.coLoadingServiceReopen(id), onSuccess: settle });
  return { close, reopen };
}

/**
 * The company's Co-Loading settings (the planning share of a box's volume): read by everyone, saved by managers. Each part
 * is saved by itself, with that part as the dialog showed it (`expected`): refused when a colleague changed it since.
 */
export function useCoLoadingSettings() {
  const qc = useQueryClient();
  const key = [...LIST_KEY, "settings"];
  const query = useQuery({ queryKey: key, queryFn: () => api.shipments.coLoadingSettingsGet() });
  const save = useMutation({
    mutationFn: (input: { planningVolumePct: number; expected?: number }) => api.shipments.coLoadingSettingsSet(input),
    // Every box's fill is worked out with the share: all of Co-Loading is read again.
    onSuccess: () => qc.invalidateQueries({ queryKey: LIST_KEY }),
  });
  // The steps of the sailings' checklist, for import or for export services: every sailing's checklist is read again.
  const saveChecklist = useMutation({
    mutationFn: (input: { direction: "import" | "export"; steps: string[]; expected?: string[] }) => api.shipments.coLoadingSettingsChecklist(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: LIST_KEY }),
  });
  // The day the waiting lists count from (Owl Council 2, L3): the board's waiting counts and every waiting list are read again.
  const saveWaitingFrom = useMutation({
    mutationFn: (input: { waitingFrom: string | null; expected?: string | null }) => api.shipments.coLoadingSettingsWaitingFrom(input),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: LIST_KEY }), qc.invalidateQueries({ queryKey: ["shipments", "co-loading-waiting"] })]),
  });
  // `refetch`: Settings reads them anew each time it opens, so a colleague's change since shows (COL-0209), and after a refused save.
  return { settings: query.data ?? null, isError: query.isError, refetch: query.refetch, save, saveChecklist, saveWaitingFrom };
}

/**
 * What was changed on a service - or, without one, in the company's settings - and by whom, the latest first. Read once
 * it is opened (`enabled`), and again after any change in Co-Loading, as all under LIST_KEY.
 */
export function useCoLoadingHistory(serviceId: string | null, enabled: boolean) {
  const query = useQuery({
    queryKey: [...LIST_KEY, "history", serviceId ?? "settings"],
    queryFn: () => (serviceId === null ? api.shipments.coLoadingSettingsHistory() : api.shipments.coLoadingServiceHistory(serviceId)),
    enabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  return { history: query.data?.data ?? null, isLoading: query.isLoading, refreshFailed: refreshFailed(query), error: query.error, refetch: query.refetch };
}

/**
 * A sailing's checklist, hand-over note and history (Council Outlay 14, C5), with the tick and the
 * note to set. Under the sailing's key: a link, a move or an edit of the sailing reads it again.
 */
export function useSailingLog(id: string) {
  const qc = useQueryClient();
  const key = sailingKey(id, "log");
  const query = useQuery({ queryKey: key, queryFn: () => api.shipments.coLoadingSailingLog(id), enabled: !!id });
  const took = (log: interfaces.SailingLog) => afterSailingLogWrite(qc, id, log);
  // Refused, as when the service was closed meanwhile: the log and the services' own reads are read again, so what can't be changed shows so.
  const refused = () => Promise.all([qc.invalidateQueries({ queryKey: key }), qc.invalidateQueries({ queryKey: [...LIST_KEY, "one"] })]);
  const tick = useMutation({ mutationFn: (input: { step: string; done: boolean }) => api.shipments.coLoadingSailingTick(id, input), onSuccess: took, onError: refused });
  // `expected`: the note the box started from (lib sailingLog noteRequest). A note a colleague changed meanwhile is refused;
  // the log is then read again, so theirs shows beside what was typed.
  const note = useMutation({
    mutationFn: (input: { note: string; expected: string }) => api.shipments.coLoadingSailingNote(id, input),
    onSuccess: took,
    onError: refused,
  });
  return { log: query.data ?? null, isLoading: query.isLoading, refreshFailed: refreshFailed(query), error: query.error, refetch: query.refetch, tick, note };
}

/** A manager sets a service's lower cargo weight for its inland leg, or takes it off. */
export function useCoLoadingInlandWeight(serviceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { inlandWeightKg: number | null; expected?: number | null }) => api.shipments.coLoadingServiceInlandWeight(serviceId, v),
    onSuccess: () => qc.invalidateQueries({ queryKey: LIST_KEY }),
    onError: () => afterServiceRefused(qc, serviceId),
  });
}

/** A manager names a service's handling agent, or takes it off (null). */
export function useCoLoadingHandlingAgent(serviceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { handlingAgentId: string | null; expected?: string | null; despiteCargo?: boolean }) => api.shipments.coLoadingServiceHandlingAgent(serviceId, v),
    onSuccess: () => qc.invalidateQueries({ queryKey: LIST_KEY }),
    onError: () => afterServiceRefused(qc, serviceId),
  });
}

/** A manager names who hears of a service's handling agent in the bell; none: the managers do. The bell is read again too. */
export function useCoLoadingCoordinators(serviceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { coordinatorIds: string[]; expected?: string[] }) => api.shipments.coLoadingServiceCoordinators(serviceId, v),
    onSuccess: () => Promise.all([LIST_KEY, AGENT_WORK_KEY, AGENT_BOOKINGS_WAITING_KEY].map((queryKey) => qc.invalidateQueries({ queryKey }))),
    onError: () => afterServiceRefused(qc, serviceId),
  });
}

/** A manager says whether the agent of an export service sees every shipment of a closed box by name. */
export function useCoLoadingAgentManifest(serviceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { on: boolean; expected?: boolean }) => api.shipments.coLoadingServiceAgentManifest(serviceId, v),
    onSuccess: () => qc.invalidateQueries({ queryKey: LIST_KEY }),
    onError: () => afterServiceRefused(qc, serviceId),
  });
}

/** A manager sets a service's days at sea and days to the hub (Owl Council 2, S7): its sailings show their arrival. */
export function useCoLoadingTransit(serviceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { transitDays: number | null; hubDays: number | null; expected?: { transitDays: number | null; hubDays: number | null } }) => api.shipments.coLoadingServiceTransit(serviceId, v),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: LIST_KEY }), qc.invalidateQueries({ queryKey: ["shipments"] })]),
    onError: () => afterServiceRefused(qc, serviceId),
  });
}

/**
 * One service, for its own page. Read again on every showing and on coming back to the window, as its sailings below it
 * are: a colleague's new transit days reach the header, and the dialogs open on them (CO31-0375).
 */
export function useCoLoadingService(id: string) {
  const isId = isUuid(id);
  const query = useQuery({
    queryKey: [...LIST_KEY, "one", id],
    queryFn: () => api.shipments.coLoadingServiceGet(id),
    enabled: isId,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: (failures, err) => !isNotFound(err) && failures < 1,
  });
  const notFound = !isId || isNotFound(query.error);
  return {
    service: query.data ?? null,
    isLoading: isId && query.isLoading,
    notFound,
    // A read that failed for any other reason than a missing service: said with the server's words, never as "not found".
    // A failed refresh keeps the page, and the dialog open on it, as last read.
    isError: isId && query.isLoadingError && !notFound,
    refreshFailed: !notFound && refreshFailed(query),
    error: query.error,
    refetch: query.refetch,
  };
}

export type CoLoadingSailing = interfaces.CoLoadingSailingItem;
export type CoLoadingSailingNew = controllers.CoLoadingSailingCreateRequest;

/**
 * A Co-Loading service's sailings, the newest first, and "Create new sailing". Each carries
 * its box's fill, which moves with the shipments' cargo and status changed elsewhere: read anew as
 * the profits beside it are, on every showing and on coming back to the window.
 */
export function useCoLoadingSailings(serviceId: string, left?: number) {
  const qc = useQueryClient();
  const key = [...LIST_KEY, "sailings", serviceId];
  const query = useQuery({
    // Under the list's own key, so what reads the list again reads a longer one too.
    queryKey: left === undefined ? key : [...key, left],
    queryFn: () => api.shipments.coLoadingSailingList(serviceId, { left }),
    // While older ones are read, those shown stay.
    placeholderData: (before, query) => (query?.queryKey.includes(serviceId) ? before : undefined),
    enabled: isUuid(serviceId),
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const create = useMutation({
    mutationFn: (input: CoLoadingSailingNew) => api.shipments.coLoadingSailingCreate(serviceId, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });
  // `refetch`: a list that could not be read is read again by hand (Schedule to send, Test Council S2-10).
  return { sailings: query.data?.data ?? [], older: query.data?.older ?? 0, isReadingMore: query.isPlaceholderData, isLoading: query.isLoading, isError: query.isError, isLoadingError: query.isLoadingError, refreshFailed: refreshFailed(query), error: query.error, refetch: query.refetch, create };
}

/** How often a page of ours left open reads itself again (Council Outlay 19, T3). Not while its tab is hidden: the browser's own rule. */
export const PAGE_REFRESH_MS = 120_000;

/** One sailing, for its own page. Read again on every showing and on coming back to the window, as its box and its shipments are: a colleague's new stage shows. */
export function useCoLoadingSailing(id: string) {
  const isId = isUuid(id);
  const query = useQuery({
    queryKey: sailingKey(id),
    queryFn: () => api.shipments.coLoadingSailingGet(id),
    enabled: isId,
    staleTime: 0,
    refetchOnWindowFocus: true,
    // A page left open all morning keeps up with the others' work (Council Outlay 19, T3): read again every two minutes while shown.
    refetchInterval: PAGE_REFRESH_MS,
    retry: (failures, err) => !isNotFound(err) && failures < 1,
  });
  // A sailing removed since is not shown from the copy the browser kept of it (LP30-2622).
  const notFound = !isId || isNotFound(query.error);
  // `error`: why a first read failed, said with "Try again" (T3); `readAt`: when it was last read, for "read 08:14".
  return { sailing: notFound ? null : (query.data ?? null), isLoading: isId && query.isLoading, notFound, error: notFound ? null : query.error, refetch: query.refetch, readAt: query.dataUpdatedAt };
}

/**
 * How full a sailing's box is (Box utilization). Cargo is changed on the shipments' own pages, so
 * the fill is read anew whenever its tab opens or the window comes back to the front.
 */
export function useSailingUtilization(id: string) {
  const query = useQuery({
    queryKey: sailingKey(id, "utilization"),
    queryFn: () => api.shipments.coLoadingSailingUtilization(id),
    enabled: isUuid(id),
    staleTime: 0,
    refetchOnMount: "always",
    // The app does not read again on coming back to the window; a box's fill must (Council Review 7, K15).
    refetchOnWindowFocus: true,
  });
  return { box: query.data ?? null, isLoading: query.isLoading, isError: query.isError, refetch: query.refetch };
}

/** A sailing's earnings, read fresh each time the tab opens. Managers only: `enabled` keeps others from asking. */
export function useSailingEarnings(id: string, enabled = true) {
  const query = useQuery({
    queryKey: sailingKey(id, "earnings"),
    queryFn: () => api.shipments.coLoadingSailingEarnings(id),
    enabled: enabled && isUuid(id),
    staleTime: 0,
    refetchOnMount: "always",
    // A selling line fixed in another tab shows as soon as the manager is back here (K15).
    refetchOnWindowFocus: true,
  });
  return { earnings: query.data ?? null, isLoading: query.isLoading, isError: query.isError, isFetching: query.isFetching, refetch: query.refetch };
}

/** The profit of each of a service's sailings, by sailing id. Managers only: `enabled` keeps others from asking. */
export function useSailingProfits(serviceId: string, enabled: boolean, left?: number) {
  const query = useQuery({
    queryKey: [...LIST_KEY, "sailings", serviceId, "profits", left ?? null],
    queryFn: () => api.shipments.coLoadingSailingProfits(serviceId, { left }),
    placeholderData: (before, query) => (query?.queryKey.includes(serviceId) ? before : undefined),
    enabled: enabled && isUuid(serviceId),
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  return { profits: new Map((query.data?.data ?? []).map((p) => [p.sailingId, p])), isLoading: query.isLoading || query.isPlaceholderData, isError: query.isError };
}

type BoxCostInput = { kind: string; amount: number | null; currency: string; note: string };

/**
 * Setting one container's box costs, or confirming its service's defaults as they are (`confirm`, Test Council S2-05).
 * Whatever the answer, the earnings and the record of changes are read again: a save refused because another manager
 * changed the costs meanwhile then shows their figures when the dialog opens again (LP-280), instead of refusing the
 * same save until the page is reloaded.
 */
export function useSailingBoxCosts(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (costs: { containerNo: number; lines: BoxCostInput[]; expected: BoxCostInput[]; confirm?: boolean; reason?: string }) => api.shipments.coLoadingSailingBoxCostsSave(id, costs),
    onSettled: () => qc.invalidateQueries({ queryKey: sailingKey(id) }),
  });
}

/** What "All invoices are in" of a sailing's box cost leaves stale: every month's accrual list, and every view of the sailing (its Earnings say it). */
export const afterInvoicesIn = (qc: QueryClient, sailingId: string) =>
  Promise.all([qc.invalidateQueries({ queryKey: [...LIST_KEY, "accruals"] }), qc.invalidateQueries({ queryKey: sailingKey(sailingId) })]);

/**
 * A manager's "All invoices are in" of one box cost of a sailing, ticked or taken back (Review 2 money M2). Whatever the
 * answer - also "changed meanwhile: look again" - the month-end list and the sailing's views are read again.
 */
export function useSailingInvoicesIn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ sailingId, ...params }: { sailingId: string; kind: interfaces.BoxCostKind; confirmed: boolean; invoiced: { currency: string; amount: number }[] }) =>
      api.shipments.coLoadingSailingInvoicesIn(sailingId, params),
    onSettled: (_answer, _error, { sailingId }) => afterInvoicesIn(qc, sailingId),
  });
}

/** Every change of a sailing's box costs, the last one first; read only once asked for. */
export function useSailingBoxCostChanges(id: string, enabled: boolean) {
  const query = useQuery({
    queryKey: sailingKey(id, "box-cost-changes"),
    queryFn: () => api.shipments.coLoadingSailingBoxCostChanges(id),
    enabled: enabled && isUuid(id),
    // As the earnings above it: a departure date a colleague moved shows on coming back to the window (CO31-2173).
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  return { changes: query.data?.data ?? [], isLoading: query.isLoading, isError: query.isError, error: query.error };
}

/** A manager checked the box costs after the departure date was moved, and they stay as they are. Refused when it was moved again: the record is read again either way. */
export function useSailingCostsChecked(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { departureDate: string | null }) => api.shipments.coLoadingSailingCostsChecked(id, input),
    onSettled: () => qc.invalidateQueries({ queryKey: sailingKey(id) }),
  });
}

/** The sailing as "Edit sailing" showed it when it opened: sent with the save, so one over a colleague's change since then is refused (Owl Council 2, T6). */
export type SailingShown = { vessel: string; voyage: string; pol: string; pod: string; hub: string; containerType: string; containerCount: number; cutoffDate: string | null; departureDate: string | null; /** The containers it knew to have box costs. */ costedContainers?: number[] };

/** What "Edit sailing" sends: the sailing's facts with its number of containers and its dates, and the sailing as the form showed it. */
export type SailingEditInput = { containerCount: number; cutoffDate: string | null; departureDate: string | null; vessel?: string; voyage?: string; pol?: string; pod?: string; hub?: string; containerType?: string; expected?: SailingShown };

/**
 * "Edit sailing": all of the sailing. Every view of it is read again, and the shipments lists, which name it. A save
 * refused because a colleague changed the sailing meanwhile reads it again too (Test Council S1-10): the dialog then
 * shows it as it is now, instead of refusing the same save until the page is reloaded.
 */
export function useSailingDetails(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (details: SailingEditInput) => api.shipments.coLoadingSailingDetails(id, details),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: LIST_KEY }), qc.invalidateQueries({ queryKey: ["shipments"] })]),
    onError: () => qc.invalidateQueries({ queryKey: sailingKey(id) }),
  });
}

/** What a stage change sends (the API's own words in client.ts). */
export type SailingStageInput = { stage: string; markLoaded?: boolean; unmarked?: number; actualDeparture?: string; writeAtd?: boolean; replaceAtd?: boolean; leaveMasterJobIds?: string[]; sailedInBoxIds?: string[]; clearAtd?: boolean; screeningReason?: string; shipmentStatus?: string };

/**
 * A stage change refused: the sailing's box, its marks and Departed's preview are read again (Review R1-m3), so the
 * next try reads the count and the houses as they are now - not the same refusal until the page is reloaded.
 */
export const afterStageRefused = (qc: QueryClient, id: string) => qc.invalidateQueries({ queryKey: sailingKey(id) });

/** Setting a sailing's stage by hand (Council Outlay 14, C3). Every view of the sailing is read again: its lists, the board, a shipment's chip. */
export function useSailingStage(id: string) {
  const qc = useQueryClient();
  return useMutation({
    // `markLoaded`: on leaving, the shipments not yet marked Loaded or Short-shipped are marked Loaded in the same turn (Owl Council 2, L1),
    // `unmarked` as many as the dialog showed (Test Council S1-12). `actualDeparture` on leaving: the day it left, its departure date from
    // then on, written to its Master Job and its loaded shipments (L13; Test Council S1-01, S1-02, S1-Q2) - so the shipments lists are read
    // again too, and the Master Jobs.
    mutationFn: (input: SailingStageInput) => api.shipments.coLoadingSailingStage(id, input),
    onSuccess: () => afterShipmentSailingWrite(qc),
    onError: () => afterStageRefused(qc, id),
  });
}

/** What Departed's dialog asks its preview for: the day typed, its ticks and answers, as the stage change would send them (Review R1-m10). */
export type SailingDepartureAsk = { actualDeparture?: string; markLoaded?: boolean; replaceAtd?: boolean; leaveMasterJobIds?: string[]; sailedInBoxIds?: string[] };

/**
 * What "Departed" would write, for its dialog (Test Council S1-01, S1-02, S1-04): the Master Job's ATD, its houses
 * that did not sail, the ATDs already recorded, those that differ and the shipments the person may not change - for
 * the day, ticks and answers the dialog holds (`ask`, Review R1-m10), read again as they change. Read fresh each time
 * the dialog opens (`enabled`), under the sailing's key; the last answer stays shown while the next is read
 * (`isFetching`: the dialog's Set waits for it).
 */
export function useSailingDeparture(id: string, enabled: boolean, ask: SailingDepartureAsk = {}) {
  const query = useQuery({
    queryKey: [...sailingKey(id, "departure"), ask],
    queryFn: () => api.shipments.coLoadingSailingDeparture(id, ask),
    enabled: enabled && isUuid(id),
    staleTime: 0,
    refetchOnMount: "always",
    placeholderData: (previous) => previous,
  });
  return { departure: query.data ?? null, isFetching: query.isFetching, failed: query.isError && !query.isFetching, refetch: query.refetch };
}

/** Removing a sailing made by mistake (managers and admins; an empty one only). The lists of sailings are read again. */
export function useSailingRemove(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.shipments.coLoadingSailingRemove(id),
    onSuccess: () => afterSailingRemoved(qc, id),
  });
}

/**
 * A sailing removed: the lists of sailings are read again and everything kept of the sailing itself is
 * dropped. What its page still shows is only marked out of date: read again now, it would be an error on
 * a page about to be left.
 */
export function afterSailingRemoved(qc: QueryClient, id: string) {
  qc.removeQueries({ queryKey: sailingKey(id), type: "inactive" });
  void qc.invalidateQueries({ queryKey: sailingKey(id), refetchType: "none" });
  void qc.invalidateQueries({ queryKey: BOARD_KEY });
  return qc.invalidateQueries({ queryKey: [...LIST_KEY, "sailings"] });
}

/** A shipment's place in Co-Loading, as its own page shows it: the sailing it is on and the ones it could go on. */
export type ShipmentSailing = Awaited<ReturnType<typeof api.shipments.coLoadingShipmentSailing>>;
export type ShipmentSailingItem = ShipmentSailing["coming"][number];

/** What decides which sailings a shipment may go on - its Service Name, mode and load type - in one text: part of the key of its sailing's read, so a change of it reads again. */
export const shipmentSailingKind = (s: { serviceName?: string | null; freightMode?: string | null; loadType?: string | null }): string =>
  [s.serviceName, s.freightMode, s.loadType].map((v) => (v ?? "").trim()).join("|");

const shipmentSailingKey = (shipmentId: string, kind: string) => [...LIST_KEY, "of-shipment", shipmentId, kind];

/**
 * What a write that may touch several sailings, their shipments and their Master Jobs leaves stale: a link, a move or a
 * removal wherever it is made, a stage set, an agent's booking decided. All of Co-Loading (both boxes of a move), the
 * shipments lists, and the Master Jobs with where they stand: a move from a shipment's page always takes the shipment off
 * the old sailing's Master Job, and a removal does when its dialog's tick says so (Test Council S1-01, S2-06).
 */
export const afterShipmentSailingWrite = (qc: QueryClient) => {
  invalidateMasterJobViews(qc);
  return Promise.all([qc.invalidateQueries({ queryKey: LIST_KEY }), qc.invalidateQueries({ queryKey: ["shipments"] })]);
};

/**
 * A shipment's sailing, for the shipment's page, with putting it on one, moving it and taking it
 * off from there. The same calls as on the sailing's own page, so the same checks hold. After each,
 * all of Co-Loading, the shipments lists and the Master Jobs are read again (afterShipmentSailingWrite).
 */
export function useShipmentSailing(shipmentId: string, kind = "") {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: shipmentSailingKey(shipmentId, kind),
    queryFn: () => api.shipments.coLoadingShipmentSailing(shipmentId),
    enabled: isUuid(shipmentId),
    // A box fills from other people's work: read again on coming back to the page.
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: (failures, err) => !isNotFound(err) && failures < 1,
  });
  const settle = () => afterShipmentSailingWrite(qc);
  // A refusal reads the sailings again too: one closed for cargo meanwhile then asks for the reason at once.
  const link = useMutation({
    mutationFn: (input: { sailingId: string; reason?: string }) => api.shipments.coLoadingSailingLinkShipments(input.sailingId, { shipmentIds: [shipmentId], reason: input.reason }),
    onSuccess: settle,
    onError: settle,
  });
  // `leaveMasterJob`: off the sailing's Master Job too (Test Council S1-01, S2-06), as Remove from sailing asks.
  // Sent as a removal of several is: the reason goes in the request's body, never in its address.
  const unlink = useMutation({
    mutationFn: (input: { sailingId: string; reason?: string; leaveMasterJob?: boolean }) => api.shipments.coLoadingSailingUnlinkShipments(input.sailingId, { shipmentIds: [shipmentId], reason: input.reason, leaveMasterJob: input.leaveMasterJob }),
    onSuccess: settle,
    onError: settle,
  });
  // From the shipment's own page a move is a roll with all of it (Owl Council 2, L4): the new sailing's vessel and dates, and off the old sailing's Master Job.
  const move = useMutation({
    mutationFn: (input: { fromSailingId: string; toSailingId: string; reason: string }) =>
      api.shipments.coLoadingSailingMoveShipment(input.fromSailingId, shipmentId, { toSailingId: input.toSailingId, reason: input.reason, copyFacts: true, leaveMasterJob: true }),
    onSuccess: settle,
    onError: settle,
  });
  // A failed first read is said (isLoadingError); a failed refresh keeps the sailing as last read.
  return { place: query.data ?? null, isLoading: query.isLoading, isError: query.isLoadingError, error: query.error, link, unlink, move };
}

/**
 * The sailing a shipment is on now, as its page's header (ShipmentSailingChip) has read it: taken
 * from that read and never asked for again here (`enabled: false`), so a dialog of the page adds no
 * request. `isRead`: false while nothing has read it; read with no sailing, the shipment is on none.
 */
export function useShipmentSailingOnPage(shipment: { id: string; serviceName?: string | null; freightMode?: string | null; loadType?: string | null }) {
  const query = useQuery({
    queryKey: shipmentSailingKey(shipment.id, shipmentSailingKind(shipment)),
    queryFn: () => api.shipments.coLoadingShipmentSailing(shipment.id),
    enabled: false,
  });
  return { sailing: query.data?.on ?? null, isRead: !!query.data };
}

/** What is to be put right by hand on a sailing (Council Outlay 19, T2): what its steps could not write, each ticked once it is done. Its count stands on the sailing, its lists and the board. */
export function useSailingTodos(id: string) {
  const qc = useQueryClient();
  const key = sailingKey(id, "to-do");
  const query = useQuery({ queryKey: key, queryFn: async () => (await api.shipments.coLoadingSailingTodos(id)).data, enabled: isUuid(id), staleTime: 0 });
  const setDone = useMutation({
    mutationFn: (input: { todoId: string; done: boolean }) => api.shipments.coLoadingSailingTodoDone(id, input.todoId, { done: input.done }),
    onSuccess: ({ data }) => {
      qc.setQueryData(key, data);
      return Promise.all([qc.invalidateQueries({ queryKey: sailingKey(id), exact: true }), qc.invalidateQueries({ queryKey: [...LIST_KEY, "sailings"] }), qc.invalidateQueries({ queryKey: BOARD_KEY, exact: true })]);
    },
    onError: () => qc.invalidateQueries({ queryKey: key }),
  });
  return { todos: query.data ?? [], isError: query.isLoadingError, error: query.error, refetch: query.refetch, setDone };
}

/** "The sailing moved" (Council Outlay 19, K1): its vessel and dates on its Master Job, its shipments and in their chats. Whatever the answer, all of them are read again. */
export function useSailingMoved(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { shipmentIds: string[]; masterJob?: MasterJobChange[]; chat: boolean }) =>
      api.shipments.coLoadingSailingMoved(id, { ...input, masterJob: input.masterJob?.map(({ field, old, next }) => ({ field, old, next })) }),
    onSettled: () => afterShipmentSailingWrite(qc),
  });
}

/** One status on several shipments of a sailing (Council Outlay 19, K2). Some may be set when others are refused, so the shipments are read again either way. */
export function useSailingShipmentStatus(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { shipmentIds: string[]; status: string }) => api.shipments.coLoadingSailingShipmentStatus(id, input),
    onSettled: () => afterShipmentSailingWrite(qc),
  });
}

/** The shipments taken off a sailing, the last one first: who took each off, when and why. */
export function useSailingRemoved(id: string) {
  const query = useQuery({
    queryKey: sailingKey(id, "removed"),
    queryFn: () => api.shipments.coLoadingSailingRemoved(id),
    enabled: isUuid(id),
    // As the shipments above it: a colleague's removal shows on coming back to the window.
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  // A failed first read is said (isLoadingError); a failed refresh keeps the list as last read.
  return { removed: query.data?.data ?? [], isError: query.isLoadingError, error: query.error, refetch: query.refetch };
}

/**
 * A mark set by hand on a sailing's shipments (Owl Council 2, L1): the box's rows, its customers to tell and its history
 * show it, so every view of the sailing is read again. A mark writes onto the shipments too, so the shipments and the
 * Master Jobs are read again with them: Loaded on a sailing that has left gives a shipment its ATD (Test Council S1-07);
 * Short-shipped takes it off the Master Job when asked (S1-01) and, on a sailing that has left, takes back what the box
 * gave one in no Master Job, its ATD too (Review R1-M1) - asked to leave the Master Job or not; and any mark that takes
 * Short-shipped back gives the shipment its Master Job's vessel, voyage, ATD and ATA.
 */
export const afterMark = (qc: QueryClient) => invalidateAfterMasterJobLink(qc);

/**
 * Linking shipments to a sailing (its box) and taking them off. The shipments lists are read again
 * after either: the sailing's Linked shipments and what Link shipments offers are both lists of them.
 */
export function useSailingShipmentLinks(sailingId: string) {
  const qc = useQueryClient();
  const settle = () => invalidateAfterSailingLinks(qc, sailingId);
  // A link, a removal or a move refused - often because the sailing was closed for cargo meanwhile ("say why") - reads the
  // sailing and its shipments again, so the page shows its stage as it is now and the dialog asks for the reason at once,
  // instead of the same refusal until the page is reloaded.
  const refused = () => invalidateAfterSailingLinks(qc, sailingId);
  // `loadState`: on a sailing that has left, the mark the links start with (Test Council S1-07).
  const link = useMutation({
    mutationFn: (input: { shipmentIds: string[]; reason?: string; loadState?: "loaded" | "short_shipped"; shortReason?: string; shortNote?: string }) => api.shipments.coLoadingSailingLinkShipments(sailingId, input),
    onSuccess: settle,
    onError: refused,
  });
  // `reason`: asked once the sailing is no longer Open (Owl Council 2, C11). `leaveMasterJob`: off its Master Job too (Test Council S1-01, S2-06).
  // Sent as a removal of several is: the reason goes in the request's body, never in its address.
  const unlink = useMutation({
    mutationFn: (input: { shipmentId: string; reason?: string; leaveMasterJob?: boolean }) => api.shipments.coLoadingSailingUnlinkShipments(sailingId, { shipmentIds: [input.shipmentId], reason: input.reason, leaveMasterJob: input.leaveMasterJob }),
    onSuccess: settle,
    onError: refused,
  });
  // Where shipments stand in the box, marked by hand (Owl Council 2, L1): what it leaves stale, see afterMark.
  const mark = useMutation({
    mutationFn: (input: { shipmentIds: string[]; state: string; leaveMasterJob?: boolean; shortReason?: string; shortNote?: string; loadedColli?: number | null }) => api.shipments.coLoadingSailingLoadStates(sailingId, input),
    onSuccess: () => afterMark(qc),
    onError: refused,
  });
  // The shipment leaves this sailing for another: both boxes change, and the old Master Job when it is taken off it - all of Co-Loading is read again.
  const settleAll = () => afterShipmentSailingWrite(qc);
  const move = useMutation({
    mutationFn: (input: { shipmentId: string; toSailingId: string; reason: string } & RollOptions) =>
      api.shipments.coLoadingSailingMoveShipment(sailingId, input.shipmentId, { toSailingId: input.toSailingId, reason: input.reason, copyFacts: input.copyFacts, leaveMasterJob: input.leaveMasterJob }),
    onSuccess: settleAll,
    onError: settleAll,
  });
  // Several at once, all or none (Council Outlay 14, A9).
  const moveMany = useMutation({
    mutationFn: (input: { shipmentIds: string[]; toSailingId: string; reason: string } & RollOptions) => api.shipments.coLoadingSailingMoveShipments(sailingId, input),
    onSuccess: settleAll,
    onError: settleAll,
  });
  const unlinkMany = useMutation({
    mutationFn: (input: { shipmentIds: string[]; reason?: string; leaveMasterJob?: boolean }) => api.shipments.coLoadingSailingUnlinkShipments(sailingId, input),
    onSuccess: settleAll,
    onError: settleAll,
  });
  return { link, unlink, move, moveMany, unlinkMany, mark };
}

/** Linking shipments to whichever sailing is picked: for a list that is not one sailing's own (a service's waiting shipments). */
export function useLinkToSailing() {
  const qc = useQueryClient();
  const settle = () => afterShipmentSailingWrite(qc);
  return useMutation({
    mutationFn: (input: { sailingId: string; shipmentIds: string[]; reason?: string }) => api.shipments.coLoadingSailingLinkShipments(input.sailingId, { shipmentIds: input.shipmentIds, reason: input.reason }),
    onSuccess: settle,
    // Refused: a colleague may have closed the sailing for cargo meanwhile. Read again, it asks for the reason the server wants (CO31-1016).
    onError: settle,
  });
}

/**
 * A service's shipments waiting for a sailing (Owl Council 2, L3): its Service Name's jobs on no
 * sailing that have not departed and are not cancelled, made since the day the company's waiting
 * lists count from - the 100 waiting longest of the kind the service's box takes (its mode and direction),
 * with how many there are in all. A shipments list, so a link
 * reads it again. (Link shipments still offers every job on no sailing that is not cancelled: useSailingCandidates.)
 */
export function useWaitingShipments(serviceName: string, serviceMode: string, serviceDirection: string, enabled = true) {
  const query = useQuery({
    queryKey: ["shipments", "co-loading-waiting", serviceName, serviceMode, serviceDirection],
    // The oldest first (Council Outlay 19, K7): what waits longest is what the list is for.
    queryFn: () => api.shipments.shipmentList({ serviceName, sailing: "waiting", boxMode: serviceMode, boxDirection: serviceDirection, limit: 100, sortDirection: "asc" }),
    enabled: enabled && !!serviceName,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  // A failed first read is said (isLoadingError); a failed refresh keeps the list as last read.
  return { waiting: query.data?.data ?? [], total: query.data?.pagination.total ?? 0, isLoading: query.isLoading, isError: query.isLoadingError, error: query.error };
}

/** What Link shipments offers: a shipments list, so a link or a removal reads it again; a screening recorded too (its rows carry it). */
const CANDIDATES_KEY = ["shipments", "sailing-picker"] as const;

/**
 * What Link shipments offers: the service's own shipments (its Service Name) on no sailing yet, no cancelled one,
 * searched on the server, the newest 100, each with its parties' sanctions screening (Test Council S2-Q2).
 */
export function useSailingCandidates(serviceName: string, search: string, enabled: boolean) {
  const query = useQuery({
    queryKey: [...CANDIDATES_KEY, serviceName, search],
    queryFn: () => api.shipments.shipmentList({ search: search.trim() || undefined, serviceName, sailing: "none", limit: 100 }),
    enabled: enabled && !!serviceName,
  });
  return { candidates: query.data?.data ?? [], isLoading: query.isLoading, isError: query.isError, error: query.error, refetch: query.refetch };
}

/** The parts of the agent portal an act of the agent changes: its boxes and queue, or one of the lists beside them. */
type PortalPart = "boxes" | "changes" | "money" | "files";
const LISTS_BESIDE = ["news", "changes", "money", "files"];

/** Reads again what an act of the agent changed, and only that: the rest of the open page reads itself every minute, and the next tap does not wait for it. */
export function rereadPortal(qc: QueryClient, ...parts: PortalPart[]) {
  const partOf = (key: readonly unknown[]) => (LISTS_BESIDE.includes(String(key[LIST_KEY.length + 2])) ? key[LIST_KEY.length + 2] : "boxes");
  return qc.invalidateQueries({ queryKey: [...LIST_KEY, "agent"], predicate: (query) => (parts as unknown[]).includes(partOf(query.queryKey)) });
}

/** How often the agent portal reads its lists again by itself while it is open (Council Outlay 18, T3). */
const PORTAL_REFRESH_MS = 60_000;

/** The agent portal's sailings. `agent`: whose portal our own people look at; left out by an agent, who gets their own. Boxes fill from other people's work: read again on coming back. */
export function useAgentSailings(agent?: string, enabled = true) {
  const query = useQuery({
    queryKey: [...LIST_KEY, "agent", agent ?? "own"],
    queryFn: () => api.shipments.coLoadingAgentSailings({ agent }),
    enabled,
    refetchInterval: PORTAL_REFRESH_MS,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  return { sailings: query.data ?? null, isLoading: query.isLoading, isError: query.isError, error: query.error, refreshFailed: refreshFailed(query), refetch: query.refetch };
}
export type AgentSailing = interfaces.AgentSailing;
export type AgentBox = interfaces.AgentBox;
export type AgentBoxDetails = interfaces.AgentBoxDetails;
export type AgentBoxDetailsShown = interfaces.AgentBoxDetailsShown;
export type AgentArrival = interfaces.AgentArrival;
export type AgentBoxCorrection = interfaces.AgentBoxCorrection;
export type AgentBooking = interfaces.AgentBooking;
export type AgentAnsweredBooking = interfaces.AgentAnsweredBooking;
export type AgentHomeBooking = interfaces.AgentHomeBooking;
export type AgentBookingInput = interfaces.AgentBookingInput;
export type AgentShipmentToBook = interfaces.AgentShipmentToBook;

/** The shipments naming the agent that they may book on this sailing, read while the form is open. `more`: only the newest are in it. */
export function useAgentShipments(sailingId: string, enabled: boolean) {
  const query = useQuery({
    queryKey: [...LIST_KEY, "agent", "own", sailingId, "shipments"],
    queryFn: () => api.shipments.coLoadingAgentShipments(sailingId),
    enabled,
    staleTime: 0,
  });
  return { shipments: query.data?.data ?? [], more: query.data?.more ?? false, isLoading: query.isLoading, isError: query.isError, error: query.error, refetch: query.refetch };
}

/** The agent's bookings on a sailing. The boxes are read again after each, a refused one too: the page then shows what it met. */
export function useAgentBooking() {
  const qc = useQueryClient();
  const onSettled = () => rereadPortal(qc, "boxes");
  const book = useMutation({ mutationFn: ({ sailingId, ...input }: AgentBookingInput & { sailingId: string; kind: string; shipmentId: string | null; requestId?: string }) => api.shipments.coLoadingAgentBook(sailingId, input), onSettled });
  const change = useMutation({ mutationFn: ({ id, ...input }: AgentBookingInput & { id: string; expected: string }) => api.shipments.coLoadingAgentBookingChange(id, input), onSettled });
  const withdraw = useMutation({ mutationFn: ({ id, expected }: { id: string; expected: string }) => api.shipments.coLoadingAgentBookingWithdraw(id, { expected }), onSettled });
  return { book, change, withdraw };
}

/** A sailing's agent bookings that wait, with their money: for our people. */
export function useAgentBookingsToDecide(sailingId: string) {
  const query = useQuery({
    queryKey: sailingKey(sailingId, "agent-bookings"),
    queryFn: async () => (await api.shipments.coLoadingAgentBookings(sailingId)).data,
    enabled: isUuid(sailingId),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  return { bookings: query.data ?? [], isError: query.isError && query.data === undefined, error: query.error, refreshFailed: refreshFailed(query), refetch: query.refetch };
}

const AGENT_BOOKINGS_WAITING_KEY = ["co-loading-agent-bookings-waiting"] as const;

/** Who has the new shipment in charge (their e-mail), and why a booking is accepted though a party matched in screening. */
export interface AcceptedWith {
  personInCharge?: string;
  screeningReason?: string;
}

/** Our people's answer to an agent's booking. The page and the bell are read again after each, a refused one too. */
export function useDecideAgentBooking() {
  const qc = useQueryClient();
  const onSettled = () => {
    void qc.invalidateQueries({ queryKey: AGENT_BOOKINGS_WAITING_KEY });
    return afterShipmentSailingWrite(qc);
  };
  /** One of several: `refresh` follows once, after the last. */
  const acceptOne = ({ id, ...params }: { id: string; expected: string; reason?: string } & AcceptedWith) => api.shipments.coLoadingAgentBookingAccept(id, params);
  const accept = useMutation({ mutationFn: acceptOne, onSettled });
  const refuseOne = ({ id, ...params }: { id: string; expected: string; reason: string }) => api.shipments.coLoadingAgentBookingRefuse(id, params);
  const refuse = useMutation({ mutationFn: refuseOne, onSettled });
  return { accept, acceptOne, refuse, refuseOne, refresh: onSettled };
}

/** The sailings with agent bookings waiting for the user: the bell. */
export function useAgentBookingsWaiting() {
  useBellBeat(AGENT_BOOKINGS_WAITING_KEY, 60_000);
  const query = useQuery({ queryKey: AGENT_BOOKINGS_WAITING_KEY, queryFn: async () => (await bellRead("agentBookings", () => api.shipments.coLoadingAgentBookingsWaiting())).sailings });
  return query.data ?? [];
}

export type AgentQueue = interfaces.AgentQueue;
export type AgentQueueShipment = interfaces.AgentQueueShipment;
export type AgentAskedCargo = interfaces.AgentAskedCargo;
export type AgentBoxProposal = interfaces.AgentBoxProposal;
export type BoxProposalInput = Parameters<typeof api.shipments.coLoadingAgentBoxPropose>[1];

/** The queue of the agent on its import services (`agent`: whose, for our own people). */
export function useAgentQueue(agent?: string, enabled = true) {
  const query = useQuery({
    queryKey: [...LIST_KEY, "agent", agent ?? "own", "queue"],
    queryFn: () => api.shipments.coLoadingAgentQueue({ agent }),
    enabled,
    refetchInterval: PORTAL_REFRESH_MS,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  return { queue: query.data ?? null, isLoading: query.isLoading, isError: query.isError, error: query.error, refreshFailed: refreshFailed(query), refetch: query.refetch };
}

/** What we did that the agent's account has not taken off yet (`agent`: whose, for our own people), and whether it gets it by e-mail too: null while the app sends none. */
export function useAgentNews(agent?: string) {
  const qc = useQueryClient();
  const queryKey = [...LIST_KEY, "agent", agent ?? "own", "news"];
  const query = useQuery({ queryKey, queryFn: () => api.shipments.coLoadingAgentNews({ agent }), staleTime: 0, refetchInterval: PORTAL_REFRESH_MS, refetchOnWindowFocus: true });
  const seen = useMutation({ mutationFn: (ids: string[]) => api.shipments.coLoadingAgentNewsSeen({ ids }), onSettled: () => qc.invalidateQueries({ queryKey }) });
  const setMail = useMutation({ mutationFn: (on: boolean) => api.shipments.coLoadingAgentMailSet({ on }), onSettled: () => qc.invalidateQueries({ queryKey }) });
  return { news: query.data?.news ?? [], mail: query.data?.mail ?? null, isError: query.isError && query.data === undefined, seen, setMail };
}
export type AgentRecordLine = interfaces.AgentRecordLine;

/** What the agent does with its queue and the boxes of its import services. The boxes and the queue are read again after each, a refused one too. */
export function useAgentQueueActions() {
  const qc = useQueryClient();
  const onSettled = () => rereadPortal(qc, "boxes");
  type Some = { sailingId: string; shipmentIds: string[] };
  const ask = useMutation({ mutationFn: ({ serviceId, ...input }: AgentBookingInput & { serviceId: string; kind: string; requestId?: string }) => api.shipments.coLoadingAgentCargoAsk(serviceId, input), onSettled });
  const change = useMutation({ mutationFn: ({ id, ...input }: AgentBookingInput & { id: string; expected: string }) => api.shipments.coLoadingAgentCargoChange(id, input), onSettled });
  const withdraw = useMutation({ mutationFn: ({ id, expected }: { id: string; expected: string }) => api.shipments.coLoadingAgentCargoWithdraw(id, { expected }), onSettled });
  const received = useMutation({ mutationFn: (input: Parameters<typeof api.shipments.coLoadingAgentReceived>[0]) => api.shipments.coLoadingAgentReceived(input), onSettled });
  const hold = useMutation({ mutationFn: (input: { shipmentIds: string[]; reason: string; note: string }) => api.shipments.coLoadingAgentHold(input), onSettled });
  const put = useMutation({ mutationFn: ({ sailingId, shipmentIds }: Some) => api.shipments.coLoadingAgentPut(sailingId, { shipmentIds }), onSettled });
  const takeOut = useMutation({ mutationFn: ({ sailingId, shipmentIds }: Some) => api.shipments.coLoadingAgentTakeOut(sailingId, { shipmentIds }), onSettled });
  const move = useMutation({ mutationFn: ({ sailingId, ...input }: Some & { toSailingId: string; reason: string }) => api.shipments.coLoadingAgentMove(sailingId, input), onSettled });
  const mark = useMutation({ mutationFn: ({ sailingId, ...input }: Some & { state: string; shortReason?: string; shortNote?: string; loadedColli?: number | null }) => api.shipments.coLoadingAgentMark(sailingId, input), onSettled });
  const close = useMutation({ mutationFn: (sailingId: string) => api.shipments.coLoadingAgentClose(sailingId), onSettled });
  const details = useMutation({ mutationFn: ({ sailingId, ...input }: { sailingId: string; details: AgentBoxDetails; expected: string | null }) => api.shipments.coLoadingAgentBoxDetails(sailingId, input), onSettled });
  const correct = useMutation({ mutationFn: ({ sailingId, ...input }: { sailingId: string; kind: string; text: string }) => api.shipments.coLoadingAgentBoxCorrect(sailingId, input), onSettled });
  const propose = useMutation({ mutationFn: ({ serviceId, ...input }: BoxProposalInput & { serviceId: string }) => api.shipments.coLoadingAgentBoxPropose(serviceId, input), onSettled });
  const withdrawBox = useMutation({ mutationFn: (id: string) => api.shipments.coLoadingAgentBoxWithdraw(id), onSettled });
  return { ask, change, withdraw, received, hold, put, takeOut, move, mark, close, details, correct, propose, withdrawBox };
}

/** An import service's handling agent's queue, for our people. */
export function useServiceAgentQueue(serviceId: string, enabled: boolean) {
  const query = useQuery({
    queryKey: [...LIST_KEY, "agent-queue", serviceId],
    queryFn: () => api.shipments.coLoadingServiceAgentQueue(serviceId),
    enabled: enabled && isUuid(serviceId),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  return { queue: query.data ?? null, isLoading: query.isLoading, isError: query.isError, error: query.error, refreshFailed: refreshFailed(query), refetch: query.refetch };
}

export const AGENT_WORK_KEY = ["co-loading-agent-work"] as const;

/** What our people confirm to a handling agent and answer it. The pages and the bell are read again after each, a refused one too. */
export function useServiceAgentActions(serviceId: string) {
  const qc = useQueryClient();
  const onSettled = () => {
    void qc.invalidateQueries({ queryKey: AGENT_WORK_KEY });
    return afterShipmentSailingWrite(qc);
  };
  const confirm = useMutation({ mutationFn: (input: { shipmentIds: string[]; note?: string }) => api.shipments.coLoadingAgentConfirm(serviceId, input), onSettled });
  const note = useMutation({ mutationFn: (input: { shipmentIds: string[]; note: string }) => api.shipments.coLoadingAgentNote(serviceId, input), onSettled });
  const remind = useMutation({ mutationFn: (input: { shipmentIds: string[]; subject: string; text: string }) => api.shipments.coLoadingServiceAgentRemind(serviceId, input), onSettled });
  const takeBack = useMutation({ mutationFn: (shipmentIds: string[]) => api.shipments.coLoadingAgentTakeBack(serviceId, { shipmentIds }), onSettled });
  const acceptMeasured = useMutation({ mutationFn: (input: { shipmentId: string; expected: string }) => api.shipments.coLoadingAgentMeasuredAccept(serviceId, input), onSettled });
  /** One of several: `refresh` follows once, after the last. */
  const acceptOne = ({ id, ...params }: { id: string; expected: string } & AcceptedWith) => api.shipments.coLoadingAgentCargoAccept(id, params);
  const accept = useMutation({ mutationFn: acceptOne, onSettled });
  const refuseOne = ({ id, ...params }: { id: string; expected: string; reason: string }) => api.shipments.coLoadingAgentCargoRefuse(id, params);
  const approveBox = useMutation({ mutationFn: ({ id, corrected }: { id: string; corrected?: interfaces.AgentBoxCorrected }) => api.shipments.coLoadingAgentBoxApprove(id, { corrected }), onSettled });
  const refuseBox = (id: string, reason: string) => api.shipments.coLoadingAgentBoxRefuse(id, { reason });
  return { confirm, note, remind, takeBack, acceptMeasured, accept, acceptOne, refuseOne, approveBox, refuseBox, refresh: onSettled };
}

const TO_LOOK_AT_KEY = [...LIST_KEY, "to-look-at"];

/** The bell: the sailings with a red mark. Nobody marks them as read, so it is read again as the sailings are (every two minutes). */
export function useSailingsToLookAt() {
  useBellBeat(TO_LOOK_AT_KEY, PAGE_REFRESH_MS);
  const query = useQuery({ queryKey: TO_LOOK_AT_KEY, queryFn: () => bellRead("sailingsToLookAt", () => api.shipments.coLoadingToLookAt()) });
  return query.data ?? { count: 0, sailings: [] };
}

/** The bell: what handling agents wait for on import services, and what they did in our boxes. */
export function useAgentWork() {
  const qc = useQueryClient();
  useBellBeat(AGENT_WORK_KEY, 60_000);
  const query = useQuery({ queryKey: AGENT_WORK_KEY, queryFn: () => bellRead("agentWork", () => api.shipments.coLoadingAgentWork()) });
  const seen = useMutation({ mutationFn: (ids: string[]) => api.shipments.coLoadingAgentWorkSeen({ ids }), onSettled: () => qc.invalidateQueries({ queryKey: AGENT_WORK_KEY }) });
  return { waiting: query.data?.waiting ?? [], acts: query.data?.acts ?? [], seen };
}

export type AgentChange = interfaces.AgentChange;
export type AgentChangeToDecide = interfaces.AgentChangeToDecide;
/** Where a booking the agent may ask to change was made, and its id there. */
export type ChangeOf = Pick<AgentChange, "source" | "sourceId">;

/** What the agent asked to change of its accepted bookings (`agent`: whose, for our own people). */
export function useAgentChanges(agent?: string) {
  const query = useQuery({ queryKey: [...LIST_KEY, "agent", agent ?? "own", "changes"], queryFn: async () => (await api.shipments.coLoadingAgentChanges({ agent })).data, staleTime: 0, refetchInterval: PORTAL_REFRESH_MS, refetchOnWindowFocus: true });
  return { changes: query.data ?? [], isError: query.isError && query.data === undefined, error: query.error, refreshFailed: refreshFailed(query), refetch: query.refetch };
}

/** The booking as it is agreed now, read when the form opens. */
export function useAgentChangeStart(of: ChangeOf | null) {
  return useQuery({ queryKey: [...LIST_KEY, "agent", "own", "change-start", of?.source, of?.sourceId], queryFn: () => api.shipments.coLoadingAgentChangeStart(of!.source, of!.sourceId), enabled: of !== null, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
}

export function useAgentChangeActions() {
  const qc = useQueryClient();
  const onSettled = () => rereadPortal(qc, "changes", "boxes");
  const ask = useMutation({ mutationFn: (input: Parameters<typeof api.shipments.coLoadingAgentChangeAsk>[0]) => api.shipments.coLoadingAgentChangeAsk(input), onSettled });
  const withdraw = useMutation({ mutationFn: ({ id, expected }: { id: string; expected: string }) => api.shipments.coLoadingAgentChangeWithdraw(id, { expected }), onSettled });
  return { ask, withdraw };
}

/** What a service's handling agent asks to change, for our people. */
export function useServiceAgentChanges(serviceId: string) {
  const query = useQuery({
    queryKey: [...LIST_KEY, "agent-changes", serviceId],
    queryFn: async () => (await api.shipments.coLoadingServiceAgentChanges(serviceId)).data,
    enabled: isUuid(serviceId),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  return { changes: query.data ?? [], isError: query.isError && query.data === undefined, error: query.error, refreshFailed: refreshFailed(query), refetch: query.refetch };
}

export function useDecideAgentChange() {
  const qc = useQueryClient();
  const onSettled = () => {
    void qc.invalidateQueries({ queryKey: AGENT_WORK_KEY });
    return afterShipmentSailingWrite(qc);
  };
  /** One of several: `refresh` follows once, after the last. */
  const acceptOne = ({ id, expected }: { id: string; expected: string }) => api.shipments.coLoadingServiceAgentChangeAccept(id, { expected });
  const refuseOne = ({ id, ...params }: { id: string; expected: string; reason: string }) => api.shipments.coLoadingServiceAgentChangeRefuse(id, params);
  const accept = useMutation({ mutationFn: acceptOne, onSettled });
  return { accept, acceptOne, refuseOne, refresh: onSettled };
}

export type AgentMoney = interfaces.AgentMoney;
export type AgentCostToDecide = interfaces.AgentCostToDecide;

/** The agent's money with us (`agent`: whose, for our own people). */
export function useAgentMoney(agent?: string) {
  const query = useQuery({ queryKey: [...LIST_KEY, "agent", agent ?? "own", "money"], queryFn: () => api.shipments.coLoadingAgentMoney({ agent }), staleTime: 0, refetchInterval: PORTAL_REFRESH_MS, refetchOnWindowFocus: true });
  return { money: query.data ?? null, isLoading: query.isLoading, isError: query.isError && query.data === undefined, error: query.error, refreshFailed: refreshFailed(query), refetch: query.refetch };
}

/** The agent's own charges to us: sent, and taken back while they wait. */
export function useAgentChargeActions() {
  const qc = useQueryClient();
  const onSettled = () => rereadPortal(qc, "money");
  const ask = useMutation({ mutationFn: (input: Parameters<typeof api.shipments.coLoadingAgentChargeAsk>[0]) => api.shipments.coLoadingAgentChargeAsk(input), onSettled });
  const withdraw = useMutation({ mutationFn: ({ id, expected }: { id: string; expected: string }) => api.shipments.coLoadingAgentChargeWithdraw(id, { expected }), onSettled });
  return { ask, withdraw };
}

/** What a service's handling agent charges us, and where its agreed amounts are missing, for our people. */
export function useServiceAgentCharges(serviceId: string) {
  const query = useQuery({
    queryKey: [...LIST_KEY, "agent-charges", serviceId],
    queryFn: () => api.shipments.coLoadingAgentChargesWaiting(serviceId),
    enabled: isUuid(serviceId),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  return { charges: query.data?.charges ?? [], notOnJob: query.data?.notOnJob ?? [], loaded: query.data !== undefined, isError: query.isError && query.data === undefined, error: query.error, refreshFailed: refreshFailed(query), refetch: query.refetch };
}

/** A manager's answer: accepted, it is a cost of the shipment or of the box, so the costs shown elsewhere are read again. */
export function useDecideAgentCharge() {
  const qc = useQueryClient();
  const onSettled = () => {
    void qc.invalidateQueries({ queryKey: AGENT_WORK_KEY });
    void qc.invalidateQueries({ queryKey: ["invoicing"] });
    return afterShipmentSailingWrite(qc);
  };
  /** One of several: `refresh` follows once, after the last. */
  const acceptOne = ({ id, ...params }: { id: string; expected: string; how?: "add" | "replace"; kind?: "origin" | "ocean" | "destination" }) => api.shipments.coLoadingAgentChargeAccept(id, params);
  const refuseOne = ({ id, ...params }: { id: string; expected: string; reason: string }) => api.shipments.coLoadingAgentChargeRefuse(id, params);
  const accept = useMutation({ mutationFn: acceptOne, onSettled });
  return { accept, acceptOne, refuseOne, refresh: onSettled };
}

/** How the parties of a booking that waits stand in sanctions screening, read while it is about to be accepted. */
export function useRequestScreening(of: { source: AgentChange["source"]; id: string } | null) {
  const query = useQuery({ queryKey: [...LIST_KEY, "request-screening", of?.source, of?.id], queryFn: () => api.shipments.coLoadingAgentRequestScreening(of!.source, of!.id), enabled: of !== null, staleTime: 0 });
  return { screening: query.data ?? null, isLoading: query.isLoading, isError: query.isError };
}

/** One sailing of the agent portal with its box. */
export function useAgentSailing(id: string, agent?: string, enabled = true) {
  const isId = isUuid(id);
  const query = useQuery({
    queryKey: [...LIST_KEY, "agent", agent ?? "own", id],
    queryFn: () => api.shipments.coLoadingAgentSailing(id, { agent }),
    enabled: enabled && isId,
    refetchInterval: PORTAL_REFRESH_MS,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: (failures, err) => !isNotFound(err) && failures < 1,
  });
  const notFound = !isId || isNotFound(query.error);
  return { data: notFound ? null : (query.data ?? null), isLoading: query.isLoading, notFound, isError: query.isError && !notFound, error: query.error, refreshFailed: refreshFailed(query) && !notFound, refetch: query.refetch };
}

/**
 * The board of all services (Council Outlay 14, A6): their sailings still to come, and each
 * service's shipments waiting for a box. Boxes fill from other people's work, so it is read again
 * on opening and on coming back to the window. Under the Co-Loading key: every link, move and edit reads it again.
 * `enabled`: a dialog that offers its sailings asks for it only while open.
 */
export function useCoLoadingBoard(enabled = true) {
  const query = useQuery({
    queryKey: BOARD_KEY,
    queryFn: () => api.shipments.coLoadingBoard(),
    enabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: PAGE_REFRESH_MS,
  });
  return { board: query.data ?? null, isLoading: query.isLoading, isError: query.isError, error: query.error, refreshFailed: refreshFailed(query), refetch: query.refetch, readAt: query.dataUpdatedAt };
}
export type BoardSailing = NonNullable<ReturnType<typeof useCoLoadingBoard>["board"]>["sailings"][number];

/** The profit of the board's sailings, by sailing id. Managers only: `enabled` keeps others from asking. */
export function useBoardProfits(enabled: boolean) {
  const query = useQuery({
    queryKey: [...LIST_KEY, "board", "profits"],
    queryFn: () => api.shipments.coLoadingBoardProfits(),
    enabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  return { profits: new Map((query.data?.data ?? []).map((p) => [p.sailingId, p])), isLoading: query.isLoading };
}

/**
 * A sailing's shipments beside its facts (Council Outlay 14, A3): what "Copy to linked shipments"
 * would change on each, and the ports that differ. Shipments are edited on their own pages, so it is
 * read again on opening and on coming back to the window. `enabled` false: read only when asked to (`refetch`).
 */
export function useSailingShipmentFacts(sailingId: string, enabled = true) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: sailingKey(sailingId, "shipment-facts"),
    queryFn: () => api.shipments.coLoadingSailingShipmentFacts(sailingId),
    enabled: enabled && isUuid(sailingId),
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  // The shipments change: their lists and pages are read again, and the comparison with them; the Master Jobs they are on when next shown.
  const copy = useMutation({
    mutationFn: (shipmentIds: string[]) => api.shipments.coLoadingSailingCopyToShipments(sailingId, { shipmentIds }),
    onSuccess: () => {
      invalidateMasterJobViews(qc, "none");
      return Promise.all([qc.invalidateQueries({ queryKey: ["shipments"] }), qc.invalidateQueries({ queryKey: sailingKey(sailingId) })]);
    },
  });
  // A failed first read is said (isLoadingError): no facts then is not "nothing differs". A failed refresh keeps them as last read.
  return { facts: query.data?.data ?? [], isLoading: query.isLoading, isError: query.isLoadingError, error: query.error, refetch: query.refetch, copy };
}
export type SailingShipmentFacts = ReturnType<typeof useSailingShipmentFacts>["facts"][number];

/**
 * Customer notices recorded for a sailing's shipments: the sailing's list as the server gives it back. They stand on each
 * shipment's Tracking tab too, and a "rolled" one in the customer's Communication log (Owl Council 2, S2): those are read again,
 * and so are the sailing's own read and the board, whose count of customers not told the header and the board show - and the
 * other sailings' lists and counts: a shipment rolled twice is on two of them, and told on one it is told on both.
 */
export function afterSailingNotices(qc: QueryClient, id: string, notices: interfaces.SailingCustomerNotices) {
  qc.setQueryData(sailingKey(id, "notices"), notices);
  return Promise.all([
    qc.invalidateQueries({ queryKey: ["shipment-tracking"] }),
    qc.invalidateQueries({ queryKey: ["customer-notes"] }),
    qc.invalidateQueries({ queryKey: sailingKey(id), exact: true }),
    qc.invalidateQueries({ queryKey: BOARD_KEY, exact: true }),
    qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === LIST_KEY[0] && q.queryKey[1] === "sailing" && q.queryKey[2] !== id && (q.queryKey.length === 3 || q.queryKey[3] === "notices") }),
  ]);
}

/** What a sailing's customers are told of: a list each on Customers to tell. */
export type SailingNoticeKind = "sailed" | "rolled" | "left_behind" | "dates_changed";

/** A sailing's customer notices (Council Outlay 14, C6; Outlay 19, S1, S2): who was told the cargo sailed, was rolled or left behind, or that its dates changed, and the recording of it for several shipments. */
export function useSailingNotices(id: string) {
  const qc = useQueryClient();
  const key = sailingKey(id, "notices");
  const query = useQuery({ queryKey: key, queryFn: () => api.shipments.coLoadingSailingNotices(id), enabled: !!id });
  const record = useMutation({
    mutationFn: (input: { kind: SailingNoticeKind; shipmentIds: string[]; channel: string; note?: string; seen?: { shipmentId: string; toldAt?: string; movedAt?: string }[] }) => api.shipments.coLoadingSailingNoticesRecord(id, input),
    onSuccess: (notices) => afterSailingNotices(qc, id, notices),
    // Refused as a ticked shipment left the list meanwhile, was moved on or its customer told: read again, so it goes and takes its tick with it, or shows who told them.
    onError: () => qc.invalidateQueries({ queryKey: key }),
  });
  // Only a failed first read is an error (isLoadingError): a failed refresh keeps the lists, their ticks and the note typed.
  return { notices: query.data ?? null, isLoading: query.isLoading, isError: query.isLoadingError, record };
}

/** The sailing's shipments picked for its Master Job; one marked Short-shipped is taken only when confirmed. */
export type MasterJobPick = { shipmentIds: string[]; shortShippedConfirmed?: boolean };
/** What the sailing has otherwise than its Master Job, as the server gives it. */
export type MasterJobChange = { field: string; label: string; old: string; next: string };

/**
 * A sailing's Master Job (Council Outlay 14, C2): read, made from the sailing's shipments, linked by its MCZ number, more shipments put on it, the sailing's vessel and dates written onto it, unlinked.
 * A Master Job writes onto its shipments, so the shipments lists, the Master Jobs and every view of the sailing are read again.
 * Under the sailing's key: its list of the sailing's shipments is read again when one is linked, moved or taken off,
 * and on coming back to the window: a colleague makes or links one meanwhile.
 */
export function useSailingMasterJob(id: string) {
  const qc = useQueryClient();
  const key = sailingKey(id, "master-job");
  const query = useQuery({ queryKey: key, queryFn: () => api.shipments.coLoadingSailingMasterJob(id), enabled: !!id, staleTime: 0, refetchOnWindowFocus: true });
  const settle = (now: interfaces.SailingMasterJob) => {
    qc.setQueryData(key, now);
    return afterShipmentSailingWrite(qc);
  };
  // A refused change may still have changed something (a Master Job made, its shipments not linked): read again either way.
  const reread = () => {
    invalidateMasterJobViews(qc);
    return qc.invalidateQueries({ queryKey: key });
  };
  const create = useMutation({ mutationFn: (picked: MasterJobPick) => api.shipments.coLoadingSailingMasterJobSet(id, picked), onSuccess: settle, onError: reread });
  const link = useMutation({ mutationFn: (mczNumber: string) => api.shipments.coLoadingSailingMasterJobSet(id, { mczNumber }), onSuccess: settle, onError: reread });
  // Both name the Master Job the card showed: with another one by now they are refused.
  const putOn = useMutation({ mutationFn: (picked: MasterJobPick & { masterJobId?: string }) => api.shipments.coLoadingSailingMasterJobShipments(id, picked), onSuccess: settle, onError: reread });
  // The differences as they were shown: the server refuses when they are others by now.
  const copyFacts = useMutation({
    mutationFn: (changes: MasterJobChange[]) => api.shipments.coLoadingSailingMasterJobFacts(id, { changes: changes.map(({ field, old, next }) => ({ field, old, next })) }),
    onSuccess: settle,
    onError: reread,
  });
  const unlink = useMutation({ mutationFn: (masterJobId: string) => api.shipments.coLoadingSailingMasterJobUnlink(id, { masterJobId }), onSuccess: settle, onError: reread });
  return { data: query.data ?? null, isLoading: query.isLoading, isError: query.isError, error: query.error, refetch: query.refetch, create, link, putOn, copyFacts, unlink };
}

/** What the handling agent gave of an import sailing's box, with its copy to the Master Job and the answer to its corrections (Council Outlay 18, B1, B8). */
export function useSailingAgentBox(id: string) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: sailingKey(id, "agent-box"), queryFn: () => api.shipments.coLoadingSailingAgentBox(id), enabled: !!id, staleTime: 0, refetchOnWindowFocus: true });
  // Refused too: a copy may have been written in part, and a correction answered by a colleague.
  const onSettled = () => {
    void qc.invalidateQueries({ queryKey: AGENT_WORK_KEY });
    return afterShipmentSailingWrite(qc);
  };
  // The differences as they were shown: the server refuses when they are others by now.
  const copy = useMutation({ mutationFn: (changes: MasterJobChange[]) => api.shipments.coLoadingSailingAgentBoxCopy(id, { changes: changes.map(({ field, old, next }) => ({ field, old, next })) }), onSettled });
  const answer = useMutation({ mutationFn: ({ correctionId, answer }: { correctionId: string; answer: string }) => api.shipments.coLoadingBoxCorrectionDone(correctionId, { answer }), onSettled });
  return { data: query.data ?? null, isError: query.isError, error: query.error, refetch: query.refetch, copy, answer };
}

/** A service's money settings (Council Outlay 14, B4), for managers: the box costs a new sailing starts with, and the minimum earning per W/M. Saving reads every sailing's earnings again. */
export function useServiceMoney(serviceId: string, enabled: boolean) {
  const qc = useQueryClient();
  const key = [...LIST_KEY, "service-money", serviceId];
  const query = useQuery({ queryKey: key, queryFn: () => api.shipments.coLoadingServiceMoney(serviceId), enabled: enabled && isUuid(serviceId) });
  type Money = { defaultBoxCosts: { kind: string; amount: number | null; currency: string; note: string }[] | null; minEarningPerWm: number | null };
  const save = useMutation({
    // `expected`: the settings the dialog showed. Refused when a colleague changed them since.
    mutationFn: (money: Money & { expected?: Money }) => api.shipments.coLoadingServiceMoneySet(serviceId, money),
    onSuccess: () => qc.invalidateQueries({ queryKey: LIST_KEY }),
  });
  // `refetch`: the dialog reads them anew each time it opens, and after a refused save.
  return { money: query.data ?? null, isLoading: query.isLoading, isError: query.isError, refetch: query.refetch, save };
}

/** Who fills the service's box, and who is missing (Owl Council 2, S12). No money: for everyone. */
export function useServiceFillers(serviceId: string) {
  const query = useQuery({ queryKey: [...LIST_KEY, "service-fillers", serviceId], queryFn: () => api.shipments.coLoadingServiceFillers(serviceId), enabled: isUuid(serviceId), staleTime: 0, refetchOnWindowFocus: true });
  return { fillers: query.data ?? null, isLoading: query.isLoading, refreshFailed: refreshFailed(query), error: query.error, refetch: query.refetch };
}

/** The service month by month (Owl Council 2, M4): managers only, as its money. */
export function useServiceMonths(serviceId: string, enabled: boolean) {
  const query = useQuery({ queryKey: [...LIST_KEY, "service-months", serviceId], queryFn: () => api.shipments.coLoadingServiceMonths(serviceId), enabled: enabled && isUuid(serviceId), staleTime: 0, refetchOnWindowFocus: true });
  return { months: query.data ?? null, isLoading: query.isLoading, refreshFailed: refreshFailed(query), error: query.error, refetch: query.refetch };
}

/** The parties a sailing carries and how each stands in sanctions screening (Owl Council 2, C9). */
export function useSailingScreening(id: string) {
  const query = useQuery({ queryKey: sailingKey(id, "screening"), queryFn: () => api.shipments.coLoadingSailingScreening(id), enabled: isUuid(id), staleTime: 0, refetchOnWindowFocus: true });
  return { screening: query.data ?? null, isLoading: query.isLoading, isError: query.isError, error: query.error, isFetching: query.isFetching, refetch: query.refetch };
}

/**
 * What a screening recorded - of a Customer Database company (useScreening), or of a name typed by hand on a sailing's
 * card - leaves stale in Co-Loading: every mark of it under the Co-Loading key (the board, the sailings' cards and
 * headers, the shipment page's sailing read that carries its mark), and the shipments Link shipments offers, whose rows
 * carry their parties' screening (Test Council S2-Q2).
 */
export const invalidateCoLoadingScreening = (qc: QueryClient) => Promise.all([qc.invalidateQueries({ queryKey: LIST_KEY }), qc.invalidateQueries({ queryKey: CANDIDATES_KEY })]);

/**
 * Recording a screening of a party typed by hand on the sailing's card (Test Council S2-Q3). The card
 * takes the sailing's screening the answer brings; every other mark is read again (invalidateCoLoadingScreening).
 */
export function useSailingScreeningRecord(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: { name: string; result: string; lists: string; note?: string }) => api.shipments.coLoadingSailingScreeningRecord(id, params),
    onSuccess: (screening) => {
      qc.setQueryData(sailingKey(id, "screening"), screening);
      return invalidateCoLoadingScreening(qc);
    },
  });
}

/** The month-end accrual list of a month, YYYY-MM (Owl Council 2, F10): managers only. Read while `enabled` (its dialog is open). */
export function useCoLoadingAccruals(month: string, enabled: boolean) {
  const query = useQuery({ queryKey: [...LIST_KEY, "accruals", month], queryFn: () => api.shipments.coLoadingAccruals({ month }), enabled: enabled && /^\d{4}-\d{2}$/.test(month), staleTime: 0 });
  return { accruals: query.data ?? null, isLoading: query.isLoading, isError: query.isError, error: query.error, refetch: query.refetch };
}

/** A service's trend (Council Outlay 14, B5), for managers: live figures, read again when the page is looked at. */
export function useServiceTrend(serviceId: string, enabled: boolean) {
  const query = useQuery({ queryKey: [...LIST_KEY, "service-trend", serviceId], queryFn: () => api.shipments.coLoadingServiceTrend(serviceId), enabled: enabled && isUuid(serviceId), staleTime: 0, refetchOnWindowFocus: true });
  return { trend: query.data ?? null, isLoading: query.isLoading, refreshFailed: refreshFailed(query), error: query.error, refetch: query.refetch };
}
