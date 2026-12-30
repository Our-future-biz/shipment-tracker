"use client";

import { useCallback, useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage } from "@/lib/api";
import { APIError, ErrCode, type controllers, type interfaces } from "@/lib/api/client";
import { useFilePreview } from "./useFilePreview";
import { chargesToBillKeys, gateKeys, handoversForMeKey, invalidateAfterGateEvent, invalidateGateRow, warehouseRecordKeys, sectionKeys, waiverKeys } from "./warehouseKeys";

export { gateKeys, invalidateAfterGateEvent } from "./warehouseKeys";

/** How a money line of the release gates is settled ("Storage settled", "Charges"): invoiced, or waived by a manager. */
export type LineSettlement = { how: "invoiced"; reference: string } | { how: "invoiced"; sellingId: string } | { how: "waived"; reason: string; amountCzk: number } | { how: "nothing_due" };

export type GateMovement = interfaces.GateMovementItem;
export type GateStampKind = "gateIn" | "gateOut" | "impRelease" | "expDraft" | "expReceipt";


/**
 * Why a list is not there to look in: its read failed, or is still on its way; null once it was read. With the
 * network off a first read waits, neither loading nor failed: for whoever looks something up, it failed (WHC-2566).
 */
export const listUnread = (q: { isError: boolean; isPending: boolean; fetchStatus: string }): "failed" | "loading" | null =>
  q.isError || (q.isPending && q.fetchStatus === "paused") ? "failed" : q.isPending ? "loading" : null;

// The Gate Log; `archived` lists the archived records instead (managers restore them there).
/**
 * The Gate Log's records. By default the live ones (Owl Council 2, T4): cargo that has not left,
 * and records changed in the last 30 days - what the phone, the docks and the day's lists work
 * with. `all`: every record ever made (history; the positions list and an old position's page).
 * `fresh`: read again each time the screen opens, for one people pick from: what was received a moment ago is on it.
 */
export const useGateLog = ({ archived = false, all = false, enabled = true, fresh = false }: { archived?: boolean; all?: boolean; enabled?: boolean; fresh?: boolean } = {}) => {
  const query = useQuery({
    queryKey: archived ? gateKeys.archived() : all ? gateKeys.everything() : gateKeys.list(),
    queryFn: () => api.warehouse.gateMovementList(archived ? { archived: true } : all ? { all: true } : {}),
    enabled,
    ...(fresh ? { refetchOnMount: "always" as const } : {}),
  });
  // isError: a failed read must not read as "no movements".
  return {
    movements: query.data?.movements ?? [],
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    isError: query.isError,
    unread: listUnread(query),
    /** Why the movements could not be read, while none are known. */
    loadError: query.isLoadingError ? apiErrorMessage(query.error) : null,
    reload: () => void query.refetch(),
  };
};

/** Reads the Gate Log lists on screen again (a scan while they could not be read). */
export const useRereadGateLists = () => {
  const queryClient = useQueryClient();
  return useCallback(() => queryClient.refetchQueries({ queryKey: gateKeys.all, type: "active" }), [queryClient]);
};

/**
 * The gate record of one position, live or archived, also when the live Gate Log leaves it out (its
 * cargo left more than 30 days ago, or it is archived). `movement` is null when it has none.
 */
export const useGateMovementByTask = (taskId: string | undefined, enabled = true) => {
  const query = useQuery({
    queryKey: gateKeys.byTask(taskId),
    queryFn: () => api.warehouse.gateMovementByTask(taskId!),
    enabled: !!taskId && enabled,
  });
  return { movement: query.data?.movement ?? null, isLoading: query.isLoading, isError: query.isError };
};

/**
 * Writes a movement the server returned into the cache — its detail and its row in the Gate Log
 * list — without reading the list again (floor mode works from the cached list, also offline).
 */
export const useGateRowCache = () => {
  const queryClient = useQueryClient();
  return useCallback(
    (movement: GateMovement) => {
      queryClient.setQueryData(gateKeys.one(movement.id), { movement });
      for (const key of [gateKeys.list(), gateKeys.everything()]) {
        queryClient.setQueryData<{ movements: GateMovement[] }>(key, (old) =>
          old ? { ...old, movements: old.movements.map((m) => (m.id === movement.id ? movement : m)) } : old,
        );
      }
    },
    [queryClient],
  );
};

