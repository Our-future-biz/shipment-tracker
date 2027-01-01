import type { HeavyFeeRemoval, QuoteHeavyPieces } from "./heavyPieces";
import type { interfaces } from "@/lib/api/client";

// A "sales quote" is stored in the shared `quote` table: quoteNumber = reference (QCZ…),
// and all rich fields live in the `data` jsonb blob shaped like SalesQuoteData.

type ServiceLevelCode = interfaces.ServiceLevelCode;

/** UN number, class, packing group and limited quantity of a quote's dangerous goods. */
export type QuoteAdr = Pick<interfaces.CargoDimensionLine, "adrUn" | "adrClass" | "adrPackingGroup" | "adrLimitedQuantity">;

export interface PackageLine {
  qty: number;
  type: string;
  // Dimensions (cm) and weight per piece (kg) are absent until somebody enters them.
  length?: number;
  width?: number;
  height?: number;
  weight?: number;
  stackable?: boolean;
}

// A container line of a full-container quote (Sea FCL): so many boxes of one type, named as the
// shipment's Container Details name them ("40' HC"). The weight is the cargo in one such box
// (kg), absent until somebody enters it.
export interface QuoteContainerLine {
  qty: number;
  type: string;
  weight?: number;
  // Names the line for the charges priced for its boxes only (CostLine.containerLines). Given when a
  // tariff is picked for some of the boxes of a type; absent otherwise.
  id?: string;
}

// What a reefer box of a quote has to be run at, and the papers and power the cold chain needs -
// asked as soon as a container line is a reefer (hasReefer). Only the set-point is required; the
// rest is said where the cargo or the shipper needs it.
export interface QuoteReefer {
  // 1. Cargo and set-point: °C, with a tolerance (± °C) where one is required (pharma ±2 °C).
  setPoint?: number;
  toleranceRequired?: boolean;
  tolerance?: number;
  // 2. Atmosphere and airflow: the fresh-air vent closed, or open at m³/h or at a % of opening;
  // a target humidity only where the unit controls it.
  ventMode?: "closed" | "m3h" | "percent";
  ventValue?: number;
  humidityControl?: boolean;
  humidity?: number;
  // 3. Drain holes.
  drains?: "open" | "closed";
  // 4. Monitoring and documentation.
  dataLogger?: boolean;
  recorderCertificate?: boolean;
  genset?: boolean;
  plugIn?: boolean;
  shorePower?: "available" | "check" | "none";
  phytosanitary?: boolean;
  sanitary?: boolean;
  veterinary?: boolean;
}

// The cargo of a quote with an open top or flat rack among its containers (hasOogEquipment):
// whether it stays within the box, and if not its overall length (all pieces together), the widest
// and the highest piece, in cm - what the out-of-gauge check (checkOog) goes by.
export interface QuoteOog {
  inGauge?: boolean;
  length?: number;
  width?: number;
  height?: number;
}

// "kg": per chargeable kg, the air rule (User Council S1, owner answer Q10, 20 Nov 2026).
export type ChargeBasis = "lumpsum" | "wm" | "container" | "kg";

/** A new rate the overnight tariff check found. Twin of TariffUpdate in the API's lib/tariffOvernight. */
export interface TariffUpdate {
  oldRef: string;
  kind: "ocean" | "rail" | "collection" | "road";
  newVersionId: string;
  newRateId: string | null;
  supplierName: string;
  // On a road quote the selling price, which its tariff also sets.
  was: { currency: string; amount: number }[];
  now: { currency: string; amount: number }[];
  // On a road quote with a haulier: its buying price.
  buyWas?: { currency: string; amount: number }[];
  buyNow?: { currency: string; amount: number }[];
  // The pick (CostLine.pickId) the rate is for, when more picks of one tariff row are on the quote.
  pickId?: string;
  // The terminal of the old and of the new rate, when they differ.
  viaWas?: string;
  viaNow?: string;
  // A line of the old rate was agreed by hand (CostLine.priceByHand): `was` is that price, not the tariff's.
  byHand?: boolean;
}

