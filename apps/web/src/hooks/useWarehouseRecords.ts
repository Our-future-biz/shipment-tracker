"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { isUuid } from "@/lib/uuid";
import { afterSealToMasterJob, gateKeys, invalidateAfterGateEvent, warehouseRecordKeys } from "./warehouseKeys";

export type WarehouseContainer = interfaces.WarehouseContainerItem;
export type DockSlot = interfaces.WarehouseDockSlotItem;
export type StaffMember = interfaces.WarehouseStaffItem;
export type Equipment = interfaces.WarehouseEquipmentItem;
export type Claim = interfaces.WarehouseClaimItem;
export type SavedReport = interfaces.WarehouseSavedReportItem;

interface RecordApi<Item, Input> {
  key: string;
  list: () => Promise<Item[]>;
  create: (input: Input) => Promise<unknown>;
  update: (id: string, input: Input) => Promise<unknown>;
  remove: (id: string) => Promise<unknown>;
}

// List + create/update/delete for one warehouse record type. Changes to containers and dock
// slots also refresh the gate log, and every change the calculated reports.
function useRecords<Item, Input>({ key, list, create, update, remove }: RecordApi<Item, Input>) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: warehouseRecordKeys.of(key), queryFn: list });
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: warehouseRecordKeys.of(key) }),
      queryClient.invalidateQueries({ queryKey: warehouseRecordKeys.reportSummary() }),
      // Positions show their containers, and their dock slots (gate job, Expected today, floor mode).
      ...(key === "containers" || key === "dock-slots" ? [queryClient.invalidateQueries({ queryKey: gateKeys.all })] : []),
    ]);

  const createMut = useMutation({ mutationFn: create, onSuccess: refresh });
  const updateMut = useMutation({ mutationFn: ({ id, input }: { id: string; input: Input }) => update(id, input), onSuccess: refresh });
  const removeMut = useMutation({ mutationFn: remove, onSuccess: refresh });

  return {
    items: query.data ?? [],
    isLoading: query.isLoading,
    /** The list could not be read and none is kept: not "no records". */
    isError: query.isLoadingError,
    /** Why, in words (LoadFailed). */
    loadError: query.isLoadingError ? apiErrorMessage(query.error) : null,
    retry: () => void query.refetch(),
    create: createMut.mutateAsync,
    update: (id: string, input: Input) => updateMut.mutateAsync({ id, input }),
    remove: removeMut.mutateAsync,
    isSaving: createMut.isPending || updateMut.isPending,
  };
}

const w = api.warehouse;

export const useWarehouseContainers = () => {
  const queryClient = useQueryClient();
  return useRecords<WarehouseContainer, interfaces.WarehouseContainerInput>({
    key: "containers",
    list: async () => (await w.warehouseContainerList()).containers,
    create: (input) => w.warehouseContainerCreate(input),
    // A closed box's changed seal is written onto its Master Job's line too.
    update: (id, input) =>
      w.warehouseContainerUpdate(id, input).then((res) => {
        if (input.seal !== undefined) void afterSealToMasterJob(queryClient);
        return res;
      }),
    remove: (id) => w.warehouseContainerDelete(id),
  });
};

export const useDockSlots = () =>
  useRecords<DockSlot, interfaces.WarehouseDockSlotInput>({
    key: "dock-slots",
    list: async () => (await w.warehouseDockSlotList()).slots,
    create: (input) => w.warehouseDockSlotCreate(input),
    update: (id, input) => w.warehouseDockSlotUpdate(id, input),
    remove: (id) => w.warehouseDockSlotDelete(id),
  });

export const useStaff = () =>
  useRecords<StaffMember, interfaces.WarehouseStaffInput>({
    key: "staff",
    list: async () => (await w.warehouseStaffList()).staff,
    create: (input) => w.warehouseStaffCreate(input),
    update: (id, input) => w.warehouseStaffUpdate(id, input),
    remove: (id) => w.warehouseStaffDelete(id),
  });

export const useEquipment = () =>
  useRecords<Equipment, interfaces.WarehouseEquipmentInput>({
    key: "equipment",
    list: async () => (await w.warehouseEquipmentList()).equipment,
    create: (input) => w.warehouseEquipmentCreate(input),
    update: (id, input) => w.warehouseEquipmentUpdate(id, input),
    remove: (id) => w.warehouseEquipmentDelete(id),
  });