/**
 * One record as opened: it first follows its shipment (customs status, a renumbered job's number), then is read
 * (mock test S21-117: else a renumbered job reached the record only on the 5-minute run - and Refresh is gone once
 * released). No `force`: the server's 30 s max-age keeps reopening cheap. A follow that fails (an archived record,
 * Shipments down) never keeps the record from opening. `onChanged`: called once the record is read, when the follow
 * changed it (review of system-22: else only the detail showed it).
 */
export async function readFollowed(id: string, onChanged?: () => void): Promise<controllers.GateMovementResponse> {
  const followed = await api.warehouse.gateMovementFollow({ id }).catch(() => undefined);
  const res = await api.warehouse.gateMovementGet(id);
  if (followChangedRecords(followed)) onChanged?.();
  return res;
}

/**
 * The follow moved a record (its customs status, a renumbered job's number): its row in the Gate Log and the
 * stock / bonded lists built from it are read again (review of system-22: they stayed as they were).
 */
export const followChangedRecords = (followed: { changed: number } | undefined): boolean => (followed?.changed ?? 0) > 0;

// Mutations write the returned row into the cache so the list and the detail stay in step.
export const useGateMovement = (id: string | undefined) => {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: gateKeys.one(id),
    // A follow that changed the record changes what the server builds from it, as a gate event does.
    queryFn: () =>
      readFollowed(id!, () => {
        void queryClient.invalidateQueries({ queryKey: gateKeys.list(), exact: true });
        void invalidateAfterGateEvent(queryClient);
      }),
    enabled: !!id,
  });

  const onRow = (res: controllers.GateMovementResponse) => {
    queryClient.setQueryData(gateKeys.one(res.movement.id), { movement: res.movement });
    void invalidateGateRow(queryClient);
  };
  // A gate event (stamp, void, archive, restore), and a change of the record's figures or customs,
  // also changes what the server builds from gate records: stock, the bonded register, KPIs,
  // sections and the shipment's warehouse part.
  const onGateEvent = (res: controllers.GateMovementResponse) => {
    onRow(res);
    void invalidateAfterGateEvent(queryClient);
  };

  // The server builds the stock line and the bonded entry again from the changed record.
  const update = useMutation({
    mutationFn: (data: controllers.GateMovementUpdateRequest) => api.warehouse.gateMovementUpdate(id!, data),
    onSuccess: onGateEvent,
  });
  // A WH release says who takes the cargo (Owl Council 2, C12): `{ kind, handover }`.
  const stamp = useMutation({
    mutationFn: (input: GateStampKind | controllers.GateStampRequest) => api.warehouse.gateMovementStamp(id!, typeof input === "string" ? { kind: input } : input),
    onSuccess: onGateEvent,
    // A WH release reads the shipment first: refused, the record may stand on other customs or B/L lines than shown.
    onError: () => void queryClient.invalidateQueries({ queryKey: gateKeys.one(id), exact: true }),
  });
  const requestRelease = useMutation({
    mutationFn: () => api.warehouse.gateMovementRequestRelease(id!),
    onSuccess: onRow,
  });
  const requestMrn = useMutation({
    mutationFn: () => api.warehouse.gateMovementRequestMrn(id!),
    onSuccess: onRow,
  });
  const refuse = useMutation({
    mutationFn: (reason: string) => api.warehouse.gateMovementRefuse(id!, { reason }),
    onSuccess: onRow,
  });
  // The record changed meanwhile (the server's "aborted": another override, a request taken back): it is read again,
  // so what is offered next is what the server holds.
  const onChangedMeanwhile = (e: unknown) => {
    if (e instanceof APIError && e.code === ErrCode.Aborted) void queryClient.invalidateQueries({ queryKey: gateKeys.one(id) });
  };
  const override = useMutation({
    mutationFn: (reason: string) => api.warehouse.gateMovementOverride(id!, { reason }),
    onSuccess: onRow,
    onError: onChangedMeanwhile,
  });
  // An override waiting for its second person, taken back by who asked or a manager (C12).
  const withdrawOverride = useMutation({
    mutationFn: () => api.warehouse.gateMovementOverrideWithdraw(id!),
    onSuccess: onRow,
    onError: onChangedMeanwhile,
  });
  const setReleaseGate = useMutation({
    mutationFn: ({ gate, ok, settle }: { gate: string; ok: boolean; settle?: LineSettlement }) => api.warehouse.gateMovementReleaseGate(id!, { gate, ok, ...(settle ? { settle } : {}) }),
    onSuccess: (res) => {
      onRow(res);
      // A waiver goes on the month's waiver list, and one taken back (the line set back to Pending) leaves its count.
      void queryClient.invalidateQueries({ queryKey: waiverKeys.all });
      // Storage waived, or a waiver taken back, changes what is left to bill for the job.
      void queryClient.invalidateQueries({ queryKey: chargesToBillKeys.all });
    },
  });
  const verifyPin = useMutation({
    mutationFn: (pin: string) => api.warehouse.gateMovementVerifyPin(id!, { pin }),
    // Failed attempts count towards the lock, so refresh the row either way — and the pick-up
    // section, whose tries a linked outbound movement uses.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: gateKeys.all });
      queryClient.invalidateQueries({ queryKey: sectionKeys.all });
    },
  });
  const saveSurvey = useMutation({
    // `evidenceReason`: a manager's reason to save over a pass of cargo that has left (Owl Council 2, C6).
    mutationFn: ({ survey, evidenceReason }: { survey: interfaces.GateSurveyInput; evidenceReason?: string }) =>
      api.warehouse.gateMovementSaveSurvey(id!, { survey, ...(evidenceReason ? { evidenceReason } : {}) }),
    onSuccess: onRow,
  });
  const remove = useMutation({
    mutationFn: () => api.warehouse.gateMovementDelete(id!),
    onSuccess: () => void invalidateAfterGateEvent(queryClient),
  });
  // Manager only: archive / restore with a reason, void a wrong stamp (the shipment is not changed back).
  const archive = useMutation({
    mutationFn: (reason: string) => api.warehouse.gateMovementArchive(id!, { reason }),
    onSuccess: onGateEvent,
  });
  const restore = useMutation({
    mutationFn: (reason: string) => api.warehouse.gateMovementRestore(id!, { reason }),
    onSuccess: onGateEvent,
  });
  const voidStamp = useMutation({
    mutationFn: ({ kind, reason }: { kind: GateStampKind; reason: string }) => api.warehouse.gateMovementVoidStamp(id!, { kind, reason }),
    onSuccess: onGateEvent,
  });
  // Manager: voids the receipt of loose import cargo (no container) with a reason; the typed
  // "Received in warehouse" date it replaced comes back (POST /warehouse/gate/:id/void-receipt).
  const voidReceipt = useMutation({
    mutationFn: (reason: string) => api.warehouse.gateMovementVoidReceipt(id!, { reason }),
    onSuccess: onGateEvent,
  });
  // Customs status read from the shipment now (instead of after the 30 s cache): the follow
  // writes it on the server (opening or discharging the bonded entry), then the row is read back.
  const refreshCustoms = useMutation({
    mutationFn: async () => {
      const followed = await api.warehouse.gateMovementFollow({ id: id!, force: true });
      // `read` false: the shipment did not answer, so nothing was read - the caller says so.
      return { ...(await api.warehouse.gateMovementGet(id!)), read: followed.read !== false };
    },
    onSuccess: onGateEvent,
  });
  // The shipment's figures and customs copied again: the stock line and bonded entry follow.
  const refreshFromShipment = useMutation({
    mutationFn: () => api.warehouse.gateMovementRefreshFromShipment(id!),
    onSuccess: onGateEvent,
  });
  // A hand-over sent again or dismissed leaves the bell's count of failed hand-overs.
  const onHandover = (res: controllers.GateMovementResponse) => {
    onRow(res);
    void queryClient.invalidateQueries({ queryKey: handoversForMeKey });
  };
  const retryShipmentUpdate = useMutation({
    mutationFn: () => api.warehouse.gateMovementShipmentUpdateRetry(id!),
    onSuccess: onHandover,
  });
  const dismissShipmentUpdate = useMutation({
    mutationFn: () => api.warehouse.gateMovementShipmentUpdateDismiss(id!),
    onSuccess: onHandover,
  });
  // "Shipment may need correcting" once it was corrected in Shipments by hand.
  const dismissCorrection = useMutation({
    mutationFn: () => api.warehouse.gateMovementCorrectionDismiss(id!),
    onSuccess: onGateEvent,
  });
  // Gate figures (pieces, kg, cbm) from the position's saved remeasured lines — never the shipment.
  // The stock line takes the new figures.
  const applyRemeasured = useMutation({
    mutationFn: (sectionVersion: number) => api.warehouse.gateMovementUseRemeasured(id!, { sectionVersion }),
    onSuccess: onGateEvent,
  });
  // Damage / short / over: an open exception holds the release until resolved with a note.
  const createException = useMutation({
    mutationFn: (exception: interfaces.GateExceptionInput) => api.warehouse.gateExceptionCreate(id!, { exception }),
    onSuccess: onRow,
  });
  // LCL cargo is re-weighed before its receipt / tally tick; a correction is a new weighing (the latest counts).
  const reweigh = useMutation({
    mutationFn: (input: interfaces.GateReweighInput) => api.warehouse.gateMovementReweigh(id!, { reweigh: input }),
    onSuccess: (res) => {
      onRow(res);
      // A container's house list shows the re-weighed weight.
      queryClient.invalidateQueries({ queryKey: warehouseRecordKeys.of("containers") });
    },
  });
  const resolveException = useMutation({
    mutationFn: ({ exceptionId, note }: { exceptionId: string; note: string }) => api.warehouse.gateExceptionResolve(id!, exceptionId, { note }),
    onSuccess: onRow,
  });
  // A manager keeps the driver's hand-over for a claim, or ends that (Review 5, M3).
  const keepHandover = useMutation({
    mutationFn: (v: { keep: boolean; reason: string }) => api.warehouse.gateHandoverKeep(id!, v),
    onSuccess: onRow,
  });
  // A manager sets when the truck really left on a WH release stamped later (Owl Council 2, W11): the
  // storage clock and a linked shipment's released day follow, as after a gate event.
  const setReleaseTime = useMutation({
    mutationFn: (v: { releasedAt: string; reason: string }) => api.warehouse.gateMovementReleaseTime(id!, v),
    onSuccess: onGateEvent,
  });

  return {
    movement: query.data?.movement,
    isLoading: query.isLoading,
    /** Why the movement could not be read (not found, or the server failed). */
    error: query.error,
    update,
    stamp,
    requestRelease,
    requestMrn,
    refuse,
    override,
    withdrawOverride,
    setReleaseGate,
    verifyPin,
    saveSurvey,
    remove,
    archive,
    restore,
    voidStamp,
    voidReceipt,
    refreshCustoms,
    refreshFromShipment,
    retryShipmentUpdate,
    dismissShipmentUpdate,
    dismissCorrection,
    applyRemeasured,
    createException,
    resolveException,
    reweigh,
    keepHandover,
    setReleaseTime,
  };
};

