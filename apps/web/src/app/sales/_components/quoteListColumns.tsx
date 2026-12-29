"use client";

import { EMPTY_CELL } from "@/components/EmptyCell";
import { formatDate } from "@/lib/date";
import { csvNumber } from "@/lib/csv";
import {
  businessDay,
  businessToday,
  cargoReadyDay,
  computeCargo,
  computeTotals,
  daysOpen,
  quoteCurrency,
  type CsvColumn,
  type SalesQuote,
  type QuotePricing,
} from "../_lib/salesQuote";
import { QUOTE_STATUS_MAP, serviceTypeLabel } from "../_lib/types";
import { CustomerLink } from "./CustomerLink";
import { QuoteRefLink } from "./QuoteRefLink";
import { QuoteSelling } from "./QuoteSelling";
import { QuoteShipmentsCell } from "./QuoteShipmentsCell";
import { QuoteStatusPill } from "./QuoteStatusPill";

// Where a quote loads and discharges: its ports, else its Origin and Destination (a quote without ports).
const loadingPlace = (q: SalesQuote): string => (q.data.pol || q.data.origin || "").trim();
const dischargePlace = (q: SalesQuote): string => (q.data.pod || q.data.destination || "").trim();

export type SortDirection = "ascend" | "descend";

export interface QuoteColumn {
  key: string;
  // The column's name: in the Columns panel, in the CSV and - unless `header` says otherwise - in the table's head.
  title: string;
  header?: React.ReactNode;
  width?: number;
  // What the server sorts by when the header is clicked; a column without it cannot be sorted.
  sortBy?: string;
  // The direction of the first click: dates start with the newest, everything else with A or the earliest.
  firstSort?: SortDirection;
  // `pricing` is today's ČNB fixing and ROE %, which money columns convert a draft with.
  render: (q: SalesQuote, pricing: QuotePricing) => React.ReactNode;
}

// How a quote's validity reads in the list. Red is for a quote that is Expired - the status a
// Quoted or Feedback quote has once its date has passed. On any other quote a past date is a fact
// about it, not an alarm: the quote was won or lost, or is being reworked and gets a new date
// when it is sent again.
function validityMark(q: SalesQuote): { label: string; dot: string; ring?: string; text?: string } {
  if (q.status === "expired") return { label: "Expired", dot: "bg-red-500", ring: "ring-2 ring-red-100", text: "text-red-600" };
  // Counted by the day the server counts validity by: Prague's, wherever the viewer sits.
  if (q.validUntil && q.validUntil < businessToday()) return { label: "Validity ended", dot: "bg-slate-300" };
  return { label: "Valid until", dot: "bg-emerald-500", ring: "ring-2 ring-emerald-100" };
}

interface ValidityDotProps {
  quote: SalesQuote;
}

// The dot in the first column of a row, so that validity is seen at a glance: green while the
// quote is valid, red once it has expired, grey for a quote without a validity date or with a
// date that has passed on a quote that is closed or being reworked.
export function ValidityDot({ quote }: ValidityDotProps) {
  if (!quote.validUntil) return <span role="img" aria-label="No validity date" title="No validity date" className="inline-block w-2.5 h-2.5 rounded-full bg-slate-300" />;
  const mark = validityMark(quote);
  return (
    <span
      role="img"
      aria-label={mark.label}
      title={`${mark.label}: ${formatDate(quote.validUntil)}`}
      className={`inline-block w-2.5 h-2.5 rounded-full ${mark.dot} ${mark.ring ?? ""}`}
    />
  );
}

interface ValidUntilProps {
  quote: SalesQuote;
}

// The validity date itself; what it means for the quote is the dot at the start of the row.
function ValidUntil({ quote }: ValidUntilProps) {
  if (!quote.validUntil) return EMPTY_CELL;
  return <span className={validityMark(quote).text}>{formatDate(quote.validUntil)}</span>;
}

// The day (YYYY-MM-DD) of a moment, as the CSV holds a date. It is the day the server filters
// "Created between" by: Prague's, wherever the viewer sits.
const isoDayOf = (at: string | null) => (at ? businessDay(new Date(at)) : "");

// The same day, as the list shows a date.
const dayOf = (at: string | null) => formatDate(isoDayOf(at)) || EMPTY_CELL;

// A weight or a volume of the cargo with its unit. A figure nobody entered is a dash, not a
// stated "0 kg". Thousands are grouped as on the quote's own page ("2,275 kg", DR30-2222).
const withUnit = (figure: number, unit: string) => (figure ? `${figure.toLocaleString("en-US", { maximumFractionDigits: 3 })} ${unit}` : EMPTY_CELL);

