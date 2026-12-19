"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { truckingKeys } from "./truckingKeys";
import { invalidateAfterHaulierInvoiceWrite, invalidateAfterPohodaExport, invalidateAfterTruckingWrite } from "./truckingRefresh";
import type { TruckingFile } from "./useTruckingConsignments";

// Haulier invoices and internal billing (Phase 6). Every shape is taken from the client methods,
// so the screens follow the API when the client is regenerated.

export type HaulierInvoice = Awaited<ReturnType<typeof api.trucking.truckingHaulierInvoiceGet>>["invoice"];
export type HaulierInvoiceView = NonNullable<HaulierInvoiceListRequest["view"]>;
export type HaulierInvoiceStatus = HaulierInvoice["status"];
export type HaulierInvoiceLine = HaulierInvoice["lines"][number];
export type HaulierInvoiceCreate = Parameters<typeof api.trucking.truckingHaulierInvoiceCreate>[0];
export type HaulierInvoiceUpdate = Parameters<typeof api.trucking.truckingHaulierInvoiceUpdate>[1];
export type HaulierInvoiceLineInput = HaulierInvoiceCreate["lines"][number];
/** The haulier's credit note to an approved invoice, typed from its paper (Owl Council 3, F4 · H4 · F7). */
export type HaulierCreditNoteRequest = Parameters<typeof api.trucking.truckingHaulierCreditNoteCreate>[1];
export type HaulierInvoiceListRequest = Parameters<typeof api.trucking.truckingHaulierInvoiceList>[0];
export type InvoiceCandidate = Awaited<ReturnType<typeof api.trucking.truckingHaulierInvoiceCandidates>>["targets"][number];
export type InternalMonth = Awaited<ReturnType<typeof api.trucking.truckingInternalMonthList>>["months"][number];
export type InternalCharge = Awaited<ReturnType<typeof api.trucking.truckingInternalCharges>>["charges"][number];
export type PohodaExportRequest = Parameters<typeof api.trucking.truckingPohodaExport>[0];
export type PohodaExportItem = Awaited<ReturnType<typeof api.trucking.truckingPohodaExportList>>["exports"][number];
export type PohodaNotExportedDocument = Awaited<ReturnType<typeof api.trucking.truckingPohodaNotExported>>["documents"][number];

const NO_INVOICES: HaulierInvoice[] = [];
const NO_CANDIDATES: InvoiceCandidate[] = [];
const NO_MONTHS: InternalMonth[] = [];
const NO_CHARGES: InternalCharge[] = [];
const NO_EXPORTS: PohodaExportItem[] = [];
const NO_DOCUMENTS: PohodaNotExportedDocument[] = [];

/** An approved invoice puts the real cost on the jobs: the jobs' costs, the trucking lists, Accounts Payable and What we owe are read again. */
function useRefreshInvoices() {
  const queryClient = useQueryClient();
  return () => invalidateAfterHaulierInvoiceWrite(queryClient);
}

export function useHaulierInvoices(filters: HaulierInvoiceListRequest = {}, { enabled = true }: { enabled?: boolean } = {}) {
  const query = useQuery({
    queryKey: truckingKeys.haulierInvoiceList({ status: filters.status, view: filters.view, haulierCustomerId: filters.haulierCustomerId }),
    queryFn: () => api.trucking.truckingHaulierInvoiceList(filters),
    placeholderData: keepPreviousData,
    enabled,
  });
  return {
    invoices: query.data?.invoices ?? NO_INVOICES,
    /** Every status counted over all the invoices (not only the newest listed); null while loading. */
    counts: query.data?.counts ?? null,
    /** Every view counted the same way; null while loading. */
    views: query.data?.views ?? null,
    /** The newest invoices read and how many match in all, when more match than were read; else null. */
    cap: query.data?.truncated ? { listed: query.data.listed, total: query.data.total } : null,
    isLoading: query.isLoading,
    isError: query.isError,
  };
}

/** The trips and partner legs of a haulier that can go on an invoice; nothing is asked until a haulier is chosen. */
export function useInvoiceCandidates(haulierCustomerId: string | null) {
  const query = useQuery({
    queryKey: truckingKeys.haulierInvoiceCandidates(haulierCustomerId ?? ""),
    queryFn: () => api.trucking.truckingHaulierInvoiceCandidates({ haulierCustomerId: haulierCustomerId as string }),
    enabled: !!haulierCustomerId,
  });
  return { targets: query.data?.targets ?? NO_CANDIDATES, isLoading: query.isLoading && !!haulierCustomerId, isError: query.isError };
}

export function useCreateHaulierInvoice() {
  const queryClient = useQueryClient();
  const refresh = useRefreshInvoices();
  const create = useMutation({
    mutationFn: (req: HaulierInvoiceCreate) => api.trucking.truckingHaulierInvoiceCreate(req),
    onSuccess: (res) => {
      queryClient.setQueryData(truckingKeys.haulierInvoice(res.invoice.id), res);
      return refresh();
    },
  });
  return { create: create.mutateAsync, isCreating: create.isPending };
}

