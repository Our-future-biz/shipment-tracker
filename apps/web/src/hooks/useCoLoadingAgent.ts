"use client";

// The handling agent: its portal, and what we answer it. Import these hooks from useCoLoadingServices.

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, isNotFound } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { bellRead } from "@/lib/bellRead";
import { isUuid } from "@/lib/uuid";
import { useBellBeat } from "./useBellBeat";
import { AGENT_BOOKINGS_WAITING_KEY, AGENT_WORK_KEY, LIST_KEY, refreshFailed, sailingKey } from "./coLoadingKeys";
import { type MasterJobChange, afterShipmentSailingWrite } from "./useCoLoadingSailing";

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
  const acceptOne = ({ id, ...params }: { id: string; expected: string; how?: "add" | "replace"; kind?: "origin" | "ocean" | "destination"; afterInvoicing?: boolean }) => api.shipments.coLoadingAgentChargeAccept(id, params);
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
  const copy = useMutation({
    mutationFn: ({ changes, confirmDuplicateMasterBol }: { changes: MasterJobChange[]; confirmDuplicateMasterBol?: boolean }) =>
      api.shipments.coLoadingSailingAgentBoxCopy(id, { changes: changes.map(({ field, old, next }) => ({ field, old, next })), ...(confirmDuplicateMasterBol ? { confirmDuplicateMasterBol } : {}) }),
    onSettled,
  });
  const answer = useMutation({ mutationFn: ({ correctionId, answer }: { correctionId: string; answer: string }) => api.shipments.coLoadingBoxCorrectionDone(correctionId, { answer }), onSettled });
  return { data: query.data ?? null, isError: query.isError, error: query.error, refetch: query.refetch, copy, answer };
}
