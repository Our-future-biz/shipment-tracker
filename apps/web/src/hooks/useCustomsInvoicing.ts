"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/lib/toast";
import { api, apiErrorMessage, ErrCode, isAPIError, isNotFound } from "@/lib/api";
import type { controllers, interfaces } from "@/lib/api/client";
import type { ShipmentItem } from "./useShipments";

export type CustomsInvoicingItem = interfaces.CustomsInvoicingItem;

const CUSTOMS_INVOICING_KEY = "customs-invoicing";

const errorText = (e: unknown, what: string) => `${what}: ${apiErrorMessage(e)}`;

/** A field and what was typed in it: the tab may be closed by the time its save fails, and the text gone with it. */
export const unsavedField = (label: string, typed: string) => `Could not save ${label} (${typed.trim() ? `"${typed.trim()}"` : "emptied"})`;

type LinePatch = Pick<controllers.UpdateCustomsLineRequest, "category" | "currency" | "value">;

// The Invoicing tab of a shipment in Customs. Its lines go on paper, so they are read anew each time the tab
// is opened - what is remembered from before is not shown - and again when the person comes back to the window.
// Writes put the server's answer straight into the cache, only the field that was saved.
export const useCustomsInvoicing = (shipmentId: string) => {
  const toast = useToast();
  const queryClient = useQueryClient();
  const queryKey = [CUSTOMS_INVOICING_KEY, shipmentId];
  const [openedAt] = useState(() => Date.now());

  const query = useQuery({
    queryKey,
    queryFn: () => api.invoicing.customsInvoicingGet(shipmentId),
    enabled: !!shipmentId,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    // With the network off the opening's read fails at once, also when older lines are remembered.
    networkMode: "always",
    refetchOnReconnect: "always",
  });
  const isFresh = query.data !== undefined && query.dataUpdatedAt >= openedAt;

  const readAgain = () => queryClient.invalidateQueries({ queryKey, exact: true });

  // A read on its way may have been answered before the save: it would put the old value back, so it is dropped.
  // Then the invoicing is read again: a colleague may have changed another line or the number meanwhile, which
  // the save's answer does not tell. The time of the last read stays - that answer makes the rest no fresher.
  const patch = async (fn: (data: CustomsInvoicingItem) => CustomsInvoicingItem) => {
    await queryClient.cancelQueries({ queryKey, exact: true });
    queryClient.setQueryData<CustomsInvoicingItem>(queryKey, (data) => (data ? fn(data) : data), {
      updatedAt: queryClient.getQueryState(queryKey)?.dataUpdatedAt,
    });
    void readAgain();
  };

  // Changed or deleted by someone else: what is there now is read and shown.
  const failed = (what: string) => (e: unknown) => {
    toast.error(errorText(e, what));
    if (isNotFound(e) || (isAPIError(e) && e.code === ErrCode.Aborted)) void readAgain();
  };

  const addLine = useMutation({
    mutationFn: (params: controllers.AddCustomsLineRequest) => api.invoicing.customsInvoicingAddLine(shipmentId, params),
    onSuccess: ({ line }) => patch((d) => ({ ...d, lines: [...d.lines.filter((l) => l.id !== line.id), line] })),
    onError: failed("Could not add the line"),
  });

  /** One field of a line, with what the page showed of it; `label` and `typed` name it when it can't be saved. */
  const updateLine = useMutation({
    mutationFn: ({ id, part, text, seen }: { id: string; part: keyof LinePatch; text: string; seen: string; label: string; typed: string }) =>
      api.invoicing.customsInvoicingUpdateLine(shipmentId, id, { [part]: text, expected: { [part]: seen } }),
    // Only the field that was saved: another field's save may be newer than the rest of this answer.
    onSuccess: ({ line }, { part }) => patch((d) => ({ ...d, lines: d.lines.map((l) => (l.id === line.id ? { ...l, [part]: line[part] } : l)) })),
    onError: (e, { label, typed }) => failed(unsavedField(label, typed))(e),
  });

  const deleteLine = useMutation({
    mutationFn: (id: string) => api.invoicing.customsInvoicingDeleteLine(shipmentId, id),
    onSuccess: (_res, id) => patch((d) => ({ ...d, lines: d.lines.filter((l) => l.id !== id) })),
    onError: failed("Could not delete the line"),
  });

  const setNumber = useMutation({
    mutationFn: ({ text, seen }: { text: string; seen: string }) =>
      api.invoicing.customsInvoicingSetNumber(shipmentId, { issuedInvoiceNumber: text, expected: seen }),
    onSuccess: ({ issuedInvoiceNumber, numberAlsoOn }) => patch((d) => ({ ...d, issuedInvoiceNumber, numberAlsoOn })),
    onError: (e, { text }) => failed(unsavedField("Issued Invoice Number", text))(e),
  });

  /** The one currency of the total, with the one the page showed. */
  const setCurrency = useMutation({
    mutationFn: ({ currency, seen }: { currency: string; seen: string }) => api.invoicing.customsInvoicingSetCurrency(shipmentId, { currency, expected: seen }),
    onSuccess: ({ currency }) => patch((d) => ({ ...d, conversion: { ...d.conversion, currency } })),
    onError: failed("Could not change the invoice currency"),
  });

  /** The invoicing and its shipment as saved this moment, for the preview and the print; fails when either can't be read. */
  const readNow = async (): Promise<{ invoicing: CustomsInvoicingItem; shipment: ShipmentItem }> => {
    const [invoicing, { shipment }] = await Promise.all([api.invoicing.customsInvoicingGet(shipmentId), api.shipments.shipmentGet(shipmentId)]);
    await queryClient.cancelQueries({ queryKey, exact: true });
    queryClient.setQueryData<CustomsInvoicingItem>(queryKey, invoicing);
    return { invoicing, shipment };
  };

  return {
    /** As read since the tab was opened; undefined until then. */
    invoicing: isFresh ? query.data : undefined,
    /** The same at this moment, for what goes on after an answer (a render's copy is older by then). */
    current: () => queryClient.getQueryData<CustomsInvoicingItem>(queryKey),
    /** Not read since the tab was opened: what is there is not known, so nothing is shown as empty (fault 92). */
    loadError: query.isError && !isFresh ? apiErrorMessage(query.error) : null,
    /** Read since the tab was opened, but not the last time it was tried: what is shown may be old. */
    refreshError: query.isError && isFresh ? apiErrorMessage(query.error) : null,
    retry: () => void query.refetch(),
    isRetrying: query.isFetching,
    addLine: addLine.mutate,
    isAdding: addLine.isPending,
    updateLine: updateLine.mutateAsync,
    deleteLine: deleteLine.mutateAsync,
    isDeleting: deleteLine.isPending,
    setIssuedInvoiceNumber: setNumber.mutateAsync,
    setCurrency: setCurrency.mutate,
    isSettingCurrency: setCurrency.isPending,
    readNow,
  };
};
