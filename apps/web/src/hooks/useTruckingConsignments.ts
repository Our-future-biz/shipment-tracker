"use client";

import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage, publicApi } from "@/lib/api";
import { truckingKeys } from "./truckingKeys";
import { invalidateAfterTruckingWrite } from "./truckingRefresh";

// Consignments, FTL trips, transport orders, documents and the haulier's public link (Phase 4).
// Every shape is taken from the client methods, so the screens follow the API when the client is
// regenerated.

type ListResponse = Awaited<ReturnType<typeof api.trucking.truckingConsignmentList>>;
export type ConsignmentListRequest = Parameters<typeof api.trucking.truckingConsignmentList>[0];
export type ConsignmentListItem = ListResponse["consignments"][number];
export type ConsignmentCounts = ListResponse["counts"];
export type ConsignmentDetail = Awaited<ReturnType<typeof api.trucking.truckingConsignmentGet>>["consignment"];
export type ConsignmentStatus = ConsignmentListItem["status"];
export type ConsignmentView = NonNullable<ConsignmentListRequest["view"]>;
export type ConsignmentCreate = Parameters<typeof api.trucking.truckingConsignmentCreate>[0];
export type ConsignmentUpdate = Parameters<typeof api.trucking.truckingConsignmentUpdate>[1];
export type ConsignmentPrice = ConsignmentCreate["price"];
export type StopInput = ConsignmentCreate["pickup"];
export type LoadInput = ConsignmentCreate["load"];
// The stamp a path names: the client types a path part as plain text, the stamps say which exist.
export type StampKind = keyof ConsignmentDetail["stamps"];
export type TripChargesRequest = Parameters<typeof api.trucking.truckingTripCharges>[1];
/** Our team's check of a POD: clean, or with remarks (Owl Council 3, R9 · C2). */
export type PodCheckInput = Parameters<typeof api.trucking.truckingConsignmentPodCheck>[1];
export type PodCheck = NonNullable<ConsignmentDetail["podCheck"]>;
export type PriceSnapshot = NonNullable<ConsignmentDetail["sell"]>;
export type TruckingEvent = ConsignmentDetail["events"][number];
export type TripDetail = Awaited<ReturnType<typeof api.trucking.truckingTripGet>>["trip"];
export type TripCancelCause = NonNullable<NonNullable<TripDetail["cancellation"]>["cause"]>;
export type TripListItem = Awaited<ReturnType<typeof api.trucking.truckingTripList>>["trips"][number];
export type TripStatus = TripDetail["status"];
export type TripCreateFtl = Parameters<typeof api.trucking.truckingTripCreateFtl>[0];
export type PromiseMoveRequest = Parameters<typeof api.trucking.truckingConsignmentPromiseMove>[1];
export type TripUpdate = Parameters<typeof api.trucking.truckingTripUpdate>[1];
export type TransportOrderPdfRequest = Parameters<typeof api.trucking.truckingTransportOrderPdf>[1];
export type TransportOrderSendRequest = Parameters<typeof api.trucking.truckingTransportOrderSend>[1];
export type TransportOrderLanguage = TransportOrderPdfRequest["language"];
export type TruckingDocument = Awaited<ReturnType<typeof api.trucking.truckingDocumentList>>["documents"][number];
export type DocumentUpload = Parameters<typeof api.trucking.truckingDocumentUpload>[1];
export type PodReplace = Parameters<typeof api.trucking.truckingDocumentReplacePod>[1];
export type DocumentKind = DocumentUpload["kind"];
export type TruckingFile = Awaited<ReturnType<typeof api.trucking.truckingCmrPdf>>["file"];
export type ConsignmentScope = ConsignmentDetail["scope"];
export type LastMile = ConsignmentDetail["lastMile"];
export type Leg = ConsignmentDetail["legs"][number];
export type TripKind = TripDetail["kind"];
export type TripLeg = TripDetail["legs"][number];
export type TripFill = TripDetail["fill"];
export type TripStampKind = keyof TripDetail["stamps"];
export type TripReprice = Parameters<typeof api.trucking.truckingTripReprice>[1];
export type PlanningBoardRequest = Parameters<typeof api.trucking.truckingPlanningBoard>[0];
/** The kinds the planning board shows (the API's type also names FTL, which is never planned there). */
export type LtlTripKind = Exclude<PlanningBoardRequest["kind"], "FTL">;
export type PlanningBoard = Awaited<ReturnType<typeof api.trucking.truckingPlanningBoard>>;
export type PlanningLeg = PlanningBoard["unplanned"][number];
export type PlanningTrip = PlanningBoard["trips"][number];
export type TripCreateLtl = Parameters<typeof api.trucking.truckingTripCreateLtl>[0];
export type TripAssignLegs = Parameters<typeof api.trucking.truckingTripAssignLegs>[1];
export type LegPartnerRequest = Parameters<typeof api.trucking.truckingLegPartner>[1];
export type ManifestLanguage = Parameters<typeof api.trucking.truckingManifestPdf>[1]["language"];
export type LabelsRequest = Parameters<typeof api.trucking.truckingLabelsPdf>[0];
export type PublicTransportOrder = Awaited<ReturnType<typeof publicApi.trucking.publicTransportOrderGet>>["order"];
export type PublicRespond = Parameters<typeof publicApi.trucking.publicTransportOrderRespond>[1];
export type PublicPod = Parameters<typeof publicApi.trucking.publicTransportOrderPod>[1];