/** Transport the overnight tariff check left without a valid price; shown in Pricing until it is priced or dismissed. Twin in the API's lib/tariffOvernight. */
export interface TariffMissing {
  // The tariffRef of the lines: removed ones, or those kept without a price for today.
  ref: string;
  // The pick of that tariff it is about (CostLine.pickId); absent for lines from before picks were told apart.
  pickId?: string;
  kind: "ocean" | "rail" | "collection" | "road";
  // The description of the line, e.g. "Delivery Dobrovíz → Brno".
  name: string;
  // removed: its lines were taken off the quote; unchecked: kept, but today's rate is not known.
  why: "removed" | "unchecked";
  // In words, for the user.
  reason: string;
}

/**
 * What a tariff was asked for when a line was priced from it, by name: rail - port, place, country,
 * boxes; ocean - pol, pod, dangerous, boxes; collections - postcode, country, weight, cbm, longest, mode.
 */
export type PricedInputs = Record<string, string>;

/** The Co-Loading sailing a Sea LCL quote is made for, as it stood when it was picked: what the customer is told. */
export interface QuotedSailing {
  id: string;
  serviceId: string;
  /** Its vessel and voyage, or its week. */
  name: string;
  cutoffDate: string | null;
  /** "HH:MM"; "" for the whole day. */
  cutoffTime: string;
  departureDate: string | null;
}

export interface CostLine {
  // The label of the charge ("Road freight"); quotes saved before the catalogue hold only this.
  type: string;
  // The charge code (@/lib/chargeCodes), kept beside the label; copied as the cost line's category.
  chargeCode?: string;
  description: string;
  supplier?: string;
  // The Customer Database company `supplier` names: picked on the line, or the supplier of the tariff
  // the line was priced from. Absent for a supplier only typed. Goes with the line into Costs Breakdown.
  supplierCustomerId?: string;
  currency: string;
  // The whole line; with qty and unitPrice it is their product.
  amount: number;
  value?: number;
  // What the line is charged by: a lump sum (also when absent), per W/M (weight or measure), per
  // container (the quote's containers) or per chargeable kg (the quote's chargeable weight).
  basis?: ChargeBasis;
  // A line priced per unit (e.g. by a tariff): copied to Costs Breakdown as qty × unit price.
  qty?: number;
  unit?: string;
  unitPrice?: number;
  // The tariff the line was priced from.
  tariffRef?: string;
  // Shared by the lines one pick of a tariff made (its freight lines and surcharges), so picking again
  // on one of them replaces these and no line another pick priced from the same tariff row
  // (tariffQuote pickLinesOf). Lines priced before picks were told apart have none.
  pickId?: string;
  // Shared by a buying line and the selling line made from it (_lib/costPairs.ts).
  pairId?: string;
  // Why Sales changed the amount the server set (the selling line of the warehouse's heavy cargo fee).
  changeReason?: string;
  // A line priced from a tariff that prices by weight (rail, collections): the cargo weight it was
  // priced for (tariffRecheck.ts), so a later change of the weight asks for the rate to be checked.
  pricedFor?: string;
  // A line priced from a tariff: what the tariff was asked for (tariffRecheck.ts tariffInputsOf). When the
  // quote now asks for something else, the line is marked and the quote can't be sent until the tariff is
  // picked again, the rate changed by hand, or "Rates still hold" pressed. Absent: priced before it was kept.
  pricedInputs?: PricedInputs;
  // The day the prices of that tariff were asked for, YYYY-MM-DD: the drawer's "valid on" day, or the day a
  // new rate was approved. The overnight check tells a price picked for a later day from one replaced since.
  pricedOn?: string;
  // What the quote asked for (tariffRecheck.ts inputsKey) when the user said the rate still holds for it.
  pricedHeld?: string;
  // The price of a line from a tariff was changed by hand: shown as "Override", kept by the overnight check.
  priceByHand?: boolean;
  // A line priced from a tariff for one direction (rail, ocean): the quote's Trade Direction it was
  // priced in (tariffRecheck.ts). A tariff prices only the directions it is for, so a later change of
  // the Trade Direction asks for the tariff to be picked again. A collections line keeps it too: its leg
  // (collection from the pickup, delivery to the consignee) follows the direction, which is only warned of.
  pricedDirection?: "import" | "export";
  // A line priced from a tariff (ocean, rail, collections): the tariff's last valid day, YYYY-MM-DD;
  // absent when it has no end. A quote valid longer than this is warned of (tariffRecheck.ts).
  tariffValidTo?: string;
  // A line charged per container of one type only ("40' HC"): those containers are its quantity.
  // Without it a line charged per container counts all of the quote's containers.
  containerType?: string;
  // The container lines of Cargo details (their ids) a tariff priced this line for, when they are not
  // all of the quote's lines of its container type: only their boxes are its quantity. Without it the
  // line counts every box of its type.
  containerLines?: string[];
  // FCL pricing (fclPricing.ts), on a buying line: whether the charge is part of the all-in price
  // (true when absent), whether profit was put on it in a breakdown offer sent before each charge
  // had its own profit (absent: by its charge), and the profit set for it alone in "Profit per charge". A selling line made from it keeps inAllIn,
  // which the printed quotation goes by.
  inAllIn?: boolean;
  profitBasis?: boolean;
  chargeProfit?: FclProfit;
}