export const useClaims = () =>
  useRecords<Claim, interfaces.WarehouseClaimInput>({
    key: "claims",
    list: async () => (await w.warehouseClaimList()).claims,
    create: (input) => w.warehouseClaimCreate(input),
    update: (id, input) => w.warehouseClaimUpdate(id, input),
    remove: (id) => w.warehouseClaimDelete(id),
  });

export const useSavedReports = () =>
  useRecords<SavedReport, interfaces.WarehouseSavedReportInput>({
    key: "saved-reports",
    list: async () => (await w.warehouseSavedReportList()).reports,
    create: (input) => w.warehouseSavedReportCreate(input),
    update: (id, input) => w.warehouseSavedReportUpdate(id, input),
    remove: (id) => w.warehouseSavedReportDelete(id),
  });

export const useReportSummary = () => {
  const query = useQuery({
    queryKey: warehouseRecordKeys.reportSummary(),
    queryFn: async () => (await w.warehouseReportSummary()).summary,
  });
  return { summary: query.data, isLoading: query.isLoading };
};

// ---------- Stock tab ----------

export type StockLine = interfaces.WarehouseStockLineItem;
export type Zone = interfaces.WarehouseZoneItem;
export type StockMovement = interfaces.WarehouseStockMovementItem;
export type BondedEntry = interfaces.WarehouseBondedEntryItem;

// Stock lines also change zone occupancy, so both lists refresh together.
export const useStockLines = () => {
  const queryClient = useQueryClient();
  const records = useRecords<StockLine, interfaces.WarehouseStockLineInput>({
    key: "stock-lines",
    list: async () => (await w.warehouseStockLineList()).lines,
    create: (input) => w.warehouseStockLineCreate(input).then(() => queryClient.invalidateQueries({ queryKey: warehouseRecordKeys.of("zones") })),
    update: (id, input) => w.warehouseStockLineUpdate(id, input).then(() => queryClient.invalidateQueries({ queryKey: warehouseRecordKeys.of("zones") })),
    remove: (id) => w.warehouseStockLineDelete(id).then(() => queryClient.invalidateQueries({ queryKey: warehouseRecordKeys.of("zones") })),
  });
  return records;
};

export const useZones = () =>
  useRecords<Zone, interfaces.WarehouseZoneInput>({
    key: "zones",
    list: async () => (await w.warehouseZoneList()).zones,
    create: (input) => w.warehouseZoneCreate(input),
    update: (id, input) => w.warehouseZoneUpdate(id, input),
    remove: (id) => w.warehouseZoneDelete(id),
  });

export const useBondedEntries = () =>
  useRecords<BondedEntry, interfaces.WarehouseBondedEntryInput>({
    key: "bonded",
    list: async () => (await w.warehouseBondedList()).entries,
    create: (input) => w.warehouseBondedCreate(input),
    update: (id, input) => w.warehouseBondedUpdate(id, input),
    remove: (id) => w.warehouseBondedDelete(id),
  });

// Movements are an audit trail: list and record only.
export const useStockMovements = () => {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: warehouseRecordKeys.of("stock-movements"), queryFn: async () => (await w.warehouseStockMovementList()).movements });
  const record = useMutation({
    mutationFn: (input: interfaces.WarehouseStockMovementInput) => w.warehouseStockMovementCreate(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: warehouseRecordKeys.of("stock-movements") }),
  });
  return {
    items: query.data ?? [],
    isLoading: query.isLoading,
    /** Why the movements could not be read, while none are known. */
    loadError: query.isLoadingError ? apiErrorMessage(query.error) : null,
    retry: () => void query.refetch(),
    record: record.mutateAsync,
    isSaving: record.isPending,
  };
};

// ---------- One container, many positions (houses) ----------

export type ContainerHouse = interfaces.WarehouseContainerHouse;
export type ContainerStampKind = interfaces.ContainerStampKind;
export type ContainerTallyInput = interfaces.ContainerTallyInput;
/** How customs let an import box be unloaded, its door seal and T1 (Owl Council 2, C7). */
export type CustomsUnloadRequest = Parameters<typeof api.warehouse.warehouseContainerCustomsUnload>[1];