const NO_CONSIGNMENTS: ConsignmentListItem[] = [];
const NO_TRIPS: TripListItem[] = [];
const NO_DOCUMENTS: TruckingDocument[] = [];

/**
 * The consignments of a view, status, search or job, with the counts of the tiles and chips.
 * `keepPrevious` (the list tab only) keeps the rows on screen while a chip switches; elsewhere a new
 * job must never show the previous job's consignments.
 */
export function useConsignments(filters: ConsignmentListRequest = {}, { enabled = true, keepPrevious = false } = {}) {
  const key = { view: filters.view, status: filters.status, search: filters.search, shipmentId: filters.shipmentId, customerId: filters.customerId, scope: filters.scope, page: filters.page === undefined ? undefined : String(filters.page), pageSize: filters.pageSize === undefined ? undefined : String(filters.pageSize) };
  const query = useQuery({
    queryKey: truckingKeys.consignmentList(key),
    queryFn: () => api.trucking.truckingConsignmentList(filters),
    enabled,
    placeholderData: keepPrevious ? keepPreviousData : undefined,
  });
  return {
    consignments: query.data?.consignments ?? NO_CONSIGNMENTS,
    counts: query.data?.counts ?? null,
    /** The page listed and how many match over every page (Owl Council 3, T4: paged on the server, never capped). */
    paging: query.data ? { page: query.data.page, pageSize: query.data.pageSize, total: query.data.total } : null,
    /** Whether the public holidays at the stops abroad were read; null before the answer is in */
    stopDaysKnown: query.data ? query.data.stopDaysKnown : null,
    /** How many working days ahead the ADR and Express views look, as the server judges them; null before the answer is in */
    soonDays: query.data ? query.data.soonDays : null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
  };
}

/** A change to a consignment or trip moves the lists, the board, the job, its costs, billing and warehouse rows. */
export function useRefreshLists() {
  const queryClient = useQueryClient();
  return () => invalidateAfterTruckingWrite(queryClient);
}

export function useCreateConsignment() {
  const queryClient = useQueryClient();
  const refreshLists = useRefreshLists();
  const create = useMutation({
    mutationFn: (req: ConsignmentCreate) => api.trucking.truckingConsignmentCreate(req),
    onSuccess: (res) => {
      queryClient.setQueryData(truckingKeys.consignment(res.consignment.id), res);
      return refreshLists();
    },
  });
  return { create: create.mutateAsync, isCreating: create.isPending };
}