export type GateException = interfaces.GateExceptionItem;

export type GateFile = interfaces.GateFileItem;

/**
 * After a file is removed: its list, and the movement, whose History has the "File removed" line (WHC-0995). The movement
 * is read again exactly, so its other reads kept under its key (the unsent lines) are not fetched again.
 */
export function refreshAfterFileRemoved(queryClient: QueryClient, movementId: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: gateKeys.files(movementId) }),
    queryClient.invalidateQueries({ queryKey: gateKeys.one(movementId), exact: true }),
  ]);
}

// Photos and documents of a movement. Uploads send base64; content comes back the same way.
export const useGateFiles = (movementId: string) => {
  const queryClient = useQueryClient();
  const key = gateKeys.files(movementId);

  const query = useQuery({ queryKey: key, queryFn: () => api.warehouse.gateFileList(movementId) });

  const upload = useMutation({
    mutationFn: (input: { fileName: string; fileType: string; contentBase64: string; container?: string; tag?: string }) =>
      api.warehouse.gateFileUpload(movementId, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const remove = useMutation({
    // `reason`: a manager's, needed once the cargo has left (Owl Council 2, C6).
    mutationFn: ({ fileId, reason }: { fileId: string; reason?: string }) => api.warehouse.gateFileDelete(movementId, fileId, reason ? { reason } : {}),
    onSuccess: () => refreshAfterFileRemoved(queryClient, movementId),
  });

  return { files: query.data?.files ?? [], isLoading: query.isLoading, upload, remove };
};

// One stored file's bytes, cached as a Blob (a thumbnail's bytes also serve its preview); the object
// URL is made by the component that shows it and revoked when that component stops showing it (a
// URL kept in the cache would leak).
const gateFileBlobQuery = (movementId: string, fileId: string | undefined) => ({
  queryKey: gateKeys.fileBlob(movementId, fileId),
  queryFn: async () => {
    const res = await api.warehouse.gateFileContent(movementId, fileId!);
    const bytes = Uint8Array.from(atob(res.contentBase64), (c) => c.charCodeAt(0));
    return new Blob([bytes], { type: res.fileType || "application/octet-stream" });
  },
  staleTime: Infinity,
  gcTime: 5 * 60 * 1000,
});

const useGateFileBlob = (movementId: string, file: GateFile | undefined, enabled: boolean) =>
  useQuery({ ...gateFileBlobQuery(movementId, file?.id), enabled: enabled && !!file });

/** An object URL for one stored file while the calling component shows it. */
export const useGateFileUrl = (movementId: string, file: GateFile | undefined, enabled: boolean): { data: string | undefined } => {
  const { data: blob } = useGateFileBlob(movementId, file, enabled);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) return;
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => {
      URL.revokeObjectURL(next);
      setUrl(undefined);
    };
  }, [blob]);
  return { data: url };
};