const CONTAINERS_KEY = warehouseRecordKeys.of("containers");
export const containerKey = (id: string) => [...CONTAINERS_KEY, id];

/** The loading plan of a container's box (Council Outlay 19, W7), to read only: for the floor too. Read anew each time its page opens. */
export const useContainerLoadingPlan = (id: string) => {
  const query = useQuery({ queryKey: [...containerKey(id), "loading-plan"], queryFn: () => w.warehouseContainerLoadingPlan(id), enabled: isUuid(id), staleTime: 0, refetchOnWindowFocus: true });
  return { found: query.data ?? null, isLoading: query.isLoading, error: query.error, refetch: query.refetch };
};

/**
 * One container with its houses: the stuffing plan (export) or the stripping tally (import), its
 * stamps and its log. Every action answers with the container as it is now (written into the
 * cache); the containers list, the gate log, stock, bonded and the report figures are read again,
 * since the houses' lifecycles change with it.
 */
export const useWarehouseContainer = (id: string | undefined) => {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: containerKey(id ?? ""),
    queryFn: async () => (await w.warehouseContainerGet(id!)).container,
    enabled: !!id,
  });
  // The server builds its houses' stock lines and bonded entries again on each action (tally,
  // stamps, stuffed marks, their voids), so those lists are read again as after a gate event.
  const onContainer = (c: WarehouseContainer) => {
    queryClient.setQueryData(containerKey(c.id), c);
    void invalidateAfterGateEvent(queryClient);
  };
  const withContainer = <R extends { container: WarehouseContainer }>(res: R) => {
    onContainer(res.container);
    return res;
  };

  const addPositions = useMutation({
    mutationFn: (movementIds: string[]) => w.warehouseContainerAddPositions(id!, { movementIds }).then(withContainer),
  });
  const removePosition = useMutation({
    mutationFn: (movementId: string) => w.warehouseContainerRemovePosition(id!, movementId).then(withContainer),
  });
  const reorder = useMutation({
    mutationFn: (movementIds: string[]) => w.warehouseContainerReorder(id!, { movementIds }).then(withContainer),
  });
  const stamp = useMutation({
    mutationFn: (input: { kind: ContainerStampKind; seal?: string; plate?: string; overrideReason?: string; issuesSeen?: string[] }) => w.warehouseContainerStamp(id!, input).then(withContainer),
    // The close sends the box's seal to its Master Job.
    onSuccess: (_res, input) => {
      if (input.kind === "close") void afterSealToMasterJob(queryClient);
    },
    // Refused: the gate-out read the houses' shipments first, so what holds the box may have changed.
    onError: () => void queryClient.invalidateQueries({ queryKey: containerKey(id ?? "") }),
  });
  const setStuffed = useMutation({
    mutationFn: ({ movementId, stuffed }: { movementId: string; stuffed: boolean }) => w.warehouseContainerSetStuffed(id!, movementId, { stuffed }).then(withContainer),
  });
  const tally = useMutation({
    mutationFn: ({ movementId, tally }: { movementId: string; tally: ContainerTallyInput }) => w.warehouseContainerTally(id!, movementId, { tally }).then(withContainer),
  });
  const voidTally = useMutation({
    mutationFn: ({ movementId, reason }: { movementId: string; reason: string }) => w.warehouseContainerVoidTally(id!, movementId, { reason }).then(withContainer),
  });
  const voidStamp = useMutation({
    mutationFn: ({ kind, reason }: { kind: ContainerStampKind; reason: string }) => w.warehouseContainerVoidStamp(id!, { kind, reason }).then(withContainer),
    // Voiding the close takes the box's seal off its Master Job.
    onSuccess: (_res, input) => {
      if (input.kind === "close") void afterSealToMasterJob(queryClient);
    },
  });
  const update = useMutation({
    mutationFn: (input: interfaces.WarehouseContainerInput) => w.warehouseContainerUpdate(id!, input).then(withContainer),
    onSuccess: (_res, input) => {
      if (input.seal !== undefined) void afterSealToMasterJob(queryClient);
    },
  });
  // The seam (Owl Council 2, step 10): the customs step before stripping, the VGM from the houses, the seal back to the Master Job.
  const customsUnload = useMutation({
    mutationFn: (input: CustomsUnloadRequest) => w.warehouseContainerCustomsUnload(id!, input).then(withContainer),
    // Refused: the seal on the papers may be another on the master job by now, or a colleague recorded the step.
    onError: () => void queryClient.invalidateQueries({ queryKey: containerKey(id ?? "") }),
  });
  const voidCustomsUnload = useMutation({
    mutationFn: (reason: string) => w.warehouseContainerCustomsUnloadVoid(id!, { reason }).then(withContainer),
  });
  const sendVgm = useMutation({
    mutationFn: (input: { tareKg?: number | null; dunnageKg?: number | null; expectedSentAt?: string }) => w.warehouseContainerVgmSent(id!, input).then(withContainer),
    // Refused: a colleague may have sent one meanwhile, or the box changed.
    onError: () => void queryClient.invalidateQueries({ queryKey: containerKey(id ?? "") }),
  });
  const sealBack = useMutation({
    mutationFn: () => w.warehouseContainerSealBack(id!).then(withContainer),
    onSuccess: () => void afterSealToMasterJob(queryClient),
  });

  return {
    container: query.data,
    isLoading: query.isLoading,
    error: query.error,
    /** Reads the container again, e.g. after a refusal: a colleague may have changed it. */
    reload: query.refetch,
    /** Writes a container the server returned (floor mode's queue) into the cache. */
    onContainer,
    addPositions,
    removePosition,
    reorder,
    stamp,
    setStuffed,
    tally,
    voidTally,
    voidStamp,
    update,
    customsUnload,
    voidCustomsUnload,
    sendVgm,
    sealBack,
  };
};