/** A profit as FCL pricing takes it: a % of the selling price, or a sum in the quote's currency. */
export interface FclProfit {
  mode: "percent" | "sum";
  value: number;
}

/** The profit of one block of FCL pricing: one figure for the block, or one per charge ("Profit per charge"). */
export interface FclBlockProfit extends FclProfit {
  perCharge?: boolean;
}

// A Sea FCL quote priced in the FCL layout (fclPricing.ts): the profit of each block - a container
// type, all containers, or the charges per shipment - by its key. Its selling lines are made from
// the buying lines and these.
export interface FclPricing {
  blocks: Record<string, FclBlockProfit>;
  // Each block's selling (per container, or per shipment) is rounded up to full 5s (fclPricing.ts
  // SELLING_ROUNDS_TO). Set as an open quote is priced; a quote sent before keeps its prices as sent.
  roundUp?: boolean;
  // Every charge has its own profit, whether or not it is in the all-in price. Set as an open quote
  // is priced; a quote sent before keeps its one profit per block and its profit basis.
  byCharge?: boolean;
}

// One exchange rate an older quote kept for itself (the weekly Exchange sheet's, or typed). Read
// only: today a sent quote's rates are its ČNB snapshot (`fx`), stored by the server.
export interface QuoteRate {
  // CZK per 1 unit of the currency.
  rate: number;
  // The Exchange week the rate was taken from ("2026-W41"); absent when it was typed on the quote.
  week?: string;
}

// The ČNB rates (CZK per 1 unit) and company ROE % a quote is priced with. Live (today's)
// until the quote is sent; the server stores them on the quote when it is sent and never
// changes them after (a protected key: a save never writes it).
export interface QuoteFx {
  date: string; // the date the rates are for
  fixingDate: string | null; // the ČNB fixing used
  roePct: number; // 100 = pure ČNB
  rates: Record<string, number>;
  lockedAt?: string; // set when the quote was sent
}

// One line of a quote's history. The server writes them; the browser only shows them.
export interface TimelineEntry {
  // What the line records. A line written before kinds existed has none and is a status change;
  // only status changes carry a status.
  kind?: "status" | "validity" | "owner" | "follow_up" | "shipment" | "deleted" | "road_price" | "margin_approval" | "warehouse_inquiry" | "tariff";
  status?: QuoteStatus;
  at: string;
  // Who made the change, by e-mail; older entries hold the display name, and entries written
  // before anyone was recorded say "You". Shown by the user's e-mail now (whoDid).
  user?: string;
  userId?: string;
  // On a validity or owner line the whole sentence: "Valid until 2026-10-25 (was 2026-10-20)".
  comment?: string;
  lostReason?: string;
  // The status before: on a Won the system made, and on a line by which a quote left a status
  // that proves it was sent while no sent date says so.
  from?: QuoteStatus;
  shipmentId?: string;
  jobNumber?: string;
  action?: "linked" | "removed";
  auto?: boolean;
}