/**
 * The app's preview (hooks/useFilePreview) of a movement's stored files: `open(file)` shows one, from
 * the bytes its thumbnail already loaded or fetched now; `modal` is rendered once by the caller.
 */
export const useGateFilePreview = () => {
  const queryClient = useQueryClient();
  const { open, modal } = useFilePreview();
  const show = (file: GateFile) =>
    void open({ fileName: file.fileName, fileType: file.fileType, note: file.uploadedBy ? `uploaded by ${file.uploadedBy}` : undefined, load: () => queryClient.fetchQuery(gateFileBlobQuery(file.movementId, file.id)) });
  return { open: show, modal };
};

/** The Gate Log list as query options, for code that reads it outside a component (scanners). */
export const gateListQuery = {
  queryKey: gateKeys.list(),
  queryFn: () => api.warehouse.gateMovementList({}),
};

/**
 * An unannounced truck recorded at the gate (walk-in), from the office or the warehouse phone: In
 * (brings cargo) or Out (collects), with the plate scanned or typed (owner decisions D3 / D4).
 */
export const useCreateWalkIn = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: controllers.GateMovementWalkInRequest) => api.warehouse.gateMovementWalkIn(req),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: gateKeys.all }),
  });
};

/**
 * Stamps one movement by id (bulk stamping in the grid, the floor's server-only WH release). The
 * row is written to the cache; call `refresh()` once after a batch so the lists built from gate
 * events (stock, bonded, KPIs, sections) are read again.
 */
