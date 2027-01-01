"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { ErrCode, api, apiErrorMessage, isAPIError, isNotFound } from "@/lib/api";
import type { controllers, interfaces } from "@/lib/api/client";
import { normalizeContainerNumber } from "@/lib/container";
import { sendHeld } from "@/lib/heldSaves";
import { answerLost, writeOrLookAgain } from "@/lib/masterJobLink";
import { staleSince } from "@/lib/staleSince";
import { isUuid } from "@/lib/uuid";
import { CO_LOADING_KEY } from "./useCoLoadingServices";
import { invalidateAfterMasterJobLink, queuedWrite } from "./useShipments";

export type MasterJobItem = interfaces.MasterJobItem;
export type MasterJobDetail = interfaces.MasterJobDetail;
export type MasterJobContainerLine = interfaces.MasterJobContainerLine;
export type MasterJobShipmentItem = interfaces.MasterJobShipmentItem;
export type MasterJobContainerDifference = interfaces.MasterJobContainerDifference;
export type MasterJobUpdate = controllers.MasterJobUpdateRequest;

/**
 * `expected`: the master job each was on as the window showed it, so none is taken off one a colleague put it on
 * meanwhile. `cancelledConfirmed`, `confirmShortShipped`: the person said to link the cancelled, the Short-shipped ones too.
 */
export type LinkShipments = controllers.MasterJobShipmentsLinkRequest;

// With the answer lost the shipments may be on the master job all the same: it is read to tell.
const linkTo = (masterJobId: string, link: LinkShipments) =>
  writeOrLookAgain(
    () => api.shipments.masterJobShipmentsLink(masterJobId, link),
    () => api.shipments.masterJobGet(masterJobId),
    (now) => link.shipmentIds.every((id) => now.shipments.some((s) => s.id === id)),
  );

/** Whether the containers there are the ones a save sent, in whatever order. */
export function containersStand(sent: readonly MasterJobContainerLine[], now: readonly MasterJobContainerLine[]): boolean {
  const said = (c: MasterJobContainerLine) => [normalizeContainerNumber(c.containerNumber), c.sealNumber.trim(), c.type.trim(), ...[...new Set(c.shipmentIds)].sort()].join("|");
  return sent.map(said).sort().join("\n") === now.map(said).sort().join("\n");
}

const LIST_KEY = ["master-jobs"] as const;
const detailKey = (id: string) => ["master-jobs", "one", id] as const;

/**
 * What a write on a master job leaves stale - its fields, its containers, the shipments on it: the master jobs, the
 * shipments, where the houses stand, and the sailings. A sailing's Master Job card shows all three, and left as it
 * was, its "Copy to master job" was refused as changed meanwhile.
 */
export const afterMasterJobWrite = (qc: QueryClient) => void invalidateAfterMasterJobLink(qc);

/** Mutation key of the field saves of master jobs: closing the page is asked about while one runs (askWhileSaving). */
export const MASTER_JOB_WRITE_KEY = ["master-job-write"] as const;
/** The saves of a master job's buying costs, which go out one after another (its Costs Breakdown). */
export const MASTER_JOB_COSTS_WRITE_KEY = ["master-job-costs-write"] as const;

/** Coming back to the window reads the list again when it is older than this. */
const LIST_FOCUS_MS = 30_000;

/**
 * Every master job of the company, newest first. `shown`: whether the list is on the screen - it is long, so it
 * is read only then, and read anew each time it is shown again and on coming back to the window: colleagues change it.
 */
export function useMasterJobs({ shown }: { shown?: boolean } = {}) {
  const query = useQuery({
    queryKey: LIST_KEY,
    queryFn: () => api.shipments.masterJobList(),
    ...(shown === undefined
      ? {}
      : {
          enabled: shown,
          staleTime: 0,
          refetchOnWindowFocus: (q: { state: { dataUpdatedAt: number } }) => (Date.now() - q.state.dataUpdatedAt > LIST_FOCUS_MS ? "always" : false),
        }),
  });
  return {
    masterJobs: query.data?.data ?? [],
    // Also while the read waits for the network: nobody knows yet whether there are any.
    isLoading: query.isPending && shown !== false,
    isError: query.isError,
    error: query.isError ? apiErrorMessage(query.error) : null,
    /** When the master jobs here were read, if they could not be read again since. */
    staleSince: staleSince(query),
    isFetching: query.isFetching,
    reload: () => void query.refetch(),
  };
}

