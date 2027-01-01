"use client";

// One Co-Loading sailing: its page, its box, its shipments, its money and its departure. Import these hooks from useCoLoadingServices.

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, isNotFound } from "@/lib/api";
import type { controllers, interfaces } from "@/lib/api/client";
import { isUuid } from "@/lib/uuid";
import { invalidateMasterJobViews } from "./useShipments";
import { BOARD_KEY, LIST_KEY, invalidateBoard, PAGE_REFRESH_MS, afterMark, afterSailingLogWrite, invalidateAfterSailingLinks, invalidateCoLoadingScreening, refreshFailed, sailingKey } from "./coLoadingKeys";

/** What a move to another sailing may take with it (Owl Council 2, L4): the new sailing's vessel and dates on the shipments, and off the old sailing's Master Job. */
export interface RollOptions {
  copyFacts: boolean;
  leaveMasterJob: boolean;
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

export type CoLoadingSailing = interfaces.CoLoadingSailingItem;
export type CoLoadingSailingNew = controllers.CoLoadingSailingCreateRequest;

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
  return { earnings: query.data ?? null, isLoading: query.isLoading, isError: query.isError, isFetching: query.isFetching, refetch: query.refetch, readAt: query.dataUpdatedAt };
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
export type SailingShown = { vessel: string; voyage: string; pol: string; pod: string; hub: string; containerType: string; containerCount: number; cutoffDate: string | null; cutoffTime: string; docsCutoffDate: string | null; docsCutoffTime: string; departureDate: string | null; /** The containers it knew to have box costs. */ costedContainers?: number[] };

/** What "Edit sailing" sends: the sailing's facts with its number of containers and its dates, and the sailing as the form showed it. */
export type SailingEditInput = { containerCount: number; cutoffDate: string | null; cutoffTime: string; docsCutoffDate: string | null; docsCutoffTime: string; departureDate: string | null; vessel?: string; voyage?: string; pol?: string; pod?: string; hub?: string; containerType?: string; expected?: SailingShown };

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
export type SailingStageInput = { stage: string; markLoaded?: boolean; unmarked?: number; actualDeparture?: string; writeAtd?: boolean; replaceAtd?: boolean; leaveMasterJobIds?: string[]; sailedInBoxIds?: string[]; clearAtd?: boolean; screeningReason?: string; noMrnReason?: string; shipmentStatus?: string };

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
  void invalidateBoard(qc);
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
 * request. `isRead`: false while nothing has read it; read with no sailing, the shipment is on none - `takenOff` is then the one it was on last.
 */
export function useShipmentSailingOnPage(shipment: { id: string; serviceName?: string | null; freightMode?: string | null; loadType?: string | null }) {
  const query = useQuery({
    queryKey: shipmentSailingKey(shipment.id, shipmentSailingKind(shipment)),
    queryFn: () => api.shipments.coLoadingShipmentSailing(shipment.id),
    enabled: false,
  });
  return { sailing: query.data?.on ?? null, takenOff: query.data?.takenOff ?? null, isRead: !!query.data };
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
      return Promise.all([qc.invalidateQueries({ queryKey: sailingKey(id), exact: true }), qc.invalidateQueries({ queryKey: [...LIST_KEY, "sailings"] }), invalidateBoard(qc)]);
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
 * A manager cancels the sailing (Council Outlay 19, K14): its shipments go to another one or to the waiting list. Whatever the
 * answer, all of Co-Loading and the shipments are read again: refused half way, some have left it already.
 */
export function useSailingCancel(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { reason: string; toSailingId: string | null; copyFacts?: boolean }) => api.shipments.coLoadingSailingCancel(id, input),
    onSettled: () => afterShipmentSailingWrite(qc),
  });
}

/** Where the rest of a shipment loaded in part went (W4). Refused when somebody said it meanwhile: the box is read again either way. */
export function useSailingRest(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ shipmentId, ...said }: { shipmentId: string; decision: string; toSailingId?: string; note?: string; seenAt: string | null }) => api.shipments.coLoadingSailingRest(id, shipmentId, said),
    // The sailing it goes on says so too, so every sailing is read again.
    onSettled: () => qc.invalidateQueries({ queryKey: LIST_KEY }),
  });
}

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
    mutationFn: (input: { shipmentIds: string[]; state: string; leaveMasterJob?: boolean; shortReason?: string; shortNote?: string; loadedColli?: number | null; noMrnReason?: string }) => api.shipments.coLoadingSailingLoadStates(sailingId, input),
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

/** What Link shipments offers: a shipments list, so a link or a removal reads it again; a screening recorded too (its rows carry it). */
export const CANDIDATES_KEY = ["shipments", "sailing-picker"] as const;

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
export type SailingNoticeKind = "sailed" | "rolled" | "left_behind" | "dates_changed" | "booking_confirmed";

/** A sailing's customer notices (Council Outlay 14, C6; Outlay 19, S1, S2): who was told the cargo sailed, was rolled or left behind, or that its dates changed, and the recording of it for several shipments. */
export function useSailingNotices(id: string) {
  const qc = useQueryClient();
  const key = sailingKey(id, "notices");
  const query = useQuery({ queryKey: key, queryFn: () => api.shipments.coLoadingSailingNotices(id), enabled: !!id });
  const record = useMutation({
    mutationFn: (input: { kind: SailingNoticeKind; shipmentIds: string[]; channel: string; note?: string; seen?: { shipmentId: string; toldAt?: string; movedAt?: string }[]; told?: { shipmentId: string; party: string; eta?: string }[] }) => api.shipments.coLoadingSailingNoticesRecord(id, input),
    onSuccess: (notices) => afterSailingNotices(qc, id, notices),
    // Refused as a ticked shipment left the list meanwhile, was moved on or its customer told: read again, so it goes and takes its tick with it, or shows who told them.
    onError: () => qc.invalidateQueries({ queryKey: key }),
  });
  // Only a failed first read is an error (isLoadingError): a failed refresh keeps the lists, their ticks and the note typed.
  return { notices: query.data ?? null, isLoading: query.isLoading, isError: query.isLoadingError, record };
}

/**
 * What the messages to the customers of these shipments are written from (Council Outlay 19, S3, S4). Read once as the window
 * opens, and not behind it: a text somebody is writing does not change under them.
 */
export function useSailingMessages(id: string, kind: SailingNoticeKind, shipmentIds: readonly string[], opened: number) {
  const query = useQuery({
    queryKey: ["co-loading-messages", id, kind, [...shipmentIds].sort().join(","), opened],
    queryFn: () => api.shipments.coLoadingSailingMessages(id, { kind, shipmentIds: [...shipmentIds] }),
    enabled: !!id && shipmentIds.length > 0,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  return { messages: query.data ?? null, isLoading: query.isLoading, error: query.error, refetch: query.refetch };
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

/** The parties a sailing carries and how each stands in sanctions screening (Owl Council 2, C9). */
export function useSailingScreening(id: string) {
  const query = useQuery({ queryKey: sailingKey(id, "screening"), queryFn: () => api.shipments.coLoadingSailingScreening(id), enabled: isUuid(id), staleTime: 0, refetchOnWindowFocus: true });
  return { screening: query.data ?? null, isLoading: query.isLoading, isError: query.isError, error: query.error, isFetching: query.isFetching, refetch: query.refetch };
}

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
