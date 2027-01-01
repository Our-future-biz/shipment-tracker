"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage, ErrCode, isAPIError } from "@/lib/api";
import { bellRead } from "@/lib/bellRead";
import { useBellBeat } from "@/hooks/useBellBeat";
import { useToast } from "@/lib/toast";
import type { interfaces, services } from "@/lib/api/client";
import { invalidateSailingNotices } from "./useCoLoadingServices";
import { shipmentAttachmentsKey } from "./useShipmentAttachments";
import { invalidateShipmentDerivedViews } from "./useShipments";
import { TRACKING_ATTENTION_KEY } from "./useTrackingAttention";

export type ShipmentTracking = interfaces.ShipmentTracking;
export type TrackingMilestone = interfaces.TrackingMilestone;
export type TrackingChange = interfaces.TrackingChange;
export type TrackingAttention = interfaces.TrackingAttention;
export type TrackingTick = interfaces.TrackingTick;
export type TrackingTaxDate = interfaces.TrackingTaxDate;
export type TrackingRecorded = interfaces.TrackingRecorded;
export type TrackingEventItem = interfaces.TrackingEventItem;
export type TrackingRecordableKind = interfaces.TrackingRecordableKind;
export type TrackingCustomerNotice = interfaces.TrackingCustomerNotice;
export type TrackingBellNotice = interfaces.TrackingBellNotice;
export type TrackingReadFact = interfaces.TrackingReadFact;
export type TrackingReadingPreview = interfaces.TrackingReadingPreview;
export type MasterJobTrackingHouse = interfaces.MasterJobTrackingHouse;
export type TrackingContainerClock = interfaces.TrackingContainerClock;

export interface CustomerNoticeInput {
  kind: string;
  channel: string;
  /** Who was told: the customer (left out), or the consignee when the customer is an overseas agent. */
  party?: "customer" | "consignee";
  toldTo?: string;
  subject?: string;
  note?: string;
  taskKey?: string;
  /** The dates the message gave; left out: the job's dates as they stand. */
  dates?: { etaPod: string | null; etaWarehouse: string | null; plannedDelivery: string | null };
  /** Which of those dates were in the message, for the Communication log; left out: all of them. */
  datesInMessage?: ("etaPod" | "etaWarehouse" | "plannedDelivery")[];
  /** The notice shown as telling the customer the same already, "" for none (alreadyToldOf). */
  seenTold?: string;
}

/**
 * The notice a recording was refused for, as the customer was told the same already: recorded again with its id as
 * `seenTold`, it is written. Null when it was refused for something else.
 */
export function alreadyToldOf(err: unknown): string | null {
  const told = isAPIError(err) && err.code === ErrCode.Aborted ? (err.details as { alreadyTold?: { id?: unknown } } | undefined)?.alreadyTold : undefined;
  return typeof told?.id === "string" ? told.id : null;
}

export const BELL_KEY = ["tracking-bell"] as const;

/** The bell: moved dates, dates to confirm, and what the customer was told that no longer holds. */
export function useTrackingBell() {
  useBellBeat(BELL_KEY, 30_000);
  const query = useQuery({
    queryKey: BELL_KEY,
    queryFn: async () => (await bellRead("trackingNotices", () => api.shipments.trackingBellNotices())).notices,
  });
  return { notices: query.data ?? [], hasLoaded: query.data !== undefined };
}

/** What the bell's row says is no longer new: about one shipment, or several of a master job. */
export function useTrackingMarkRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (shipmentIds: string[]) => api.shipments.trackingMarkManyRead({ shipmentIds }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: BELL_KEY }),
  });
}

export interface RecordEventInput {
  kind: string;
  occurredOn: string;
  occurredTime?: string;
  place?: string;
  containerNumber?: string;
  note?: string;
  taskKey?: string;
  /** The day the date it sets has now, as the person was shown it ("" for none): another one by now refuses it. */
  replaces?: string;
}

/** One box's free time as the person was shown it: another one by now refuses the save. */
export type FreeTimeSeen = services.FreeTimeSeen;

export const shipmentTrackingKey = (shipmentId: string) => ["shipment-tracking", shipmentId] as const;