/**
 * The shipments linked to a master job, read only while `enabled`. Kept under ["shipments"], so
 * every write that refreshes the shipments (linking, unlinking, deleting, a master-job write)
 * refreshes this too.
 */
export function useMasterJobShipments(id: string, enabled: boolean) {
  const query = useQuery({
    queryKey: ["shipments", "master-job", id],
    queryFn: () => api.shipments.masterJobGet(id),
    enabled,
  });
  return { shipments: query.data?.shipments ?? [], isLoading: query.isLoading, isError: query.isError };
}

// Master-job writes also change the linked shipments (synced fields, containers,
// the "Master job" column), so both caches are refreshed after every write.
export function useMasterJob(id: string | null, { rereadOnFocus = false }: { rereadOnFocus?: boolean } = {}) {
  const qc = useQueryClient();
  // Anything else cannot name a master job, and the server would answer it with an error of its own.
  const isId = !!id && isUuid(id);
  const query = useQuery({
    queryKey: detailKey(id ?? ""),
    queryFn: () => api.shipments.masterJobGet(id as string),
    enabled: isId,
    // For a page that only picks among its shipments: one a colleague linked meanwhile is there on coming back to it.
    ...(rereadOnFocus ? { staleTime: 0, refetchOnWindowFocus: true } : {}),
    // "Not found" is an answer, not a failure worth asking about again.
    retry: (failures, err) => !isNotFound(err) && failures < 1,
  });
  // Only the server's word that there is no such master job makes it "not found" (as useShipment):
  // a request that failed for another reason says nothing about the master job.
  const notFound = !!id && (!isId || isNotFound(query.error));
  const masterJob = notFound ? null : (query.data?.masterJob ?? null);
  const failed = !masterJob && !notFound && query.isError;

  // Where the houses stand (Linked shipments → Status) is read again too: linking, unlinking and dates change it.
  const refresh = () => afterMasterJobWrite(qc);

  // Held to the containers the page started from (expectedContainers): others by now refuse the save, and the
  // refusal brings what they are, shown at once. The master job is the one the save was made on, also when
  // another is open by the time it is answered.
  const setContainers = useMutation({
    mutationFn: (save: controllers.MasterJobContainersUpdateRequest) =>
      writeOrLookAgain<controllers.MasterJobContainersUpdateResponse>(
        () => api.shipments.masterJobContainersUpdate(id as string, save),
        () => api.shipments.masterJobGet(id as string),
        (now) => containersStand(save.containers, now.containers),
      ),
    onMutate: () => ({ savedId: id ?? "" }),
    onSuccess: (detail, _save, { savedId }) => {
      qc.setQueryData<interfaces.MasterJobDetail>(detailKey(savedId), (old) => old && { ...old, ...detail });
      refresh();
    },
    onError: (err, _save, context) => {
      if (!context || !isAPIError(err) || err.code !== ErrCode.Aborted) return;
      const now: unknown = err.details?.containers;
      if (Array.isArray(now)) {
        qc.setQueryData<interfaces.MasterJobDetail>(detailKey(context.savedId), (old) => old && { ...old, containers: now as MasterJobContainerLine[] });
      }
      refresh();
    },
  });
  const linkShipments = useMutation({
    mutationFn: (link: LinkShipments) => linkTo(id as string, link),
    // Refused too: a colleague linked, took off or deleted one, and the screen shows it as it was.
    onSettled: refresh,
  });
  const unlinkShipment = useMutation({
    mutationFn: (shipmentId: string) =>
      writeOrLookAgain(
        () => api.shipments.masterJobShipmentUnlink(id as string, shipmentId),
        () => api.shipments.masterJobGet(id as string),
        (now) => !now.shipments.some((s) => s.id === shipmentId),
      ),
    onSettled: refresh,
  });
  const setNote = useMutation({
    mutationFn: (request: { note: string; expected: string }) => api.shipments.masterJobNoteSet(id as string, request),
    onMutate: () => ({ savedId: id ?? "" }),
    onSuccess: (handoverNote, _request, { savedId }) => {
      qc.setQueryData<interfaces.MasterJobDetail>(detailKey(savedId), (old) => old && { ...old, handoverNote });
    },
    // Refused too: a colleague's note is then shown beside the typed one. The sailing's page shows its own note.
    onSettled: refresh,
  });

  return {
    masterJob,
    containers: query.data?.containers ?? [],
    shipments: query.data?.shipments ?? [],
    containerDifferences: query.data?.containerDifferences ?? [],
    /** The warehouse's containers made from it; null when the Warehouse could not be asked. */
    warehouseContainers: query.data?.warehouseContainers ?? null,
    handoverNote: query.data?.handoverNote ?? null,
    isLoading: isId && !masterJob && !notFound && query.isPending,
    notFound,
    isError: failed,
    /** Why the master job could not be read, when that is not because it does not exist. */
    error: failed ? apiErrorMessage(query.error) : null,
    // While a save is on its way it is read after that one by itself: read now, the old value could come back.
    reload: () => (qc.isMutating({ mutationKey: MASTER_JOB_WRITE_KEY }) > 0 ? undefined : query.refetch()),
    setContainers,
    linkShipments,
    unlinkShipment,
    setNote,
  };
}