// The keys of a quote's document only the server writes: the reference, the lifecycle (status,
// dates, validity, owner, history) and what the lifecycle keeps aside. They are changed with
// their own actions; a save of the document never changes them, whatever it sends. The twin of
// PROTECTED_KEYS in apps/api/services/quotes/utils/quoteDocument.utils.ts - an API test compares
// the two.
export const PROTECTED_KEYS = [
  "reference",
  "quoteStatus",
  "substatus",
  "lostReason",
  "lostComment",
  "sentAt",
  "decidedAt",
  "validUntil",
  "validityDays",
  "winProbability",
  "timeline",
  "salesOwner",
  "lifecycleUnreadable",
  "timelineUnreadable",
  "fx",
  "rates",
  "roadPricing",
  "marginApproval",
  "replacedBy",
  "warehouseInquiry",
  "wonRevisionOf",
] as const satisfies readonly (keyof SalesQuoteData)[];

// The road transport of a quote as the Sales editor enters it; the trucking tariffs price it.
export type QuoteRoadInput = interfaces.QuoteRoadInput;

// What the last pricing from the trucking tariffs gave. Written by the server only.
export interface QuoteRoadPricing {
  ratedAt: string; serviceLevel: ServiceLevelCode; serviceLabel: string;
  promisedDate: string | null; promisedTime: string | null; promiseNote: string;
  // The sell list prices fuel by the monthly index: the printed fuel clause is true (Test Council S12-12). Absent on older pricings.
  fuelByIndex?: boolean;
  sell: { tariffId: string; tariffName: string; tariffVersionId: string; versionNo: number; currency: "CZK" | "EUR"; total: number; totalCzk: number };
  buy: { haulierCustomerId: string; haulierName: string; tariffVersionId: string; versionNo: number; currency: "CZK" | "EUR"; total: number; totalCzk: number; preferred: boolean } | null;
}

// A manager's approval of a road margin below the Trucking floor. Written by the server only.
export type QuoteMarginApproval = interfaces.QuoteMarginApproval;
export type QuoteWarehouseInquiry = interfaces.QuoteWarehouseInquiry;