// A port or place in the list: a long name ("Shanghai Hongqiao International Apt (CNSHA)") is cut
// with "…", whole on hover, so the columns after it - Status, Valid until, Selling total - stay in
// view at 1440 px (User Council S23). The same for what the cargo is: one long word made its column
// 2,764 px wide (SA30-5105). In a column the user made wider (its cells hold a max-width) it fills it.
function ShortText({ text }: { text: string }) {
  if (!text) return EMPTY_CELL;
  return (
    <span className="inline-block max-w-[180px] [td[style*=max-width]_&]:max-w-full truncate align-bottom" title={text}>
      {text}
    </span>
  );
}

// Every column the list can show, in the order of the Columns panel. A width is the least a
// column gets: the table gives a longer value its room.
export const QUOTE_COLUMNS: QuoteColumn[] = [
  {
    key: "reference",
    title: "Sales Reference",
    width: 146,
    sortBy: "quoteNumber",
    render: (q) => <QuoteRefLink quoteNumber={q.quoteNumber} />,
  },
  {
    key: "customer",
    title: "Customer",
    width: 144,
    sortBy: "customer",
    // The name is shown whole: the column is as wide as the longest name on the page.
    render: (q) => <CustomerLink customerId={q.data.customerId} name={q.data.customerName} />,
  },
  // A quote without ports (Road, door to door) shows its Origin and Destination here, as its preview
  // and its invoice do, so a row never loses where the cargo goes.
  { key: "pol", title: "Port of Loading", width: 140, render: (q) => <ShortText text={loadingPlace(q)} /> },
  { key: "pod", title: "Port of Discharge", width: 150, render: (q) => <ShortText text={dischargePlace(q)} /> },
  { key: "status", title: "Status", width: 110, sortBy: "status", render: (q) => <QuoteStatusPill status={q.status} /> },
  { key: "validity", title: "Valid until", width: 104, sortBy: "validUntil", render: (q) => <ValidUntil quote={q} /> },
  { key: "owner", title: "Quoted By", width: 110, sortBy: "owner", render: (q) => q.ownerName || EMPTY_CELL },
  {
    key: "selling",
    title: "Selling total",
    width: 104,
    render: (q, pricing) => {
      const totals = computeTotals(q.data, pricing.rates, pricing);
      // A quote without a price shows a dash - unless the price is only missing an exchange rate.
      if (!totals.selling && !totals.missingSellingRates.length) return EMPTY_CELL;
      return (
        <span className="text-slate-700 tabular-nums">
          <QuoteSelling totals={totals} />
        </span>
      );
    },
  },
  {
    key: "shipment",
    title: "Shipment(s)",
    width: 112,
    // How many shipments name the quote; a click on the number lists them.
    render: (q) => <QuoteShipmentsCell quote={q} />,
  },
  { key: "service", title: "Freight Mode", width: 104, render: (q) => (q.data.serviceType ? serviceTypeLabel(q.data.serviceType) : EMPTY_CELL) },
  { key: "incoterm", title: "Incoterms", width: 80, render: (q) => q.data.incoterm || EMPTY_CELL },
  { key: "cargoReady", title: "Cargo ready", width: 100, render: (q) => formatDate(cargoReadyDay(q.data)) || EMPTY_CELL },
  { key: "created", title: "Created", width: 110, sortBy: "createdAt", firstSort: "descend", render: (q) => dayOf(q.createdAt) },
  { key: "direction", title: "Trade Direction", width: 130, render: (q) => q.data.direction || EMPTY_CELL },
  { key: "commodity", title: "Cargo Description", width: 180, render: (q) => <ShortText text={q.data.commodity ?? ""} /> },
  { key: "packages", title: "Colli", width: 110, render: (q) => (q.data.packages?.length ? computeCargo(q.data).totalPackages : EMPTY_CELL) },
  // Weight and volume are the package lines added up, or - for a quote without lines - the totals
  // stored for the whole shipment. Pieces are counted from lines only.
  { key: "weight", title: "Total Gross Weight (kg)", width: 180, render: (q) => withUnit(computeCargo(q.data).grossWeight, "kg") },
  { key: "cbm", title: "Total Volume (m³)", width: 150, render: (q) => withUnit(computeCargo(q.data).cbm, "m³") },
  { key: "method", title: "Method", width: 90, render: (q) => q.data.method || EMPTY_CELL },
  { key: "shippingTerms", title: "Shipping terms", width: 130, render: (q) => <ShortText text={q.data.shippingTerms ?? ""} /> },
  { key: "sent", title: "Sent Date", width: 110, sortBy: "sentAt", firstSort: "descend", render: (q) => dayOf(q.sentAt) },
  // A quote that never got a sent date has no days to show. Whether a follow-up is due is not
  // said here: that is the dot in front of the reference.
  { key: "daysOpen", title: "Days open", width: 100, render: (q) => daysOpen(q) ?? EMPTY_CELL },
];