/** One consignment and what is done with it; every answer is the consignment as stored now. */
export function useConsignment(id: string) {
  const queryClient = useQueryClient();
  const refreshLists = useRefreshLists();
  const query = useQuery({
    queryKey: truckingKeys.consignment(id),
    queryFn: () => api.trucking.truckingConsignmentGet(id),
    enabled: !!id,
    retry: false,
  });

  const onChanged = (res: { consignment: ConsignmentDetail }) => {
    queryClient.setQueryData(truckingKeys.consignment(id), { consignment: res.consignment });
    return refreshLists();
  };

  const update = useMutation({ mutationFn: (req: ConsignmentUpdate) => api.trucking.truckingConsignmentUpdate(id, req), onSuccess: onChanged });
  const cancel = useMutation({ mutationFn: (reason: string) => api.trucking.truckingConsignmentCancel(id, { reason }), onSuccess: onChanged });
  // Any user: the goods go back to the sender after loading (Owl Council 3, R7 · H6).
  const returnToSender = useMutation({ mutationFn: (reason: string) => api.trucking.truckingConsignmentReturn(id, { reason }), onSuccess: onChanged });
  // A return recorded by mistake is taken back (a manager; Test Council S11-07).
  const undoReturn = useMutation({ mutationFn: (reason: string) => api.trucking.truckingConsignmentReturnUndo(id, { reason }), onSuccess: onChanged });
  // Any user: when the truck arrived at a stop and left it (Owl Council 3, R8).
  const stopTimes = useMutation({
    mutationFn: (req: { stop: "PICKUP" | "DELIVERY"; arrival: string | null; departure: string | null; version: number }) => api.trucking.truckingConsignmentStopTimes(id, req),
    onSuccess: onChanged,
  });
  const approveMargin = useMutation({ mutationFn: (reason: string) => api.trucking.truckingConsignmentApproveMargin(id, { reason }), onSuccess: onChanged });
  const refuseMargin = useMutation({ mutationFn: (reason: string) => api.trucking.truckingConsignmentRefuseMargin(id, { reason }), onSuccess: onChanged });
  // The customer was told the promised day moved (Owl Council 3, D11).
  const promiseTold = useMutation({ mutationFn: () => api.trucking.truckingConsignmentPromiseTold(id), onSuccess: onChanged });
  // The customer was told of a late or failed delivery, damage or a shortage (Owl Council 4, K17).
  const customerTold = useMutation({ mutationFn: (keys: string[]) => api.trucking.truckingConsignmentCustomerTold(id, { keys }), onSuccess: onChanged });
  // The promised day of LTL goods moved after their gate-in (Owl Council 4, K4).
  const movePromise = useMutation({ mutationFn: (req: PromiseMoveRequest) => api.trucking.truckingConsignmentPromiseMove(id, req), onSuccess: onChanged });
  // A manager clears a notice (price change after the invoice, credit from the haulier, …) saying how it was dealt with.
  const clearNotice = useMutation({ mutationFn: ({ key, reason }: { key: string; reason: string }) => api.trucking.truckingConsignmentClearNotice(id, { key, reason }), onSuccess: onChanged });
  // POD received comes with how the POD came back (Owl Council 3, R9 · C2).
  const stamp = useMutation({
    mutationFn: ({ kind, at, podCheck, overrideReason }: { kind: StampKind; at: string | null; podCheck?: PodCheckInput; overrideReason?: string }) =>
      api.trucking.truckingConsignmentStamp(id, kind, { at, ...(podCheck ? { podCheck } : {}), ...(overrideReason ? { overrideReason } : {}) }),
    onSuccess: onChanged,
  });
  // Our team's check of a POD the haulier uploaded: clean, or with remarks (they open an exception).
  const checkPod = useMutation({ mutationFn: (req: PodCheckInput) => api.trucking.truckingConsignmentPodCheck(id, req), onSuccess: onChanged });
  const voidStamp = useMutation({
    mutationFn: ({ kind, reason }: { kind: StampKind; reason: string }) => api.trucking.truckingConsignmentVoidStamp(id, kind, { reason }),
    onSuccess: onChanged,
  });
  // A partner delivery leg (LTL, last mile Partner network): partner haulier, depot and price.
  const legPartner = useMutation({
    mutationFn: ({ legId, req }: { legId: string; req: LegPartnerRequest }) => api.trucking.truckingLegPartner(legId, req),
    onSuccess: onChanged,
  });
  const planTrip = useMutation({
    mutationFn: (req: Omit<TripCreateFtl, "consignmentId">) => api.trucking.truckingTripCreateFtl({ ...req, consignmentId: id }),
    onSuccess: (res) => {
      queryClient.setQueryData(truckingKeys.trip(res.trip.id), { trip: res.trip });
      return onChanged(res);
    },
  });

  return {
    consignment: query.data?.consignment ?? null,
    isLoading: query.isLoading,
    error: query.error,
    reload: query.refetch,
    update: update.mutateAsync,
    isUpdating: update.isPending,
    cancel: cancel.mutateAsync,
    returnToSender: returnToSender.mutateAsync,
    undoReturn: undoReturn.mutateAsync,
    stopTimes: stopTimes.mutateAsync,
    approveMargin: approveMargin.mutateAsync,
    refuseMargin: refuseMargin.mutateAsync,
    promiseTold: promiseTold.mutateAsync,
    customerTold: customerTold.mutateAsync,
    tellingCustomer: customerTold.isPending,
    movePromise: movePromise.mutateAsync,
    clearNotice: clearNotice.mutateAsync,
    stamp: stamp.mutateAsync,
    isStamping: stamp.isPending,
    checkPod: checkPod.mutateAsync,
    isCheckingPod: checkPod.isPending,
    voidStamp: voidStamp.mutateAsync,
    planTrip: planTrip.mutateAsync,
    isPlanning: planTrip.isPending,
    setLegPartner: legPartner.mutateAsync,
  };
}