// Every other key is one the Sales editor writes. The server stores those as a save sends them
// and keeps no list of them, so a field added here needs no change in the API to be saved.
export interface SalesQuoteData {
  reference?: string;
  method?: string;
  // Customer
  customerId?: string;
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  customerContact?: string;
  // The contact person picked from the customer's contacts (Customer Database). While it is set,
  // the server takes customerContact, customerEmail and customerPhone from that contact on every
  // save of an open quote. Null: typed by hand or cleared; the server stores no null (no key).
  customerContactId?: string | null;
  customerLabel?: string;
  salesOwner?: string;
  // Shipment details
  direction?: string; // Export / Import
  serviceType?: string; // Air / Sea (FCL/LCL) / Rail / Road
  incoterm?: string;
  readyDate?: string;
  // A sea quote's CY terms: "CY/CY", "SD/CY", "SD/SD" or "CY/SD" - a container yard (CY) or the
  // store door (SD) at origin / at destination. Routing's Origin, and its Destination, offer the
  // ocean terminals where it is CY. Absent until it is answered; a quote saved while this was a
  // yes / no question holds true or false (read by cyTermsOf).
  cy?: string | boolean;
  // Routing
  origin?: string;
  destination?: string;
  pol?: string; // port of loading
  pod?: string; // port of discharge
  pickup?: string;
  delivery?: string;
  // Origin and Destination were left blank on purpose: confirmed as Routing was saved without them
  // ("Save & continue"), which completes the step.
  routingBlank?: boolean;
  // Cargo
  commodity?: string;
  stackable?: boolean;
  dangerous?: boolean;
  // The dangerous goods' ADR details while Dangerous goods is ticked, named as on a shipment's
  // cargo line (Cargo Details), where they go when a shipment is made from the quote.
  adr?: QuoteAdr;
  packages?: PackageLine[];
  // The equipment of a full-container quote (isContainerQuote), in place of package lines.
  containers?: QuoteContainerLine[];
  // The reefer requirements of a quote with a reefer container among its lines.
  reefer?: QuoteReefer;
  // The out-of-gauge details of a quote with an open top or flat rack among its lines.
  oog?: QuoteOog;
  // A Sea LCL quote: the Co-Loading service its cargo would travel on (its id), named in
  // Routing to show that service's next sailings (_lib/nextSailings.ts). Nothing else of it is kept.
  coLoadingServiceId?: string;
  // The sailing of that service the quote is made for, with its dates as they were when it was picked (_lib/quotedSailing).
  // A promise of this quote alone: Copy from and Duplicate leave it behind.
  coLoadingSailing?: QuotedSailing;
  // A Sea LCL quote of over 2 t: whether any piece is over 2 t, and the warehouse's extra handling
  // for them (heavyPieces.ts), posted to Pricing as a buying and a selling line.
  heavyPieces?: QuoteHeavyPieces;
  // Sales removed the warehouse's Heavy Cargo Handling Fee from Pricing, and why (heavyPieces.ts).
  heavyFeeRemoved?: HeavyFeeRemoval;
  // Why a Sea LCL quote of over 2 t and under 2.2 cbm/t charges no Overweight surcharge (_lib/overweight.ts).
  overweightReason?: string;
  weight?: number;
  cbm?: number;
  // Pricing
  // New rates of lapsed tariffs waiting for the user's approval (_lib/tariffUpdates.ts).
  tariffUpdates?: TariffUpdate[];
  // The lapsed tariffs (tariffRef) the overnight check could not ask today's rates for, and has told
  // the user about once in the chat; their lines are kept. Written by the server's check only.
  tariffUnchecked?: string[];
  // Transport the overnight check left without a valid price (removed, or kept unchecked).
  tariffMissing?: TariffMissing[];
  buyingLines?: CostLine[];
  sellingLines?: CostLine[];
  // Quoted as an all-in rate: the customer's document shows the selling total as one price, without
  // the lines it is made of. The lines stay on the quote as they are.
  allIn?: boolean;
  // A Sea FCL quote priced in the FCL layout: its profit per block (fclPricing.ts).
  fclPricing?: FclPricing;
  // The revision that replaced this quote (QCZ…-R1): written by the server when it is revised.
  replacedBy?: string;
  // The currency the quote is presented in (EUR when empty); each line keeps its own.
  currency?: string;
  // The quote's own snapshot of the rates its lines are converted with, by currency, so a quote
  // that was sent does not change when next week's Exchange sheet is entered.
  rates?: Record<string, QuoteRate>;
  // Road transport: what the Road transport card prices, and (server only) what pricing wrote and
  // a manager's approval of a margin below the floor.
  road?: QuoteRoadInput;
  roadPricing?: QuoteRoadPricing;
  marginApproval?: QuoteMarginApproval;
  // Pieces of 12.5 t or more: the warehouse's answer to Sales' question (server only).
  warehouseInquiry?: QuoteWarehouseInquiry;
  // A Won quote that is the revision of a Won quote: it names that quote (server only). Its
  // validity and buying and selling stay open to change.
  wonRevisionOf?: string;
  // Shipping terms
  shippingTerms?: string; // name of a terms_condition template
  shippingIncludes?: string;
  shippingExcludes?: string;
  // What the rate offer is subject to (from the template, like Includes and Excludes).
  shippingSubjectTo?: string;
  // The former "Additional conditions / notes" box: no longer entered, shown or printed. Text
  // typed before stays stored.
  shippingTermsNotes?: string;
  // Lifecycle - written by the server only (PROTECTED_KEYS). These keys mirror the facts the
  // server keeps, for whoever reads the document: lists, the printed quotation.
  quoteStatus?: QuoteStatus;
  // No longer written or shown; kept as a protected key so that nothing can bring it back in.
  substatus?: string;
  lostReason?: string;
  lostComment?: string;
  // "Valid N days" from sentAt: how quotes sent before the validity became a date carry it. No
  // longer written; read only for a quote that has no validUntil.
  validityDays?: number;
  // The last day the quote is valid (YYYY-MM-DD): picked under Shipping terms, or today + N
  // written when the quote is sent as "valid N days".
  validUntil?: string;
  winProbability?: number;
  sentAt?: string;
  // When the quote was marked Won or Lost.
  decidedAt?: string;
  // ČNB rates + ROE % stored by the server when the quote was sent; see QuoteFx.
  fx?: QuoteFx;
  timeline?: TimelineEntry[];
  // Old values of the lifecycle keys the server could not read, kept as they were.
  lifecycleUnreadable?: Record<string, unknown>;
  timelineUnreadable?: unknown;
}