/** A master job's history, newest first, a page at a time; a deleted one's too. Cost lines are among it for managers only. */
export function useMasterJobHistory(id: string) {
  const query = useInfiniteQuery({
    queryKey: ["master-jobs", "history", id],
    queryFn: ({ pageParam }) => api.shipments.masterJobHistory(id, pageParam ? { before: pageParam } : {}),
    initialPageParam: "",
    getNextPageParam: (last: interfaces.MasterJobHistoryPage) => last.nextBefore ?? undefined,
    enabled: isUuid(id),
    // Read again each time the tab opens: a change made a moment ago belongs in it.
    staleTime: 0,
    retry: (failures, err) => !isNotFound(err) && failures < 1,
  });
  return {
    pages: query.data?.pages ?? [],
    isLoading: query.isLoading,
    /** No such master job, not even a deleted one. */
    notFound: !isUuid(id) || isNotFound(query.error),
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
    hasOlder: query.hasNextPage,
    loadOlder: query.fetchNextPage,
    loadingOlder: query.isFetchingNextPage,
  };
}

/** Links shipments to any master job, all of them or none; read again after a refusal too. */
export function useLinkShipments() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ masterJobId, ...link }: LinkShipments & { masterJobId: string }) => linkTo(masterJobId, link),
    onSettled: () => invalidateAfterMasterJobLink(qc),
  });
}

// What this page's own saves made of a master job's `updatedAt`: from the one the page showed to the one it has since.
const ownSaves = new Map<string, string>();
// The last answer of those saves, by master job: the next one is sent before the page has read the master job again.
const lastOwnAnswer = new Map<string, MasterJobItem>();
const versionKey = (id: string, updatedAt: string) => `${id} ${updatedAt}`;

/** What the server works out of the fields each time it is read: another answer of these is no colleague's change. */
const WORKED_OUT: ReadonlySet<keyof MasterJobItem> = new Set(["updatedAt", "state", "marks", "nextDeadline"]);

/**
 * Notes a save's answer, when it differs from what the page showed (`shown`), or from its own save since, only in what was
 * sent: nobody else changed it meanwhile. A Load Type gives the number other letters too.
 */
export function noteOwnSave(shown: MasterJobItem | undefined, sent: MasterJobUpdate, saved: MasterJobItem): void {
  if (!shown) return;
  const last = lastOwnAnswer.get(shown.id);
  const before = last && last.updatedAt === afterOwnSaves(shown.id, shown.updatedAt) ? last : shown;
  if (before.updatedAt === saved.updatedAt) return;
  const others = (Object.keys(saved) as (keyof MasterJobItem)[]).filter((field) => !WORKED_OUT.has(field) && !(field in sent) && !(field === "mczNumber" && "loadType" in sent));
  if (!others.every((field) => JSON.stringify(saved[field]) === JSON.stringify(before[field]))) return;
  ownSaves.set(versionKey(shown.id, before.updatedAt), saved.updatedAt);
  lastOwnAnswer.set(shown.id, saved);
}

/** The master job's `updatedAt` as the page showed it, moved on by the page's own saves since; a colleague's stops it there. */
export function afterOwnSaves(id: string, updatedAt: string): string {
  const next = ownSaves.get(versionKey(id, updatedAt));
  return next ? afterOwnSaves(id, next) : updatedAt;
}