/** The CMR of a consignment, made on click. */
export const fetchConsignmentCmr = async (id: string): Promise<TruckingFile> => (await api.trucking.truckingCmrPdf(id)).file;

export function useTrips(filters: Parameters<typeof api.trucking.truckingTripList>[0] = {}, { enabled = true } = {}) {
  const query = useQuery({
    queryKey: truckingKeys.tripList({ status: filters.status, search: filters.search, haulier: filters.haulier }),
    queryFn: () => api.trucking.truckingTripList(filters),
    enabled,
    // A queue tile lists by status: the tiles keep their counts while the next queue loads.
    placeholderData: keepPreviousData,
  });
  return {
    trips: query.data?.trips ?? NO_TRIPS,
    /** The work queues over every trip (not only the newest listed); null while loading. */
    counts: query.data?.counts ?? null,
    /** The newest trips read and how many match in all, when more match than were read; else null. */
    cap: query.data?.truncated ? { listed: query.data.listed, total: query.data.total } : null,
    isLoading: query.isLoading,
    isError: query.isError,
  };
}

/**
 * The refs of just these trips (a job's cost rows name a few), by id — shares the cache with
 * `useTrip`, instead of loading the whole trips list to label them.
 */
export function useTripRefs(ids: readonly string[]): Map<string, string> {
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: truckingKeys.trip(id),
      queryFn: () => api.trucking.truckingTripGet(id),
      retry: false,
    })),
  });
  return new Map(results.flatMap((r) => (r.data ? [[r.data.trip.id, r.data.trip.ref] as const] : [])));
}