export function useHaulierInvoice(id: string) {
  const queryClient = useQueryClient();
  const refresh = useRefreshInvoices();
  const query = useQuery({
    queryKey: truckingKeys.haulierInvoice(id),
    queryFn: () => api.trucking.truckingHaulierInvoiceGet(id),
    enabled: !!id,
    retry: false,
  });
  const onChanged = (res: { invoice: HaulierInvoice }) => {
    queryClient.setQueryData(truckingKeys.haulierInvoice(id), res);
    return refresh();
  };
  // With who carries what is above the expected cost, when it is (Owl Council 3, F8).
  const approve = useMutation({
    mutationFn: (req: { reason: string; difference?: { action: "RECHARGE" | "CLAIM" | "ABSORB"; chargeCode?: string | null }; seenHoldReasons?: string[] }) =>
      api.trucking.truckingHaulierInvoiceApprove(id, req),
    onSuccess: onChanged,
  });
  // An approved document the export left out, entered in Pohoda by hand - or that mark taken back (Review 3 R3A-3).
  const pohodaByHand = useMutation({
    mutationFn: (p: { entered: boolean; reason: string }) => api.trucking.truckingHaulierInvoicePohodaByHand(id, p),
    onSuccess: onChanged,
  });
  const reject = useMutation({ mutationFn: (reason: string) => api.trucking.truckingHaulierInvoiceReject(id, { reason }), onSuccess: onChanged });
  // Council Outlay 7, step 6b: an approved invoice noted as paid, and that taken back with a reason.
  // The reason only while the invoice says why it may not be paid (Owl Council 3, D14 (a), H1).
  const markPaid = useMutation({
    mutationFn: (p: { paidOn: string; reason?: string }) => api.trucking.truckingHaulierInvoicePaid(id, p),
    onSuccess: onChanged,
  });
  const markUnpaid = useMutation({ mutationFn: (reason: string) => api.trucking.truckingHaulierInvoiceUnpaid(id, { reason }), onSuccess: onChanged });
  // Saved again as it is - its copy attached, or worked out again once a POD was checked (Owl Council 3, step 3).
  const update = useMutation({ mutationFn: (req: HaulierInvoiceUpdate) => api.trucking.truckingHaulierInvoiceUpdate(id, req), onSuccess: onChanged });
  // The haulier's credit note to this approved invoice (Owl Council 3, F4 · H4 · F7): a document of its own, so the
  // lists move and this invoice reads its credit notes again.
  const createCreditNote = useMutation({
    mutationFn: (req: HaulierCreditNoteRequest) => api.trucking.truckingHaulierCreditNoteCreate(id, req),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: truckingKeys.haulierInvoice(id) });
      return refresh();
    },
  });
  return {
    invoice: query.data?.invoice ?? null,
    isLoading: query.isLoading,
    error: query.error,
    reload: query.refetch,
    approve: approve.mutateAsync,
    reject: reject.mutateAsync,
    markPaid: markPaid.mutateAsync,
    markUnpaid: markUnpaid.mutateAsync,
    pohodaByHand: pohodaByHand.mutateAsync,
    update: update.mutateAsync,
    isUpdating: update.isPending,
    createCreditNote: createCreditNote.mutateAsync,
  };
}

/** The haulier's invoice file as uploaded, fetched on click. */
export const fetchHaulierInvoiceFile = async (id: string): Promise<TruckingFile> => (await api.trucking.truckingHaulierInvoiceFile(id)).file;

/**
 * The exports of approved haulier invoices and credit notes to Pohoda (Owl Council 3, D13): those made, the approved
 * documents in none yet, and a new export, which marks its documents exported everywhere they are shown.
 */
export function usePohodaExports() {
  const queryClient = useQueryClient();
  const exports = useQuery({ queryKey: truckingKeys.pohodaExports(), queryFn: async () => (await api.trucking.truckingPohodaExportList()).exports });
  const notExported = useQuery({ queryKey: truckingKeys.pohodaNotExported(), queryFn: () => api.trucking.truckingPohodaNotExported() });
  const run = useMutation({
    mutationFn: async (req: PohodaExportRequest) => (await api.trucking.truckingPohodaExport(req)).export,
    onSuccess: () => invalidateAfterPohodaExport(queryClient),
  });
  return {
    exports: exports.data ?? NO_EXPORTS,
    exportsError: exports.error,
    reloadExports: exports.refetch,
    notExported: notExported.data?.documents ?? NO_DOCUMENTS,
    /** More approved documents are in no export than were read */
    notExportedTruncated: notExported.data?.truncated ?? false,
    notExportedError: notExported.error,
    reloadNotExported: notExported.refetch,
    runExport: run.mutateAsync,
  };
}

/** The file of an earlier export, the same bytes as then; fetched on click. */
export const fetchPohodaExportFile = async (id: string) => (await api.trucking.truckingPohodaExportFile(id)).file;

export function useInternalMonths() {
  const query = useQuery({ queryKey: truckingKeys.internalMonths(), queryFn: () => api.trucking.truckingInternalMonthList() });
  return { months: query.data?.months ?? NO_MONTHS, isLoading: query.isLoading, isError: query.isError };
}

/** The charges of one month and its close (manager). `month` null asks nothing. */
export function useInternalCharges(month: string | null) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: truckingKeys.internalCharges(month ?? ""),
    queryFn: () => api.trucking.truckingInternalCharges(month as string),
    enabled: !!month,
  });
  const close = useMutation({
    mutationFn: () => api.trucking.truckingInternalMonthClose(month as string),
    // The statements set the jobs' internal lines' invoice number.
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: truckingKeys.internal() }), invalidateAfterTruckingWrite(queryClient)]),
  });
  return {
    charges: query.data?.charges ?? NO_CHARGES,
    isLoading: query.isLoading && !!month,
    isError: query.isError,
    closeMonth: close.mutateAsync,
    isClosing: close.isPending,
  };
}

/** One internal statement as a PDF, made on click. */
export const fetchInternalStatementPdf = async (number: string): Promise<TruckingFile> => (await api.trucking.truckingInternalStatementPdf(number)).file;

/** A month's internal charges as an Excel workbook, made on click. */
export const fetchInternalMonthExport = async (month: string): Promise<TruckingFile> => (await api.trucking.truckingInternalMonthExport(month)).file;
