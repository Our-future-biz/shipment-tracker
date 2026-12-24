import type { CostLine, SalesQuoteData } from "./types";

// The sections of a quote's form as "Copy from" and "Duplicate" offer them: what a quote can
// take over from another quote or a shipment, one tick box each.
export type SectionKey = "customer" | "shipment" | "routing" | "cargo" | "pricing" | "terms";

export interface Section {
  key: SectionKey;
  label: string;
}

export const SECTIONS: Section[] = [
  { key: "customer", label: "Customer" },
  { key: "shipment", label: "Shipment details" },
  { key: "routing", label: "Routing" },
  { key: "cargo", label: "Cargo" },
  { key: "pricing", label: "Pricing" },
  { key: "terms", label: "Shipping terms" },
];

// Fields that belong to each section of a SalesQuoteData record. The sales owner is not one of
// the customer's: who owns a quote does not change with whose customer details it takes, and a
// duplicate belongs to whoever makes it, which the server sees to. The contact person's link goes
// with its name: copied from another quote it is checked against the customer's contacts first
// (useQuoteCustomerFields withLiveContact).
export const SECTION_FIELDS: Record<SectionKey, (keyof SalesQuoteData)[]> = {
  customer: [
    "customerName",
    "customerId",
    "customerContactId",
    "customerContact",
    "customerEmail",
    "customerPhone",
    "customerLabel",
  ],
  shipment: ["direction", "serviceType", "incoterm", "readyDate", "cy"],
  // A Sea LCL quote's Co-Loading service is picked in Routing (Council Outlay 14, C7): it goes with the route.
  routing: ["origin", "destination", "pol", "pod", "pickup", "delivery", "routingBlank", "coLoadingServiceId"],
  cargo: ["commodity", "stackable", "dangerous", "adr", "packages", "containers", "reefer", "oog", "weight", "cbm"],
  // Rates are not copied: the copy is priced at today's ČNB rates until it is sent. A new tariff rate
  // that waits for approval, and transport left without a price, go with the lines they are about -
  // and what the user was told of it, or the overnight check would tell the copy again.
  pricing: ["buyingLines", "sellingLines", "currency", "fclPricing", "tariffUpdates", "tariffMissing", "tariffUnchecked"],
  terms: ["shippingTerms", "shippingIncludes", "shippingExcludes", "shippingSubjectTo"],
};

// Whether a source holds anything of a section.
export function hasSection(source: SalesQuoteData, section: SectionKey): boolean {
  return SECTION_FIELDS[section].some((field) => source[field] !== undefined);
}

// The ticked sections of another quote, each taken whole: every field of a section is set, to
// nothing where the source has none. A copied section so leaves none of what stood there before -
// not the old customer's link under the new name, nor the old pickup address under a new route.
// Pricing copied without the cargo leaves its container lines behind: a charge priced for some of them
// (containerLines) then counts every box of its type, as its rate per container is all that came over.
export function pickSections(source: SalesQuoteData, checked: SectionKey[]): Partial<SalesQuoteData> {
  const patch: Partial<SalesQuoteData> = {};
  for (const section of checked) {
    for (const field of SECTION_FIELDS[section]) {
      // Assign field-by-field; each key maps to its own value type in SalesQuoteData.
      (patch as Record<string, unknown>)[field] = source[field];
    }
  }
  if (checked.includes("pricing") && !checked.includes("cargo")) {
    if (patch.buyingLines) patch.buyingLines = patch.buyingLines.map(withoutContainerLines);
    if (patch.sellingLines) patch.sellingLines = patch.sellingLines.map(withoutContainerLines);
  }
  return patch;
}

function withoutContainerLines(line: CostLine): CostLine {
  if (!line.containerLines) return line;
  const next = { ...line };
  delete next.containerLines;
  return next;
}

// The ticked sections of a source that knows only part of a section, as a shipment does: only
// the fields it has. What it has none of stays on the quote as it was typed.
export function pickCarried(source: SalesQuoteData, checked: SectionKey[]): Partial<SalesQuoteData> {
  const patch = pickSections(source, checked);
  for (const field of Object.keys(patch) as (keyof SalesQuoteData)[]) {
    if (patch[field] === undefined) delete patch[field];
  }
  return patch;
}