// ---------- Stock count (Owl Council 2, W13) ----------

export type StockCount = interfaces.StockCountItem;

/** The company's counts, the newest first. */
export const useStockCounts = (enabled = true) => {
  const query = useQuery({ queryKey: warehouseRecordKeys.of("stock-counts"), queryFn: async () => (await w.stockCountList()).data, enabled });
  return { counts: query.data ?? [], isLoading: query.isLoading, isError: query.isError };
};

/**
 * One count: started (or the zone's count under way opened), scanned and finished. Each answer is the
 * count as it stands; finishing writes places onto stock lines, so the stock lists are read again.
 */
export const useStockCount = (id: string | null) => {
  const queryClient = useQueryClient();
  const key = warehouseRecordKeys.of(`stock-count:${id ?? ""}`);
  const query = useQuery({ queryKey: key, queryFn: () => w.stockCountGet(id!), enabled: !!id });
  const keep = (count: StockCount) => {
    queryClient.setQueryData(warehouseRecordKeys.of(`stock-count:${count.id}`), count);
    void queryClient.invalidateQueries({ queryKey: warehouseRecordKeys.of("stock-counts") });
  };
  // A refused scan or finish may mean the count was finished on another phone meanwhile: it is read
  // again, so the screen shows it finished instead of offering scans the server refuses.
  const readAgain = () => {
    void queryClient.invalidateQueries({ queryKey: key });
    void queryClient.invalidateQueries({ queryKey: warehouseRecordKeys.of("stock-counts") });
  };
  const start = useMutation({ mutationFn: (zone: string) => w.stockCountStart({ zone }), onSuccess: keep });
  const scan = useMutation({
    mutationFn: (input: { code: string; movementId?: string | null; location: string }) => w.stockCountScan(id!, input),
    onSuccess: keep,
    onError: readAgain,
  });
  const finish = useMutation({
    mutationFn: () => w.stockCountFinish(id!),
    onError: readAgain,
    onSuccess: (count) => {
      keep(count);
      void queryClient.invalidateQueries({ queryKey: warehouseRecordKeys.of("stock-lines") });
      void queryClient.invalidateQueries({ queryKey: warehouseRecordKeys.of("stock-movements") });
      void queryClient.invalidateQueries({ queryKey: warehouseRecordKeys.of("zones") });
    },
  });
  return { count: query.data ?? null, isLoading: query.isLoading, isError: query.isError, start, scan, finish };
};
