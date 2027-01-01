import { getFieldValue, type ShipmentItem } from "@/hooks/useShipments";
import type { api } from "@/lib/api";
import type { BuyingRow, Rates, SellingRow } from "./costsCalc";

// The pieces computeCosts needs, read from the API, for the Costs Breakdown tab (useCostsData). The customer's
// Shipments tab gets the same figures from the server (invoicing lib/jobCostTotals), which follows these rules.

type InvoicingData = Awaited<ReturnType<typeof api.invoicing.invoicingGet>>;
type JobRates = Awaited<ReturnType<typeof api.fx.fxJobRates>>;

/** Without rates only CZK is known. */
const CZK_ONLY: Rates = { CZK: 1 };

/** What chooses the job's ČNB rates - its dates, direction and department; part of the rates' query key. */
export const jobFxDates = (shipment: ShipmentItem): string[] =>
  [
    ...["tradeDirection", "estimatedArrival", "estimatedDeparture", "actualArrival", "actualDeparture"].map((f) => String(getFieldValue(shipment, f) ?? "")),
    shipment.department ?? "",
    shipment.plannedDeliveryDate ?? "",
    shipment.actualDeliveryDate ?? "",
  ];

type RateBasis = Pick<JobRates, "basis" | "direction" | "status">;

/** Which of the job's days its rates go by: "ATA", or the delivery of a Domestic or Road Department job (fault 60). */
export const basisWords = (basis: JobRates["basis"]): string => (basis === "delivery" ? "delivery" : basis === "plannedDelivery" ? "planned delivery" : basis.toUpperCase());

/** The day that locks the rates of a job still valued provisionally. */
export const locksAt = (fx: RateBasis, deliveryDated: boolean): string =>
  deliveryDated || fx.basis === "delivery" || fx.basis === "plannedDelivery" ? "the delivery" : fx.direction === "export" ? "ATD" : "ATA";

/** Said while the job has no day to go by. */
export const noRateDate = (fx: RateBasis, deliveryDated: boolean): string =>
  `No ${deliveryDated ? "delivery date" : fx.direction === "export" ? "ETD / ATD date" : "ETA / ATA date"} — using today's rate`;

export const ratesOf = (fx: JobRates | null | undefined): Rates =>
  fx ? { CZK: 1, ...Object.fromEntries(fx.rates.map((r) => [r.currency, r.rate])) } : CZK_ONLY;

export const buyRowsOf = (costs: InvoicingData["costs"] | undefined): BuyingRow[] =>
  (costs ?? []).map((c) => ({
    id: c.id,
    category: c.category ?? "",
    description: c.description ?? "",
    vendor: c.vendor ?? "",
    supplierCustomerId: c.supplierCustomerId ?? null,
    estQty: c.estQty ?? "",
    estAmount: c.estAmount ?? "",
    estCurrency: c.estCurrency || "CZK",
    realQty: c.realQty ?? "",
    realAmount: c.realAmount ?? "",
    realCurrency: c.realCurrency || "CZK",
    invoiceNumber: c.invoiceNumber ?? "",
    received: !!c.received,
    receivedAt: c.receivedAt ?? null,
    paidOn: c.paidOn ?? "",
    paidBy: c.paidBy ?? "",
    paidAt: c.paidAt ?? null,
    supplierInvoiceId: c.supplierInvoiceId ?? null,
    lateRealCostOpen: !!c.lateRealCostOpen,
    replacedByMasterJob: !!c.replacedByMasterJob,
    masterJobShare: !!c.sourceMasterJobRef,
    chargedOn: !!c.chargedOn,
    ...(c.collectedSellingId ? { collectedSellingId: c.collectedSellingId, collected: c.collected } : {}),
    ...(c.fromAgent ? { fromAgent: true } : {}),
    ...(c.afterInvoicing ? { afterInvoicing: true } : {}),
  }));

export const sellRowsOf = (sellingCosts: InvoicingData["sellingCosts"] | undefined): SellingRow[] =>
  (sellingCosts ?? []).map((c) => ({
    id: c.id,
    category: c.category ?? "",
    description: c.description ?? "",
    customer: c.customer ?? "",
    qty: c.qty ?? "",
    amount: c.amount ?? "",
    currency: c.currency || "CZK",
    invoice: !!c.invoice,
    sourceBuyId: c.sourceBuyId ?? null,
    vatCode: c.vatCode ?? "",
    createdAt: c.createdAt,
    sourceCreditNoteId: c.sourceCreditNoteId ?? null,
    ...(c.collect ? { collect: true } : {}),
    ...(c.fromAgent ? { fromAgent: true } : {}),
  }));