/** The notice kinds a Co-Loading sailing's Customers to tell lists (Council Outlay 14, C6). */
const SAILING_NOTICE_KINDS = new Set(["sailed", "rolled", "left_behind", "dates_changed", "booking_confirmed"]);

/**
 * What a customer notice recorded on the shipment leaves stale, beside its tracking (`settled`): the
 * customer's Communication log, and - for a notice of a sailing - its sailing's Customers to tell.
 */
export function afterCustomerNotice(queryClient: QueryClient, kind: string, settled: () => void = () => undefined) {
  settled();
  queryClient.invalidateQueries({ queryKey: ["customer-notes"] });
  if (SAILING_NOTICE_KINDS.has(kind)) void invalidateSailingNotices(queryClient);
}

/** Said when a notice is recorded but did not reach the customer's Communication log (`notLogged`: the job number); null when it did. */
export const noticeNotLoggedWords = (notLogged: string | undefined): string | null =>
  notLogged ? `${notLogged}: recorded as told, but not written to the customer's Communication log. Write it there yourself.` : null;

/** How long a screen that only peeks at the tracking (a lock note, a tick) takes it from the cache. */
export const TRACKING_PEEK_STALE_MS = 60_000;

/**
 * The shipment's dated facts. Other modules and other people write them too, so the Tracking tab
 * reads them anew on each opening; a screen that only needs a flag from them passes `staleTime`
 * (TRACKING_PEEK_STALE_MS) and is served from the same cache entry.
 */
export function useShipmentTracking(shipmentId: string, { staleTime = 0 }: { staleTime?: number } = {}) {
  return useQuery({
    queryKey: shipmentTrackingKey(shipmentId),
    queryFn: () => api.shipments.shipmentTracking(shipmentId),
    enabled: !!shipmentId,
    staleTime,
  });
}

/** A master job's houses, each with where it stands; read only while `enabled` (the Status view is shown). */
export function useMasterJobTracking(masterJobId: string, enabled = true) {
  return useQuery({
    queryKey: ["master-job-tracking", masterJobId],
    queryFn: async () => (await api.shipments.masterJobTracking(masterJobId)).houses,
    enabled: enabled && !!masterJobId,
    staleTime: 0,
  });
}

/** A notice as read (`extracted`), in the shipment's terms, and what in it a person must look at. */
export type ReadNotice = TrackingReadingPreview & { extracted: Record<string, string>; warnings: string[] };

/** What was read from a notice, in the shipment's terms. Nothing is kept yet. */
export const readTrackingNotice = async (shipmentId: string, source: { text: string } | { fileBase64: string; fileName: string }): Promise<ReadNotice> => {
  const { extracted, warnings } = "text" in source ? await api.extraction.extractText({ text: source.text, destination: "tracking" }) : await api.extraction.extractTracking(source);
  return { ...(await api.shipments.trackingReadingPreview(shipmentId, { extracted })), extracted, warnings: (warnings ?? []).map((w) => w.text) };
};

/** The same notice beside the shipment as it is now, without reading it again (each reading is a paid AI call). */
export const noticeAsNow = async (shipmentId: string, read: ReadNotice): Promise<ReadNotice> => ({
  ...read,
  ...(await api.shipments.trackingReadingPreview(shipmentId, { extracted: read.extracted })),
});

/** A fact as it is kept, with the day the person was shown it replaces: another one by now refuses the keeping. */
export const factToKeep = ({ kind, occurredOn, place, vessel, note, containerNumber, replaces }: TrackingReadFact) => ({ kind, occurredOn, place, vessel, note, containerNumber, replaces });

/**
 * What people do with the shipment's events. An event can set a date and tick a task, so those are
 * read anew too, and so is what is worked out from the dates elsewhere: the tiles, Needs Attention,
 * Tracking and billing, and the master job (a date it carries is written there, and on every house).
 */