/** One trip and its transport order; `enabled: false` asks nothing (a consignment without a trip). */
export function useTrip(id: string | null) {
  const queryClient = useQueryClient();
  const refreshLists = useRefreshLists();
  const query = useQuery({
    queryKey: truckingKeys.trip(id ?? ""),
    queryFn: () => api.trucking.truckingTripGet(id as string),
    enabled: !!id,
    retry: false,
  });

  // The trip's answers carry the trip only; its consignments changed status with it, so they are read again.
  const onChanged = (res: { trip: TripDetail }) => {
    queryClient.setQueryData(truckingKeys.trip(res.trip.id), { trip: res.trip });
    return refreshLists();
  };

  const update = useMutation({ mutationFn: (req: TripUpdate) => api.trucking.truckingTripUpdate(id as string, req), onSuccess: onChanged });
  const reprice = useMutation({ mutationFn: (req: TripReprice) => api.trucking.truckingTripReprice(id as string, req), onSuccess: onChanged });
  const assignLegs = useMutation({ mutationFn: (req: TripAssignLegs) => api.trucking.truckingTripAssignLegs(id as string, req), onSuccess: onChanged });
  // A manager's reason goes with a Departed over the haulier's papers on a run it had not confirmed (Owl Council 4, F5).
  const tripStamp = useMutation({
    mutationFn: ({ kind, at, overrideReason }: { kind: TripStampKind; at: string | null; overrideReason?: string }) =>
      api.trucking.truckingTripStamp(id as string, kind, { at, ...(overrideReason ? { overrideReason } : {}) }),
    onSuccess: onChanged,
  });
  // Goods a pick-up run that has left did not load: off the run, waiting for another (Owl Council 4, K5).
  const notLoaded = useMutation({ mutationFn: (req: { legId: string; reason: string }) => api.trucking.truckingTripNotLoaded(id as string, req), onSuccess: onChanged });
  // Any user, with the reason and its cause (Owl Council 3, D7); swap = the haulier is taken off to plan another one.
  const cancel = useMutation({
    mutationFn: (req: { reason: string; cause: TripCancelCause; swap?: boolean; noShow?: boolean }) => api.trucking.truckingTripCancel(id as string, req),
    onSuccess: onChanged,
  });
  const send = useMutation({ mutationFn: (req: TransportOrderSendRequest) => api.trucking.truckingTransportOrderSend(id as string, req), onSuccess: onChanged });
  // A manager releases goods above the haulier's approved cargo cover (Owl Council 3, D25).
  const releaseCover = useMutation({ mutationFn: (reason: string) => api.trucking.truckingTripCoverRelease(id as string, { reason }), onSuccess: onChanged });
  // A manager: what a cancelled trip or a return costs the haulier and the customer (Owl Council 3, R7 · H6).
  const setCharges = useMutation({ mutationFn: (req: TripChargesRequest) => api.trucking.truckingTripCharges(id as string, req), onSuccess: onChanged });
  const confirm = useMutation({ mutationFn: (req: { note: string; overrideReason?: string }) => api.trucking.truckingTransportOrderConfirm(id as string, req), onSuccess: onChanged });
  // Printing changes nothing but the history (an event "transport order printed").
  const print = useMutation({
    mutationFn: (req: TransportOrderPdfRequest) => api.trucking.truckingTransportOrderPdf(id as string, req),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: truckingKeys.trip(id ?? "") }),
  });

  return {
    trip: query.data?.trip ?? null,
    isLoading: query.isLoading,
    error: query.error,
    reload: query.refetch,
    save: update.mutateAsync,
    isSaving: update.isPending,
    cancel: cancel.mutateAsync,
    releaseCover: releaseCover.mutateAsync,
    setCharges: setCharges.mutateAsync,
    send: send.mutateAsync,
    confirm: confirm.mutateAsync,
    print: print.mutateAsync,
    reprice: reprice.mutateAsync,
    assignLegs: assignLegs.mutateAsync,
    isAssigning: assignLegs.isPending,
    stamp: tripStamp.mutateAsync,
    isStamping: tripStamp.isPending,
    notLoaded: notLoaded.mutateAsync,
  };
}