/** Saves onto any master job (e.g. one just created), one save after another; refreshes master jobs and shipments. */
export function useUpdateMasterJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: MASTER_JOB_WRITE_KEY,
    // Two saves of one field sent at once could reach the server the other way round, and the older value stayed.
    mutationFn: ({ id, data }: { id: string; data: MasterJobUpdate }) =>
      queuedWrite(id, async () => {
        const shown = qc.getQueryData<interfaces.MasterJobDetail>(detailKey(id))?.masterJob;
        const answer = await sendHeld(id, data, (request) => api.shipments.masterJobUpdate(id, request), (saved) => saved.masterJob);
        noteOwnSave(shown, data, answer.masterJob);
        return answer;
      }),
    // Refused too: what the screen shows may no longer be so. Read once the last save on its way is answered:
    // a read after an earlier one put the old value back over the one still waiting.
    onSettled: () => {
      if (qc.isMutating({ mutationKey: MASTER_JOB_WRITE_KEY }) > 1) return;
      afterMasterJobWrite(qc);
    },
  });
}

export function useCreateMasterJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: controllers.MasterJobCreateRequest | void) => api.shipments.masterJobCreate(params ?? {}),
    // After a failure too: with the answer lost it may have been created, and the list then shows it. Refused for one
    // of the shipments it was to be made for, those are read again as well, as after a refused link.
    onSettled: (_made, err) => {
      if (err) void invalidateAfterMasterJobLink(qc);
      else qc.invalidateQueries({ queryKey: LIST_KEY });
    },
  });
}

/** Deletes it; with the answer lost it is looked for, and counts as deleted when it is no longer there. */
export async function deleteOrLookAgain(remove: () => Promise<unknown>, read: () => Promise<unknown>): Promise<void> {
  try {
    await remove();
  } catch (err) {
    const gone = answerLost(err) && (await read().then(() => false, isNotFound));
    if (!gone) throw err;
  }
}

/**
 * Deletes a master job with no shipments, costs or documents; any other is refused, as is one changed since
 * `unchangedSince`. After the page's own saves: a field left by the click on Delete is still on its way, and is no
 * colleague's change.
 */
export function useDeleteMasterJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, unchangedSince }: { id: string; unchangedSince?: string }) =>
      queuedWrite(id, () =>
        deleteOrLookAgain(
          () => api.shipments.masterJobDelete(id, { unchangedSince: unchangedSince && afterOwnSaves(id, unchangedSince) }),
          () => api.shipments.masterJobGet(id),
        ),
      ),
    // The page still open on the deleted one is not read again (it would say "not found" before the list opens),
    // only marked old: a link to it that is still on some screen asks the server. A sailing names its master job.
    onSuccess: (_done, { id }) => {
      // Off the list at once: it is read again only when shown, and until then still named it.
      qc.setQueryData<{ data: MasterJobItem[] }>(LIST_KEY, (old) => old && { ...old, data: old.data.filter((m) => m.id !== id) });
      qc.invalidateQueries({ queryKey: detailKey(id), refetchType: "none" });
      qc.invalidateQueries({ queryKey: CO_LOADING_KEY });
      return qc.invalidateQueries({ queryKey: LIST_KEY, exact: true });
    },
    // Refused: a colleague may have deleted it, or put something on it.
    onError: () => {
      qc.invalidateQueries({ queryKey: LIST_KEY });
    },
  });
}

/** Adds the lines of a tariff's offer as estimated costs, all or none; each has the page's own id, so none is added twice. */
export function useAddMasterJobEstimates(masterJobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (lines: interfaces.MasterJobEstimate[]) =>
      writeOrLookAgain(
        () => api.invoicing.invoicingMasterJobEstimatesAdd(masterJobId, { lines }),
        () => api.invoicing.invoicingMasterJobCosts(masterJobId),
        (now) => now.lines.some((l) => l.id === lines[0]?.lineId),
      ),
    onSettled: () => afterMasterJobWrite(qc),
  });
}

/** Copies another master job's estimated costs onto one just made. */
export function useCopyMasterJobCosts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ to, from }: { to: string; from: string }) => api.invoicing.invoicingMasterJobCostsCopy(to, { fromMasterJobId: from }),
    onSettled: () => afterMasterJobWrite(qc),
  });
}
