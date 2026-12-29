/** The keys a shipment's History keeps its cost changes under (services/costHistory.service), by what Invoicing says changed. */
export const COST_HISTORY = { buying: "buyingCost", selling: "sellingCost", copied: "costsCopied" } as const;