export function useTrackingActions(shipmentId: string) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const onSettled = () => {
    queryClient.invalidateQueries({ queryKey: shipmentTrackingKey(shipmentId) });
    queryClient.invalidateQueries({ queryKey: ["shipment-tasks", shipmentId] });
    queryClient.invalidateQueries({ queryKey: ["shipments"] });
    queryClient.invalidateQueries({ queryKey: BELL_KEY });
    invalidateShipmentDerivedViews(queryClient);
    queryClient.invalidateQueries({ queryKey: TRACKING_ATTENTION_KEY });
    queryClient.invalidateQueries({ queryKey: ["master-jobs"] });
    queryClient.invalidateQueries({ queryKey: ["master-job-tracking"] });
  };
  const onError = (err: unknown) => toast.error(apiErrorMessage(err));

  return {
    /** Opening the tab: what the bell says about this shipment is no longer new. */
    markRead: useMutation({
      mutationFn: () => api.shipments.trackingMarkRead(shipmentId),
      onSettled: () => queryClient.invalidateQueries({ queryKey: BELL_KEY }),
    }),
    /** Says nothing on failure: the dialog stays open and shows why. Arrival notice, ETA change and POD sent land in the customer's Communication log. */
    tellCustomer: useMutation({
      mutationFn: (input: CustomerNoticeInput) => api.shipments.customerNoticeRecord(shipmentId, input),
      // Said here, not in the dialog: it is said also when the dialog was closed meanwhile.
      onSuccess: ({ notLogged }) => {
        const words = noticeNotLoggedWords(notLogged);
        if (words) toast.warning(words);
      },
      onSettled: (_data, _err, input) => afterCustomerNotice(queryClient, input.kind, onSettled),
    }),
    /** Says nothing on failure: the dialog that records stays open and shows why. */
    record: useMutation({ mutationFn: (input: RecordEventInput) => api.shipments.trackingEventRecord(shipmentId, input), onSettled }),
    /** `replaces`: the other day the shipment has now, once the person agreed to replace it. */
    confirm: useMutation({
      mutationFn: ({ eventId, replaces }: { eventId: string; replaces?: string }) => api.shipments.trackingEventConfirm(shipmentId, eventId, { replaces }),
      onSettled,
      onError,
    }),
    dismiss: useMutation({ mutationFn: (eventId: string) => api.shipments.trackingEventDismiss(shipmentId, eventId), onSettled, onError }),
    resolve: useMutation({ mutationFn: (eventId: string) => api.shipments.trackingEventResolve(shipmentId, eventId), onSettled, onError }),
    /** Says nothing on failure: the dialog stays open and shows why. */
    keepReading: useMutation({
      mutationFn: (input: { facts: TrackingReadFact[]; file?: { fileName: string; fileType: string; contentBase64: string }; vesselChange?: interfaces.TrackingVesselChange; lastFreeDays?: { day: string; containerIds: string[]; replaces: string }[] }) =>
        api.shipments.trackingReadingKeep(shipmentId, {
          facts: input.facts.map(factToKeep),
          file: input.file,
          vesselChange: input.vesselChange,
          lastFreeDays: input.lastFreeDays,
        }),
      // The notice's file goes into Documents as a Carrier notice.
      onSettled: () => {
        onSettled();
        queryClient.invalidateQueries({ queryKey: shipmentAttachmentsKey(shipmentId) });
      },
    }),
    /** Says nothing on failure: the dialog stays open and shows why. */
    setFreeTime: useMutation({
      mutationFn: (input: { containerIds: string[]; freeTimeDays: number | null; freeTimeFrom: string; lastFreeDay: string | null; replaces: FreeTimeSeen[] }) => api.shipments.trackingFreeTimeSet(shipmentId, input),
      onSettled,
    }),
    /** Says nothing on failure: the dialog that asks why stays open and shows it. */
    strike: useMutation({
      mutationFn: ({ eventId, reason }: { eventId: string; reason: string }) => api.shipments.trackingEventStrike(shipmentId, eventId, { reason }),
      onSuccess: ({ customsKept }) => {
        if (customsKept) toast.warning("The event is struck, but the customs status was left as it is: this event did not set it, or it was changed since. Check it on the Customs tab.");
      },
      onSettled,
    }),
    /** Says nothing on failure: the dialog that asks why stays open and shows it. */
    reopenTask: useMutation({
      mutationFn: ({ taskKey, reason }: { taskKey: string; reason: string }) => api.shipments.taskReopen(shipmentId, taskKey, { reason }),
      onSettled,
    }),
  };
}