/** A quote's lifecycle status as the server names it. */
export type KnownQuoteStatus = "draft" | "ready_to_send" | "quoted" | "feedback" | "revised" | "won" | "lost" | "expired" | "replaced";
/** A status as stored: one of the known ones, or one a newer version wrote that this one can't name. */
export type QuoteStatus = KnownQuoteStatus | (string & {});

/** Tailwind classes a status is drawn with: the pill, its dot, and its text on white. The pill
 * colours are the app's status tones (Pill / Badge: slate, indigo, sky, amber, emerald, red). */
export interface QuoteStatusTone {
  pill: string;
  dot: string;
  text: string;
}

export interface QuoteStatusDef {
  key: KnownQuoteStatus;
  label: string;
  winProbability: number;
  tone: QuoteStatusTone;
}

/** What a status this version has no name for is drawn in. */
export const NEUTRAL_STATUS_TONE: QuoteStatusTone = { pill: "bg-slate-100 text-slate-500", dot: "bg-slate-500", text: "text-slate-500" };

// How each status is shown. Which status may follow which is the server's rule: every quote
// comes with the statuses it may be set to (allowedTransitions).
export const QUOTE_STATUSES: QuoteStatusDef[] = [
  { key: "draft", label: "Draft", winProbability: 10, tone: NEUTRAL_STATUS_TONE },
  { key: "ready_to_send", label: "Ready to Send", winProbability: 20, tone: { pill: "bg-indigo-100 text-indigo-700", dot: "bg-indigo-600", text: "text-indigo-600" } },
  { key: "quoted", label: "Quoted", winProbability: 30, tone: { pill: "bg-sky-100 text-sky-700", dot: "bg-sky-600", text: "text-sky-700" } },
  { key: "feedback", label: "Feedback", winProbability: 60, tone: { pill: "bg-amber-100 text-amber-700", dot: "bg-amber-600", text: "text-amber-600" } },
  // Violet, the one colour outside the tones: Revised has to be told apart from Ready to Send and Quoted in the pipeline.
  { key: "revised", label: "Revised", winProbability: 50, tone: { pill: "bg-violet-100 text-violet-700", dot: "bg-violet-600", text: "text-violet-600" } },
  { key: "won", label: "Won", winProbability: 100, tone: { pill: "bg-emerald-100 text-emerald-700", dot: "bg-emerald-600", text: "text-emerald-600" } },
  { key: "lost", label: "Lost", winProbability: 0, tone: { pill: "bg-red-100 text-red-700", dot: "bg-red-600", text: "text-red-600" } },
  { key: "expired", label: "Expired", winProbability: 0, tone: NEUTRAL_STATUS_TONE },
  // Revised as a new quote (QCZ…-R1), which took its place.
  { key: "replaced", label: "Replaced", winProbability: 0, tone: { pill: "bg-slate-200 text-slate-700", dot: "bg-slate-400", text: "text-slate-700" } },
];

export const QUOTE_STATUS_MAP: Record<string, QuoteStatusDef> = Object.fromEntries(
  QUOTE_STATUSES.map((s) => [s.key, s]),
);

