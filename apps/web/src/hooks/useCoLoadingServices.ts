"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, isNotFound } from "@/lib/api";
import type { controllers, interfaces } from "@/lib/api/client";
import { bellRead } from "@/lib/bellRead";
import { isUuid } from "@/lib/uuid";
import { useBellBeat } from "./useBellBeat";
import { AGENT_BOOKINGS_WAITING_KEY, AGENT_WORK_KEY, BOARD_KEY, LIST_KEY, PAGE_REFRESH_MS, afterServiceRefused, refreshFailed, invalidateCoLoadingScreening } from "./coLoadingKeys";
import type { CoLoadingSailingNew } from "./useCoLoadingSailing";
export * from "./coLoadingKeys";
export * from "./useCoLoadingSailing";
export * from "./useCoLoadingAgent";

export type CoLoadingService = interfaces.CoLoadingServiceItem;
export type CoLoadingServiceNew = controllers.CoLoadingServiceCreateRequest;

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
    mutationFn: (input: { direction: "import" | "export"; steps: string[]; expected?: string[]; due?: interfaces.ChecklistDue[]; expectedDue?: interfaces.ChecklistDue[] }) => api.shipments.coLoadingSettingsChecklist(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: LIST_KEY }),
  });
  // The day the waiting lists count from (Owl Council 2, L3): the board's waiting counts and every waiting list are read again.
  const saveWaitingFrom = useMutation({
    mutationFn: (input: { waitingFrom: string | null; expected?: string | null }) => api.shipments.coLoadingSettingsWaitingFrom(input),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: LIST_KEY }), qc.invalidateQueries({ queryKey: ["shipments", "co-loading-waiting"] })]),
  });
  // How long a clear screening counts (Council Outlay 19, C8): every screening mark of Co-Loading goes by it, a shipment's own page too.
  const saveScreeningDays = useMutation({
    mutationFn: (input: { days: number; expected?: number }) => api.shipments.coLoadingSettingsScreeningDays(input),
    onSuccess: () => invalidateCoLoadingScreening(qc),
  });
  // `refetch`: Settings reads them anew each time it opens, so a colleague's change since shows (COL-0209), and after a refused save.
  return { settings: query.data ?? null, isError: query.isError, refetch: query.refetch, save, saveChecklist, saveWaitingFrom, saveScreeningDays };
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

/** A manager sets a service's lower cargo weight for its inland leg, or takes it off. */
export function useCoLoadingInlandWeight(serviceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { inlandWeightKg: number | null; expected?: number | null }) => api.shipments.coLoadingServiceInlandWeight(serviceId, v),
    onSuccess: () => qc.invalidateQueries({ queryKey: LIST_KEY }),
    onError: () => afterServiceRefused(qc, serviceId),
  });
}

/** A manager sets where customers bring their cargo for a service, or takes it off (""). */
export function useCoLoadingDeliverTo(serviceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { deliverTo: string; expected?: string }) => api.shipments.coLoadingServiceDeliverTo(serviceId, v),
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

/** A service's cancelled sailings, the last one first (Council Outlay 19, K14): read once its list is opened. */
export function useCancelledSailings(serviceId: string) {
  const query = useQuery({
    queryKey: [...LIST_KEY, "cancelled-sailings", serviceId],
    queryFn: () => api.shipments.coLoadingCancelledSailings(serviceId),
    enabled: isUuid(serviceId),
    staleTime: 0,
  });
  return { cancelled: query.data?.data ?? [], isError: query.isLoadingError, error: query.error, refetch: query.refetch };
}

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
  // The next 4, 8 or 12 at once (Council Outlay 19, K9): those the service has already are skipped.
  const createSeveral = useMutation({
    mutationFn: (sailings: CoLoadingSailingNew[]) => api.shipments.coLoadingSailingsCreate(serviceId, { sailings }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });
  // `refetch`: a list that could not be read is read again by hand (Schedule to send, Test Council S2-10).
  return { sailings: query.data?.data ?? [], older: query.data?.older ?? 0, isReadingMore: query.isPlaceholderData, isLoading: query.isLoading, isError: query.isError, isLoadingError: query.isLoadingError, refreshFailed: refreshFailed(query), error: query.error, refetch: query.refetch, create, createSeveral };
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

const TO_LOOK_AT_KEY = [...LIST_KEY, "to-look-at"];

/** The bell: the sailings with a red mark. Nobody marks them as read, so it is read again as the sailings are (every two minutes). */
export function useSailingsToLookAt() {
  useBellBeat(TO_LOOK_AT_KEY, PAGE_REFRESH_MS);
  const query = useQuery({ queryKey: TO_LOOK_AT_KEY, queryFn: () => bellRead("sailingsToLookAt", () => api.shipments.coLoadingToLookAt()) });
  return query.data ?? { count: 0, sailings: [] };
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

/** Who fills the service's box, and who is missing (Owl Council 2, S12), and the recording of a call to one not seen (Council Outlay 19, S9). No money: for everyone. */
export function useServiceFillers(serviceId: string) {
  const qc = useQueryClient();
  const key = [...LIST_KEY, "service-fillers", serviceId];
  const called = useMutation({
    mutationFn: (v: { customerId: string; note?: string }) => api.shipments.coLoadingServiceFillerCalled(serviceId, v),
    onSuccess: (fillers) => {
      qc.setQueryData(key, fillers);
      void qc.invalidateQueries({ queryKey: ["customer-notes"] });
    },
    onError: () => qc.invalidateQueries({ queryKey: key }),
  });
  const query = useQuery({ queryKey: key, queryFn: () => api.shipments.coLoadingServiceFillers(serviceId), enabled: isUuid(serviceId), staleTime: 0, refetchOnWindowFocus: true });
  return { fillers: query.data ?? null, isLoading: query.isLoading, refreshFailed: refreshFailed(query), error: query.error, refetch: query.refetch, called };
}

/** The service month by month (Owl Council 2, M4): managers only, as its money. */
export function useServiceMonths(serviceId: string, enabled: boolean) {
  const query = useQuery({ queryKey: [...LIST_KEY, "service-months", serviceId], queryFn: () => api.shipments.coLoadingServiceMonths(serviceId), enabled: enabled && isUuid(serviceId), staleTime: 0, refetchOnWindowFocus: true });
  return { months: query.data ?? null, isLoading: query.isLoading, refreshFailed: refreshFailed(query), error: query.error, refetch: query.refetch };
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
