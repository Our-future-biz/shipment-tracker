import { useRef } from "react";
import { App } from "antd";
import { isOpenInvoice } from "@/lib/invoicedLines";
import { useInvoiceDocList } from "@/hooks/useInvoiceDocs";
import type { ShipmentItem } from "@/hooks/useShipments";
import { isCancelled } from "@/lib/enums";
import { salesReferenceLocked } from "@/lib/shipmentEditRule";
import { houseReleaseWords } from "../freightModeFields";

/**
 * Why a change of the shipment's containers is asked about first, in words after "This shipment"; none is no reason.
 * `openInvoice` is null while its invoices are not read, or could not be: that is asked about too, not taken for none.
 */
export function containerChangeReasons(
  shipment: Pick<ShipmentItem, "status" | "invoicingStatus" | "houseBolRelease" | "freightMode">,
  openInvoice: boolean | null,
): string[] {
  const openWords = openInvoice === null ? "may have an open invoice (its invoices are not read)" : openInvoice ? "has an open invoice" : "";
  const invoiced = salesReferenceLocked(shipment.invoicingStatus) ? "is invoiced" : openWords;
  return [
    isCancelled(shipment.status) ? "is cancelled" : "",
    invoiced,
    shipment.houseBolRelease ? `has its ${houseReleaseWords(shipment).short} released` : "",
  ].filter(Boolean);
}

/** The reasons as the question says them; "" for none. */
export function containerChangeWarning(reasons: readonly string[]): string {
  if (reasons.length === 0) return "";
  const said = reasons.length > 1 ? `${reasons.slice(0, -1).join(", ")} and ${reasons.at(-1)}` : reasons[0];
  return `This shipment ${said}. Documents already issued may no longer match its containers.`;
}

/**
 * The question before the containers of a cancelled, invoiced or released shipment are changed (owner's decision, 28 Dec
 * 2026), once per reason while the tab is open. In the app's own dialog, so leaving the tab does not take it away with
 * the change unsaved. `answered`: another dialog said the warning itself.
 */
export function useContainerChangeAsk(shipment: ShipmentItem) {
  const { modal } = App.useApp();
  const { data: docs } = useInvoiceDocList(shipment.id);
  const reasons = containerChangeReasons(shipment, docs ? docs.invoices.some(isOpenInvoice) : null);
  const agreed = useRef(new Set<string>());
  const asking = useRef<Promise<boolean> | null>(null);
  const answered = () => reasons.forEach((r) => agreed.current.add(r));

  /** Null when there is nothing to ask; saves made while the question is open wait for its one answer. */
  const ask = (): Promise<boolean> | null => {
    if (asking.current) return asking.current;
    if (reasons.every((r) => agreed.current.has(r))) return null;
    asking.current = new Promise<boolean>((resolve) => {
      const answer = (yes: boolean) => {
        asking.current = null;
        if (yes) answered();
        resolve(yes);
      };
      modal.confirm({
        title: `Change the containers of ${shipment.jobNumber ?? "this shipment"}?`,
        content: containerChangeWarning(reasons),
        okText: "Save the change",
        cancelText: "Keep as it was",
        onOk: () => answer(true),
        onCancel: () => answer(false),
      });
    });
    return asking.current;
  };

  return { warning: containerChangeWarning(reasons), ask, answered, isAsking: () => asking.current !== null };
}