// The statuses a quote can be set to. Expired is not one of them: a quote expires by itself when
// its validity date has passed.
export const SETTABLE_QUOTE_STATUSES = ["draft", "ready_to_send", "quoted", "feedback", "revised", "won", "lost"] as const;
export type SettableQuoteStatus = (typeof SETTABLE_QUOTE_STATUSES)[number];

// A quote is open while it is still in play: neither decided (won / lost) nor expired.
export const OPEN_QUOTE_STATUSES: readonly QuoteStatus[] = ["draft", "ready_to_send", "quoted", "feedback", "revised"];

// In these statuses the quote is with the customer and an answer is awaited: the ones a follow-up
// can be recorded on. A quote whose validity has passed is shown as Expired and is not among them.
export const AWAITING_QUOTE_STATUSES: readonly QuoteStatus[] = ["quoted", "feedback"];

// In these statuses the quotation as it stands has not gone to the customer: it was never sent, or
// it was revised or reopened since. Sending it makes the quote Quoted; in any other status it either
// went out already or is closed.
export const UNSENT_QUOTE_STATUSES: readonly QuoteStatus[] = ["draft", "ready_to_send", "revised"];

// In these statuses (as shown) the quote went out to the customer: sent and awaiting an answer, or
// answered (won / lost), or left without one (expired - only a sent quote expires), or revised as a
// new quote after it went out (replaced). The Sales Report counts these: drafts, quotes ready to
// send and revisions not sent yet are not quotes the customer has seen.
export const SENT_QUOTE_STATUSES: readonly QuoteStatus[] = ["quoted", "feedback", "won", "lost", "expired", "replaced"];

export const isSentQuote = (status: string) => (SENT_QUOTE_STATUSES as readonly string[]).includes(status);

// In these statuses (as stored) the quote went out as it stands, or is decided: its buying and
// selling are closed - the server keeps them as they are. New prices for a sent quote are its
// revision, a new quote (QCZ…-R1).
export const PRICING_CLOSED_STATUSES: readonly QuoteStatus[] = ["quoted", "feedback", "won", "lost", "expired", "replaced"];

// The keys of the document that hold a quote's prices: what the server keeps as stored once the
// quote is in one of the statuses above (its PRICING_KEYS).
export const PRICING_KEYS = ["buyingLines", "sellingLines", "currency", "allIn", "fclPricing", "road"] as const satisfies readonly (keyof SalesQuoteData)[];

export const LOST_REASONS: Record<string, string[]> = {
  Pricing: ["Price too high", "Competitor cheaper", "Margin too low"],
  Operational: ["Transit time too long", "No suitable schedule", "Capacity unavailable"],
  Customer: ["Shipment canceled", "Customer postponed shipment", "Customer inactive", "No response"],
  Internal: ["Quote sent too late", "Missing follow-up", "Incorrect quotation"],
  Commercial: ["Existing supplier retained", "Lost tender", "Customer chose direct carrier"],
};

export const PACKING_TYPES = ["Pallets", "Colli", "Cartons", "Boxes", "Wooden boxes", "Crates", "Drums"] as const;
export { INCOTERMS } from "@/lib/incoterms";
export const SERVICE_TYPES = ["Air", "Sea FCL", "Sea LCL", "Sea Break Bulk", "Rail", "Road"] as const;
export { serviceTypeLabel } from "@/lib/quoteFreightMode";
export const DIRECTIONS = ["Export", "Import"] as const;

/** Background class of the win-probability bar. */
export function winProbClass(p: number): string {
  if (p >= 80) return "bg-emerald-600";
  if (p >= 50) return "bg-amber-600";
  if (p >= 20) return "bg-indigo-600";
  return "bg-red-600";
}

/** Statuses before a quote goes to the customer: priced with today's rates, never stored ones. */
export const FX_DRAFT_STATUSES: ReadonlySet<QuoteStatus> = new Set(UNSENT_QUOTE_STATUSES);

/** A quote's rates follow its status: a draft (or one reopened for revision) carries none. */
export function withFxRule(data: SalesQuoteData): SalesQuoteData {
  return data.fx && FX_DRAFT_STATUSES.has(data.quoteStatus ?? "draft") ? { ...data, fx: undefined } : data;
}