// The columns a list starts with, in their order: at a usual window the first eight are in view
// and the rest is reached by scrolling the table sideways. Status, Valid until and Selling total
// come before the ports, so at 1440 px they are not under the pinned icons (User Council S23).
export const DEFAULT_QUOTE_COLUMNS = [
  "reference",
  "customer",
  "status",
  "validity",
  "selling",
  "pol",
  "pod",
  "owner",
  "shipment",
  "service",
  "incoterm",
  "cargoReady",
  "created",
];

const isKnown = (key: string) => QUOTE_COLUMNS.some((column) => column.key === key);

// The columns to show, out of the set that is stored. That set is the whole company's and may
// have been stored when the list had one Route column (or, before that, Origin and Destination,
// when every row also had its validity dot whatever the columns): such a set gets Port of Loading
// and Port of Discharge where the first of those stood, and Valid until - which carries that dot
// now - if it lacks it. A key this version does not know is left out.
export function shownColumns(stored: string[]): string[] {
  const isOrigins = (key: string) => key === "origin" || key === "destination";
  const keys = stored.flatMap((key) => (isOrigins(key) || key === "route" ? ["pol", "pod"] : [key]));
  if (stored.some(isOrigins) && !keys.includes("validity")) keys.splice(keys.indexOf("status") + 1 || keys.length, 0, "validity");
  return [...new Set(keys)].filter(isKnown);
}

// What the CSV holds for a column, as text.
const CSV_TEXT: Record<string, (q: SalesQuote, pricing: QuotePricing) => string> = {
  reference: (q) => q.quoteNumber,
  customer: (q) => q.data.customerName ?? "",
  pol: loadingPlace,
  pod: dischargePlace,
  status: (q) => QUOTE_STATUS_MAP[q.status]?.label ?? q.status,
  validity: (q) => q.validUntil ?? "",
  owner: (q) => q.ownerName,
  // A plain number for the spreadsheet. A total with lines left out for want of a rate is not
  // exported at all: in a file it would carry no mark and be summed as if it were the price.
  selling: (q, pricing) => {
    const totals = computeTotals(q.data, pricing.rates, pricing);
    return totals.missingSellingRates.length ? "" : csvNumber(totals.selling.toFixed(2));
  },
  shipment: (q) => q.shipmentJobNumber ?? "",
  service: (q) => serviceTypeLabel(q.data.serviceType ?? ""),
  incoterm: (q) => q.data.incoterm ?? "",
  cargoReady: (q) => cargoReadyDay(q.data),
  // A day, as the list shows one and as Valid until is exported - not the moment to the millisecond.
  created: (q) => isoDayOf(q.createdAt),
  direction: (q) => q.data.direction ?? "",
  commodity: (q) => q.data.commodity ?? "",
  packages: (q) => String(q.data.packages?.length ? computeCargo(q.data).totalPackages : ""),
  weight: (q) => csvNumber(computeCargo(q.data).grossWeight || ""),
  cbm: (q) => csvNumber(computeCargo(q.data).cbm || ""),
  method: (q) => q.data.method ?? "",
  shippingTerms: (q) => q.data.shippingTerms ?? "",
  sent: (q) => isoDayOf(q.sentAt),
  daysOpen: (q) => String(daysOpen(q) ?? ""),
};

// The CSV of the given columns, in their order.
/** The columns in the order the list draws them: Sales Reference pinned first, the rest as chosen. */
export const inDrawnOrder = (keys: string[]): string[] =>
  keys.includes("reference") ? ["reference", ...keys.filter((key) => key !== "reference")] : keys;

export function quoteCsvColumns(keys: string[], pricing: QuotePricing): CsvColumn[] {
  return keys.flatMap((key): CsvColumn[] => {
    const text = CSV_TEXT[key];
    const title = QUOTE_COLUMNS.find((column) => column.key === key)?.title;
    if (!text || !title) return [];
    const column: CsvColumn = { title, accessor: (q) => text(q, pricing) };
    // Quotes differ in currency, and an amount without one cannot be read or added up.
    return key === "selling" ? [column, { title: "Currency", accessor: (q) => quoteCurrency(q.data) }] : [column];
  });
}