export function useConsignmentDocuments(consignmentId: string) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: truckingKeys.consignmentDocuments(consignmentId),
    queryFn: () => api.trucking.truckingDocumentList(consignmentId),
    enabled: !!consignmentId,
  });
  const upload = useMutation({
    mutationFn: (req: DocumentUpload) => api.trucking.truckingDocumentUpload(consignmentId, req),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: truckingKeys.consignmentDocuments(consignmentId) }),
        queryClient.invalidateQueries({ queryKey: truckingKeys.consignment(consignmentId) }),
      ]),
  });
  // A manager replaces the POD with a corrected file (the consignment's POD check may be taken back, and the POD goes
  // to the job): the lists, Accounts Payable, the month-end and the bell are read again, as after every Trucking write.
  const replacePod = useMutation({
    mutationFn: ({ docId, ...req }: PodReplace & { docId: string }) => api.trucking.truckingDocumentReplacePod(docId, req),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: truckingKeys.consignmentDocuments(consignmentId) }),
        queryClient.invalidateQueries({ queryKey: truckingKeys.consignment(consignmentId) }),
        invalidateAfterTruckingWrite(queryClient),
      ]),
  });
  return {
    documents: query.data?.documents ?? NO_DOCUMENTS,
    isLoading: query.isLoading,
    /** Why the documents could not be read, while none are known. */
    loadError: query.isLoadingError ? apiErrorMessage(query.error) : null,
    reload: () => void query.refetch(),
    upload: upload.mutateAsync,
    isUploading: upload.isPending,
    replacePod: replacePod.mutateAsync,
  };
}

/** The manifest (loading list) of a trip, made on click. */
export const fetchTripManifest = async (tripId: string, language: ManifestLanguage): Promise<TruckingFile> => (await api.trucking.truckingManifestPdf(tripId, { language })).file;

/** Labels (100 × 150 mm) of consignments, made on click. */
export const fetchConsignmentLabels = async (req: LabelsRequest): Promise<TruckingFile> => (await api.trucking.truckingLabelsPdf(req)).file;

/** One document's file, fetched on click. */
export const fetchTruckingDocument = async (docId: string): Promise<TruckingFile> => (await api.trucking.truckingDocumentContent(docId)).file;

/** A copy of a transport order as it was sent (Owl Council 3, T8), fetched on click. */
export const fetchTransportOrderCopy = async (tripId: string, copyId: string): Promise<TruckingFile> => (await api.trucking.truckingTransportOrderCopy(tripId, copyId)).file;

/** The order's PDF as the haulier keeps it, from its link (public: no session is sent); the server logs the download. */
export const fetchPublicTransportOrderPdf = async (token: string) => (await publicApi.trucking.publicTransportOrderPdf(token)).file;

/** The transport order behind a haulier's link (public: no session is sent). */
export function usePublicTransportOrder(token: string) {
  const queryClient = useQueryClient();
  const key = truckingKeys.publicOrder(token);
  const query = useQuery({
    queryKey: key,
    queryFn: () => publicApi.trucking.publicTransportOrderGet(token),
    enabled: !!token,
    retry: false,
  });
  const onChanged = (res: { order: PublicTransportOrder }) => queryClient.setQueryData(key, res);
  const respond = useMutation({ mutationFn: (req: PublicRespond) => publicApi.trucking.publicTransportOrderRespond(token, req), onSuccess: onChanged });
  const pod = useMutation({ mutationFn: (req: PublicPod) => publicApi.trucking.publicTransportOrderPod(token, req), onSuccess: onChanged });
  return {
    order: query.data?.order ?? null,
    isLoading: query.isLoading,
    error: query.error,
    respond: respond.mutateAsync,
    isResponding: respond.isPending,
    uploadPod: pod.mutateAsync,
    isUploading: pod.isPending,
  };
}
