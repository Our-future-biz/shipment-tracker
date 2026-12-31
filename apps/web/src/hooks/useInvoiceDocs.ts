"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { INVOICE_KEYS } from "./useInvoiceQueue";
import { invoicingKey } from "./useInvoicing";
import { FX_KEYS } from "./useFx";
import { customerShipmentFinancialsKeys } from "./useCustomerShipmentFinancials";
import { invalidateShipmentCustomerViews, invalidateShipmentDerivedViews } from "./useShipments";
import { saveBlob, type PreviewSource } from "./useFilePreview";
import { creditNoteRequestKeys, creditOptionsKeys } from "./billingApprovalKeys";
import { receivableKeys } from "./useReceivables";

export type InvoiceDoc = interfaces.InvoiceDocItem;
export type InvoicePreview = interfaces.InvoicePreviewItem;

/**
 * Issued invoices / credit notes of a shipment and the preview of the next one.
 * `previewKey` must change whenever the data the invoice is built from changes
 * (selling rows, billing currency), so the preview is recomputed by the server.
 */
export function useInvoiceDocs(shipmentId: string, params: { customerId?: string; duzp?: string; /** The money collected for a handling agent, on an invoice of its own. */ collect?: boolean; previewKey: string }) {
  const queryClient = useQueryClient();
  const docsKey = INVOICE_KEYS.docs(shipmentId);

  const preview = useQuery({
    queryKey: INVOICE_KEYS.preview(shipmentId, params.customerId ?? "", params.duzp ?? "", params.collect ? "collect" : "", params.previewKey),
    queryFn: () =>
      api.invoicing.invoiceDocPreview(shipmentId, {
        ...(params.customerId ? { customerId: params.customerId } : {}),
        ...(params.duzp ? { duzp: params.duzp } : {}),
        ...(params.collect ? { collect: true } : {}),
      }),
    placeholderData: keepPreviousData,
  });

  const docs = useInvoiceDocList(shipmentId);

  const refreshAfterIssue = () => {
    void queryClient.invalidateQueries({ queryKey: docsKey });
    void queryClient.invalidateQueries({ queryKey: INVOICE_KEYS.preview(shipmentId) });
    void queryClient.invalidateQueries({ queryKey: INVOICE_KEYS.queueAll });
    // issuing / crediting moves the shipment's Shipment Status and Invoicing Status…
    void queryClient.invalidateQueries({ queryKey: ["shipments"] });
    // …so the views computed from them (tiles, needs-attention, customer pages) move too
    invalidateShipmentDerivedViews(queryClient);
    invalidateShipmentCustomerViews(queryClient);
    // Accounts Receivable has a new invoice or credit note: its page, the drawer, the job's invoice panel and the
    // customer's Finance tab (its tiles, aging and credit summary are read from Accounts Receivable's rows)
    void queryClient.invalidateQueries({ queryKey: receivableKeys.all });
    // the customer's invoice list got a new row, and its Shipments tab values an invoiced job by its locked rates
    void queryClient.invalidateQueries({ queryKey: ["customer-invoices"] });
    void queryClient.invalidateQueries({ queryKey: customerShipmentFinancialsKeys.all });
    // the costs card, and the job's rate lock, which becomes final once invoiced
    void queryClient.invalidateQueries({ queryKey: invoicingKey(shipmentId) });
    void queryClient.invalidateQueries({ queryKey: FX_KEYS.jobAll(shipmentId) });
    // a credit of the whole invoice takes back a partial one waiting for a manager, and leaves nothing to credit
    void queryClient.invalidateQueries({ queryKey: creditNoteRequestKeys.all });
    void queryClient.invalidateQueries({ queryKey: creditOptionsKeys.all });
  };

  const issue = useMutation({
    mutationFn: (req: { collect?: boolean; customerId?: string; duzp?: string; note?: string; idempotencyKey: string; expectedGross?: number; expectedStamp?: string }) =>
      api.invoicing.invoiceDocIssue(shipmentId, req),
    onSuccess: refreshAfterIssue,
    // Refused (the invoice changed since its preview, a row billed meanwhile): the rows and the preview
    // are read again, so what is looked at again is the invoice the server would issue now. And with no
    // answer it may be issued all the same: its document, the queue and the rest are read again too.
    onError: refreshAfterIssue,
  });

  const credit = useMutation({
    mutationFn: ({ invoiceId, reason, idempotencyKey }: { invoiceId: string; reason: string; idempotencyKey: string }) =>
      api.invoicing.invoiceDocCredit(invoiceId, { reason, idempotencyKey }),
    onSettled: refreshAfterIssue,
  });

  return {
    preview: preview.data?.preview,
    previewLoading: preview.isFetching,
    previewError: preview.error,
    refetchPreview: preview.refetch,
    docs: docs.data?.invoices ?? [],
    // Until the list is in, "no invoices" is not known: which rows are billed already is not either.
    docsLoaded: docs.data !== undefined,
    // The list could not be loaded (and none was before): not an empty one.
    docsError: docs.isLoadingError,
    refetchDocs: docs.refetch,
    issue: issue.mutateAsync,
    isIssuing: issue.isPending,
    credit: credit.mutateAsync,
    isCrediting: credit.isPending,
  };
}

/**
 * Issued invoices and credit notes of a shipment (newest last). `readAgain`: read from the server when the caller
 * opens, whatever is held - a colleague may have issued one since.
 */
export function useInvoiceDocList(shipmentId: string, { readAgain = false }: { readAgain?: boolean } = {}) {
  return useQuery({
    queryKey: INVOICE_KEYS.docs(shipmentId),
    queryFn: () => api.invoicing.invoiceDocList(shipmentId),
    ...(readAgain ? { refetchOnMount: "always" as const } : {}),
  });
}

/** The PDF the server sends as base64, as bytes. */
const pdfBlob = (contentBase64: string) =>
  new Blob([Uint8Array.from(atob(contentBase64), (c) => c.charCodeAt(0))], { type: "application/pdf" });

/**
 * The stored, official PDF of an invoice / credit note, for the app's preview (useFilePreview).
 * It is sent only with the login header, as base64, so it is loaded, never linked. Named as the
 * server names it.
 */
export const invoicePdfSource = (doc: Pick<InvoiceDoc, "id" | "number"> & Partial<Pick<InvoiceDoc, "status">>): PreviewSource => ({
  fileName: `${doc.number}${doc.status === "cancelled" ? "-CANCELLED" : ""}.pdf`,
  fileType: "application/pdf",
  load: async () => pdfBlob((await api.invoicing.invoiceDocPdf(doc.id)).contentBase64),
});

/** Downloads the stored, official PDF of an invoice / credit note. */
export async function downloadInvoicePdf(invoiceId: string) {
  const { fileName, contentBase64 } = await api.invoicing.invoiceDocPdf(invoiceId);
  saveBlob(pdfBlob(contentBase64), fileName);
}