export const useStampMovement = () => {
  const queryClient = useQueryClient();
  const writeRow = useGateRowCache();
  const stamp = useCallback(
    async (movementId: string, request: controllers.GateStampRequest) => {
      const res = await api.warehouse.gateMovementStamp(movementId, request);
      writeRow(res.movement);
      return res;
    },
    [writeRow],
  );
  const refresh = useCallback(() => invalidateAfterGateEvent(queryClient), [queryClient]);
  return { stamp, refresh };
};

/** Logs printed labels on each movement (copies per movement); `refresh()` once after a batch. */
export const useLogLabelPrints = () => {
  const queryClient = useQueryClient();
  const logPrint = useCallback((movementId: string, copies: number) => api.warehouse.gateMovementLabelPrinted(movementId, { copies }), []);
  const refresh = useCallback(() => queryClient.invalidateQueries({ queryKey: gateKeys.all }), [queryClient]);
  return { logPrint, refresh };
};

/** An exception (damage / short / over) on a movement given by id, e.g. found at a stripping tally. */
export const useCreateGateException = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ movementId, exception }: { movementId: string; exception: interfaces.GateExceptionInput }) =>
      api.warehouse.gateExceptionCreate(movementId, { exception }),
    onSuccess: () => invalidateAfterGateEvent(queryClient),
  });
};

/**
 * Manager: every linked open record reads its shipment now; answers the records Customs or the B/L line still
 * holds (Test Council S3-Q4: the catch-up after a deploy).
 */
export const useFollowAllShipments = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.warehouse.gateMovementFollowAll(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: gateKeys.all });
      void invalidateAfterGateEvent(queryClient);
    },
  });
};

/** What the catch-up found, in words for its notice. */
export function followAllText(r: controllers.GateFollowAllResponse): string {
  const parts = [`${r.read} linked ${r.read === 1 ? "record" : "records"} read from Shipments, ${r.changed} changed`];
  if (r.notRead) parts.push(`${r.notRead} could not be read (they are read again within 5 minutes)`);
  if (r.more) parts.push("more are waiting — run it again");
  if (r.heldCount) {
    const named = r.held.slice(0, 8).map((h) => `${h.ref}${h.jobNumber ? ` (${h.jobNumber})` : ""} — ${h.lines.join("; ")}`);
    if (r.heldCount > named.length) named.push(`… and ${r.heldCount - named.length} more (the Need attention filter lists them)`);
    parts.push(`${r.heldCount} still held by Customs or the B/L line: ${named.join(" · ")}`);
  } else parts.push("none is held by Customs or the B/L line");
  return `${parts.join(". ")}.`;
}

/** Manager: gate records for positions of shipments that have none, read from their shipments. */
export const useRepairMissingGate = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.warehouse.gateMovementRepairMissing(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: gateKeys.all }),
  });
};
