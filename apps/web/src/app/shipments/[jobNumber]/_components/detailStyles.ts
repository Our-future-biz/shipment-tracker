import { BTN, CARD as APP_CARD, EMPTY as APP_EMPTY, LABEL_TEXT, REF } from "@/styles/ui";

// One look for every field card of a shipment (Shipment Details, Customs), built on the app's
// own (styles/ui.ts): a white card, its indigo title bar, rows of small bold caps label + value.

/** The card shell, as the Container / Cargo Details tables have it. */
export const CARD = `${APP_CARD} overflow-hidden flex flex-col`;
/** The card's body under its title line. Rows carry their own padding. */
export const CARD_BODY = "px-4 py-1.5 flex-1";
/**
 * Two columns inside a card, one under the other below 1024px, where half a card cuts the values; the gap keeps
 * label columns aligned across cards. A container named "pair": its rows know how wide the card is (NARROW below).
 */
export const COLS2 = "@container/pair grid grid-cols-1 lg:grid-cols-2 gap-x-8 2xl:gap-x-10";
/** One column of rows in a card: the container "single", for the same reason. */
export const COLS1 = "@container/single";

// Where a one-line value takes more lines instead of being cut: up to a tablet, and on a laptop in half a card
// under 840px wide or a card under 420px (Shipment Details at 1280 to 1440px). A big screen keeps one line that fades out. Written out in
// full, so Tailwind finds each class. ROW does it for every FadeText in it; WRAP_NARROW is for a value cut by `truncate`.
const FADE_WRAPS =
  "max-lg:[&_[data-fade]]:whitespace-normal max-lg:[&_[data-fade]]:break-words max-2xl:@max-[840px]/pair:[&_[data-fade]]:whitespace-normal max-2xl:@max-[840px]/pair:[&_[data-fade]]:break-words max-2xl:@max-[420px]/single:[&_[data-fade]]:whitespace-normal max-2xl:@max-[420px]/single:[&_[data-fade]]:break-words";
export const WRAP_NARROW =
  "max-lg:!whitespace-normal max-lg:break-words max-2xl:@max-[840px]/pair:!whitespace-normal max-2xl:@max-[840px]/pair:break-words max-2xl:@max-[420px]/single:!whitespace-normal max-2xl:@max-[420px]/single:break-words";

/** One label + value row. The outer element of every row is a div with this class. On a phone the value goes under its label. */
export const ROW =
  `${FADE_WRAPS} flex max-md:flex-wrap max-2xl:@max-[840px]/pair:flex-wrap max-2xl:@max-[840px]/pair:gap-y-0.5 items-center gap-3 max-md:gap-y-0.5 min-h-[34px] py-1 -mx-2 px-2 border-b border-slate-100 last:border-b-0 text-[13px] leading-5 hover:bg-slate-50 focus-within:bg-indigo-50/40 transition-colors`;
/** A row whose value may run onto several lines: the label stays at the top. */
export const ROW_TOP = ROW.replace("items-center", "items-start");

/** The label width: 132px, 150px on a wide screen, or what a wrapper sets in --lw (the sidebar uses less). */
export const LABEL_W = "w-[var(--lw,132px)] xl:w-[var(--lw,142px)] 2xl:w-[var(--lw,150px)]";
/** The row label: small bold caps in black, the same on an empty row. A line of its own on a phone. */
export const LABEL = `${LABEL_W} max-md:w-full shrink-0 ${LABEL_TEXT}`;
/** For a label in a ROW_TOP row, so it lines up with the value's first line. */
export const LABEL_TOP = `${LABEL} pt-[3px]`;
/** The value of a row. */
export const VALUE = "flex-1 min-w-0 text-[13px] text-slate-900";
/** Where a value comes from, after it ("From Cargo Details"); on a line of its own under it where the row is narrow. */
export const ROW_SOURCE =
  "text-[12px] text-slate-500 shrink-0 whitespace-nowrap max-md:basis-full max-2xl:@max-[840px]/pair:basis-full md:max-2xl:@max-[840px]/pair:pl-[calc(var(--lw,132px)+12px)]";
/** The colour of an empty value's "—". */
export const EMPTY = APP_EMPTY;

/** Fields holding a code people read out or type into portals: even figures and a slashed zero, so O and 0 never mix. */
export const REF_KEYS = new Set([
  "bookingNumber",
  "houseBolNumber",
  "masterBolNumber",
  "containerNumber",
  "sealNumber",
  "voyage",
  "customerReference",
  "releaseReference",
  "redeliveryReference",
  "jobNumber",
]);
export const REF_VALUE = `${REF} text-[13px] text-slate-900`;

/** A button of the shipment's header row (Invoice, Quote, Actions): all one height and look. */
export const HEADER_BTN = BTN;

/** The value of a fact in a page header (ShipmentFacts, CustomsFacts): one line on a wide screen; below xl whatever is in it wraps. */
export const FACT_VALUE =
  "mt-0.5 min-h-[22px] flex items-center whitespace-nowrap max-xl:whitespace-normal max-xl:break-words max-xl:[&_*]:whitespace-normal overflow-hidden text-[13px] font-medium text-slate-900 min-w-0";
