"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Alert, App, Input, Checkbox, Tooltip, Modal, Popover, type InputRef } from "antd";
import { RemeasureCostsNotice } from "./RemeasureCostsNotice";
import { SearchSelect } from "@/components/SearchSelect";
import { RemeasureNotToldNotice } from "@/components/finance/RemeasureNotToldNotice";
import { ChargesToBillCard } from "@/components/finance/ChargesToBillCard";
import { ReweighCostsNotice } from "@/components/finance/ReweighCostsNotice";
import { useMessages } from "@/lib/toast";
import { CloseOutlined, DeleteOutlined, FileDoneOutlined, PlusOutlined, RollbackOutlined, SendOutlined, DownOutlined, CopyOutlined, WarningOutlined, LockOutlined } from "@ant-design/icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage, ErrCode, isAPIError } from "@/lib/api";
import type { controllers, interfaces } from "@/lib/api/client";
import { SHIPMENT_COSTS_WRITE_KEY, useCustomerSaving, type ShipmentItem } from "@/hooks/useShipments";
import { billingCurrencyNow } from "@/hooks/useInvoicing";
import { businessDayOf, formatDate, formatDateTime } from "@/lib/date";
import { ambiguousFigure, amountFilledIn, amountInBox, normaliseAmount } from "@/lib/money";
import { AmountInput, RealCostInput } from "./RealCostInput";
import { RealCostSaveDropped, realCostSaves, shownRealCost, type ShownRealCost } from "./realCostQueue";
import { lineSaves, replacesLines, shownParts, textAfterFailure, type TextAfterSave } from "./lineSaves";
import { basisWords, locksAt, noRateDate } from "./costsRows";
import { buyTagOf, sellTagOf, typedTwice, type AgentTag } from "./agentLines";
import { masterJobTagOf } from "./masterJobTag";
import { isDeliveryDated } from "@/lib/deliveryDated";
import { uuid } from "@/lib/uuid";
import { doubleClickGuard } from "@/lib/swallowSecondClick";
import { StoredTextInput } from "./StoredTextInput";
import { billedDeleteOpen, billedRealCostOpen, closesRow, copiedWithoutAmount, curBoxAfter, leftToQuote, ownDirectionFirst, placeForNewRow, pricedByQuote, typedNumbersAfterSave } from "./costRowRules";
import { asData, computeTotals, isSalesQuoteRef, quoteProfitIn } from "@/app/sales/_lib/salesQuote";
import { useMasterJobSplitStanding } from "@/hooks/useMasterJobSplitStanding";
import { useSalesQuoteByRef } from "@/hooks/useSalesQuote";
import { SPLIT_NOT_CHECKED, carriesShare, splitStandingWarning } from "@/lib/masterJobSplit";
import { useShipmentSellingAmountRequests } from "@/hooks/useSellingAmountRequests";
import { SoldAtCostAmount, SoldAtCostRemove } from "./SoldAtCostAmount";
import { invalidateInvoicingDerived } from "@/hooks/useInvoiceQueue";
import { supplierInvoiceKeys } from "@/hooks/supplierInvoiceKeys";
import { invoicePdfSource, useInvoiceDocList, type InvoiceDoc } from "@/hooks/useInvoiceDocs";
import { useFilePreview } from "@/hooks/useFilePreview";
import { useKeepTyped } from "@/hooks/useAskWhileSaving";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import { onlyCollects } from "@/lib/invoicedLines";
import { billingDocs, isOpenInvoice, notInvoicedMark } from "@/app/invoicing/_lib/openInvoices";
import { chargeLabel, chargeOptions } from "@/lib/chargeCodes";
import { clearsHandEstimate, estimateReplaced, manualEstimateClosed, money, signed, num, realCounts, type BuyingRow, type SellingRow } from "./costsCalc";
import { LoadFailed } from "@/components/LoadFailed";
import { useCostsData } from "./useCostsData";
import { useConsignments, useTripRefs } from "@/hooks/useTruckingConsignments";
import { isTruckingCost, parseTruckingRef, truckingCostTag } from "@/lib/truckingCosts";
import { TruckingCostTagLink } from "@/components/TruckingCostTagLink";
import { ProfitVsEstimate } from "@/components/ProfitVsEstimate";
import { useAuth } from "@/lib/auth/AuthContext";
import { isDetailsManager } from "@/lib/shipmentEditRule";
import { SupplierPicker, type SupplierValue } from "@/components/SupplierPicker";
import { CostPaidCell } from "./CostPaidCell";
import { apInvoiceHref, invoiceAlsoOnText } from "@/lib/accountsPayable";
import { sentence } from "@/lib/sentence";
import { SectionCard } from "@/components/SectionCard";
import { Pill } from "@/components/Pill";
import { CurrencyPicker } from "@/components/CurrencyPicker";
import { CATEGORY_SELECT, CATEGORY_SELECT_LOCKED, FIELD, WARNING_BANNER, WARNING_ICON, WARNING_TEXT, notAnAmount, onlyNumbers } from "@/components/costFields";
import {
  BTN,
  BTN_PRIMARY,
  BTN_SM,
  CARD,
  EMPTY,
  HINT,
  ICON_BTN_GHOST,
  ICON_BTN_DANGER,
  LABEL_TEXT,
  LINK,
  REF,
  TD,
  TD_TOTAL,
  TH,
} from "@/styles/ui";

/** Amount fields of a row: the database (numeric) takes "4999.5", not "4 999,50". */
const AMOUNT_FIELDS = ["estQty", "estAmount", "realQty", "realAmount", "qty", "amount"];

/** The parts of a line whose save tells what the page showed of them (fault 292); a buying line's real cost goes its own way (saveRealCost). */
const BUY_PARTS = ["category", "description", "vendor", "estQty", "estAmount", "estCurrency", "invoiceNumber"];
const SELL_PARTS = ["category", "description", "qty", "amount", "currency"];
/** What someone typed into a box, to say it back when its save is refused. */
const TYPED_PARTS = ["description", "vendor", "estQty", "estAmount", "realQty", "realAmount", "invoiceNumber", "qty", "amount"];

/** Not sent at all, for the reason it says: no answer of the server. */
class NotSent extends Error {}
/** Whether the server answered at all: a lost answer says nothing about whether the line was written. */
const answered = (e: unknown): boolean => isAPIError(e) && e.code !== ErrCode.Unknown;

/**
 * Typed amounts in the form the API takes ("4 999,50" -> "4999.5"). An amount that is no number
 * is not sent: it throws, onError says why, and its box shows the stored amount again
 * (RealCostInput) - the server would refuse it as well.
 */
function cleanAmounts<T extends object>(params: T): T {
  const out: Record<string, unknown> = { ...(params as Record<string, unknown>) };
  for (const key of AMOUNT_FIELDS) {
    if (typeof out[key] !== "string") continue;
    const clean = normaliseAmount(out[key] as string);
    if (clean === null) throw new NotSent(notAnAmount(out[key] as string));
    out[key] = clean;
  }
  return out as T;
}

/* ── shared classes (field height 30px, cell padding 6px) ──
   The cost tables keep their own padding (6px): a class of styles/ui.ts that sets padding gets it
   with "!", as Tailwind sorts the classes, not the order they are written in. */
const CELL = "px-[6px] py-[6px] border-b border-slate-100 align-middle";
/** Splits estimated from real buying costs: a thick line down the whole table. */
const SPLIT = "border-l-[3px] border-l-slate-900";
/** An amount its box may cut, for the hover: from 100,000.00 on; undefined for one that fits. */
const wholeAmount = (stored: string): string | undefined => {
  const shown = amountInBox(stored);
  return shown.length > 9 ? shown : undefined;
};
/** A read-only row's value (Trucking, invoiced): plain text, readable by screen readers, as tall
 *  as a field, its text where a field's is (an input's 8px padding + 1px border). */
const READ = "block min-h-[30px] px-[9px] py-[5px] text-[13px] text-slate-900";
/** The same in a Select's column (category, currency): its text sits 12px in (11px + 1px border). */
const READ_SELECT = "block min-h-[30px] px-3 py-[5px] text-[13px] text-slate-900";
/** The note under an invoice text that is the row's own (set in Issue invoice), lined up with READ's text. */
const OWN_TEXT_HINT = `${HINT} block px-[9px] pb-[3px] leading-4`;

/**
 * What a selling row prints on its invoice line, as the server's invoice calculation has it: its own
 * text (set in Issue invoice, kept in `customer`), else its Description, else its category.
 */
const printedText = (r: SellingRow) =>
  r.customer.trim() || r.description.trim() || (r.category ? chargeLabel(r.category) : "");
/** A column head of the cost tables: the app's (TH) at the tables' padding. */
const HEAD = `${TH} !px-[6px]`;

/* ── column widths ──
   The cost tables are laid out fixed: picking a category no longer widens its column and squeezes the
   others while a row is typed in (User Council O7). Description and Vendor show about 25 and 20 letters; the
   text column with no width (Description, Invoice text) takes what a wider screen adds. On a narrower one the
   table scrolls sideways inside its card - an open row stays open meanwhile (data-cost-scroll). */
const COST_TABLE = "w-full table-fixed border-separate border-spacing-0";
// Category, Description, Vendor · Qty, Est. Amount, Cur · Qty, Real Cost, Cur · Invoice number, Received · Paid, Total, buttons
// Qty fits "1.00" and Cur a currency box with its arrow ("USD"), without cutting them to "1.0(" or "U…".
// Narrower than before (mock council S1-03): the fixed columns add up to 1,174 px, so with Description's 160 the
// table is at least 1,334 px. At 1440 px with the 260 px menu the card is about 1,110 px wide: the table still
// scrolls sideways, but Total and the row's buttons stay in sight on the right (STICKY_TOTAL, STICKY_BTNS), so a
// row's figure and its Delete are never off-screen; what scrolls is Invoice number and Received · Paid.
const BUYING_COLS = [150, null, 150, 64, 96, 90, 64, 96, 90, 110, 84, 110, 70];
const BUYING_MIN_W = "min-w-[1334px]";
/** A billed shipment's Real columns read Qty, Cur, Real Cost (mock council M1): its currency is picked before its
 *  amount, as the billed banner asks, so the widths of Real Cost and its Cur swap with them. */
const BUYING_COLS_BILLED = [150, null, 150, 64, 96, 90, 64, 90, 96, 110, 84, 110, 70];
// The buttons' width and the Total's, kept on the right while the table scrolls (S1-03). A sticky cell needs a
// background of its own, or the scrolled cells show through it: white, or a Trucking row's tint over white.
const STICKY_BTNS = "sticky right-0 z-[1] bg-white";
const STICKY_TOTAL = "sticky right-[70px] z-[1] bg-white shadow-[-6px_0_6px_-6px_rgba(15,23,42,0.18)]";
/** indigo-50/40 over white: a Trucking row's colour, solid, for its sticky cells. */
const TRUCKING_SOLID = "!bg-[#f8f9ff]";
// Invoice, Category, Invoice text, Qty, Amount, Cur, Total, buttons
const SELLING_COLS = [64, 250, null, 64, 110, 84, 130, 76];
const Cols = ({ widths }: { widths: (number | null)[] }) => (
  <colgroup>
    {widths.map((w, at) => (
      <col key={at} style={w === null ? undefined : { width: w }} />
    ))}
  </colgroup>
);
const BuyingCols = ({ curFirst }: { curFirst: boolean }) => <Cols widths={curFirst ? BUYING_COLS_BILLED : BUYING_COLS} />;
/** A buying row's Real Cost cell and its Cur cell, in the table's order: Cur first on a billed shipment (BUYING_COLS_BILLED). */
const RealPair = ({ curFirst, amount, cur }: { curFirst: boolean; amount: React.ReactNode; cur: React.ReactNode }) =>
  curFirst ? <>{cur}{amount}</> : <>{amount}{cur}</>;
const SellingCols = () => <Cols widths={SELLING_COLS} />;
/** The totals row: its label in small caps, its figures as TD_TOTAL, a currency as a hint. */
const FOOT_LINE = "border-t-2 border-slate-200";
const FOOT_LABEL = `px-[6px] py-2 ${FOOT_LINE} ${LABEL_TEXT}`;
const FOOT = `${TD_TOTAL} !px-[6px] text-right tabular-nums`;
const FOOT_UNIT = `px-[6px] py-2 ${FOOT_LINE} ${HINT}`;
/** A locked row in focus (it is a Tab stop): the focus colour of the app's buttons, as an outline. */
const ROW_FOCUS = "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-indigo-500";
/** A row's Duplicate / Delete. */
const ROW_BTN = ICON_BTN_GHOST;
const ROW_DELETE_BTN = ICON_BTN_DANGER;
/** "No … costs yet — add the first one": a link-like button. */
const ADD_FIRST_BTN = `${LINK} text-[13px] font-semibold border-0 bg-transparent cursor-pointer disabled:opacity-50`;
/** A report cell: TD with its figure on the right; the colour goes on the figure's own span. */
const REPORT_NUM = `${TD} text-right tabular-nums whitespace-nowrap`;

interface HeadBtnProps {
  onClick: (e: React.MouseEvent) => void;
  disabled?: boolean;
  title?: string;
  /** A fuller name than the words on the button, where two cards have the same words (Undo). */
  ariaLabel?: string;
  /** The card's main action (Add …): purple. */
  primary?: boolean;
  children: React.ReactNode;
}

/**
 * A button in a card's header bar, small and framed so it stands out on the bar: the main action
 * purple, the others white, each with its icon and words (Undo, Copy from …, Add …).
 */
function HeadBtn({
  onClick, disabled, title, ariaLabel, primary, children,
}: HeadBtnProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      className={`${primary ? BTN_PRIMARY : BTN} ${BTN_SM}`}
    >
      {children}
    </button>
  );
}

interface CostsTabProps {
  shipment: ShipmentItem;
  /** Opens the job's Issue invoice (shown as a button beside the ČNB rate when given). */
  onIssueInvoice?: () => void;
}

export function CostsTab({ shipment, onIssueInvoice }: CostsTabProps) {
  const queryClient = useQueryClient();
  // Toasts go through the App context: antd's static `message` shows nothing under React 19.
  const { modal } = App.useApp();
  const message = useMessages();
  const [quoteInput, setQuoteInput] = useState("");
  const [quoteLoading, setQuoteLoading] = useState(false);
  // the Copy from quote dialog
  const [quoteModal, setQuoteModal] = useState(false);
  const quoteFocus = useFocusOnOpen<InputRef>();
  const [quoteErr, setQuoteErr] = useState("");
  // The server refused because this quote's lines are on both sides already: the next try says to copy them again.
  const [quoteAgain, setQuoteAgain] = useState(false);
  // …or because lines of an earlier copy would be replaced: said first, and the next try is the yes to it (owner's decision of 23 Dec 2026).
  const [quoteReplaces, setQuoteReplaces] = useState<interfaces.QuoteImportReplaces | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  /* Row locking: a filled row turns read-only once left, a double-click opens it again.
     The ids of unlocked rows are kept; every other filled row is locked. */
  const [unlocked, setUnlocked] = useState<Set<string>>(new Set());
  // A billed shipment's buying stays shut (buyLocked) but for its invoice number (D6) and, once that is in, its real
  // cost while the line has none (User Council Q1); its selling rows open as anywhere until invoiced.
  const unlock = (id: string) => setUnlocked((p) => new Set(p).add(id));
  const lock = (id: string) => setUnlocked((p) => {
    const n = new Set(p);
    n.delete(id);
    return n;
  });
  // A row opened with a double-click stays open while its own fields are clicked; a click
  // anywhere else closes it again (its field being left still saves on blur). The pop-ups of its
  // fields (a Select's list, a date picker, a tooltip) are part of the row; so is a dialog. So is the rest of
  // its own table that is no other row - its scrollbar above all, dragged to reach Real Cost on a narrow screen,
  // its head and its totals (User Council).
  useEffect(() => {
    if (!unlocked.size) return;
    const onDown = (e: PointerEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (!el || el.closest(".ant-select-dropdown, .ant-picker-dropdown, .ant-dropdown, .ant-popover, .ant-tooltip, .ant-modal-root, .ant-message")) return;
      const inRow = el.closest("[data-cost-row]")?.getAttribute("data-cost-row");
      // Its own table's scroll box, pressed off any row of its body: the open rows of that table stay open.
      const table = el.closest("tbody > tr") ? null : el.closest("[data-cost-scroll]");
      setUnlocked((p) => {
        const n = new Set([...p].filter((id) => id === inRow || !!table?.querySelector(`[data-cost-row="${id}"]`)));
        return n.size === p.size ? p : n;
      });
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [unlocked.size]);

  // Rows, rates and totals come from the shared hook, so the Quote card on the detail page
  // shows exactly the same figures as this tab.
  const { data, costsLoading, costsUnread, billingCur, fx, rates, ratesLoading, ratesError, buyRows, sellRows, totals: t } = useCostsData(shipment);

  // Rows Trucking writes (a consignment's sell, its trips' buy, …) are kept by Trucking: shown
  // read-only here (plain text, so screen readers and the keyboard reach them), tagged with the
  // consignment or trip they come from and linked to it.
  const truckingRefs = new Map(
    [...(data?.costs ?? []), ...(data?.sellingCosts ?? [])].filter((c) => isTruckingCost(c.sourceTruckingRef)).map((c) => [c.id, c.sourceTruckingRef ?? ""]),
  );
  // Buying rows copied from a quote keep the quote's category, description and estimate, and are
  // not deleted (the server refuses both); the vendor and the real cost stay editable.
  const quoteRefs = new Map((data?.costs ?? []).filter((c) => c.sourceQuoteNumber).map((c) => [c.id, c.sourceQuoteNumber]));
  // Once a quote's lines are in, the estimate is the quote's alone: a line added by hand gets a
  // real cost only, its Estimated cells stay empty and closed (the server refuses an estimate).
  const quotePriced = quoteRefs.size > 0;

  // The quote the Report compares the profit with: the one the costs were last copied from (the
  // shipment's quote reference), else the one its buying lines name, else the one the Sales
  // Reference names. Its profit is the quote's own figure, at its own rates.
  const copiedFrom = (data?.billingSettings?.quoteRef ?? "").trim();
  const shipmentQuote = (shipment.salesNumber ?? "").trim();
  const profitQuoteRef = (isSalesQuoteRef(copiedFrom) ? copiedFrom : null) ?? [...quoteRefs.values()][0] ?? (isSalesQuoteRef(shipmentQuote) ? shipmentQuote : null);
  const profitQuote = useSalesQuoteByRef(profitQuoteRef);
  const profitQuoteData = profitQuote.data?.quote ? asData(profitQuote.data.quote.data) : null;
  // The job's profit against the quote's, in CZK, for the Report's bar.
  const quoteProfitCZK = profitQuoteData ? quoteProfitIn(profitQuoteData, rates, "CZK") : null;
  const vsQuoteCZK = t.hasAny && quoteProfitCZK !== null ? t.profitCZK - quoteProfitCZK : null;
  // Only the trips these rows name are read (a few), not the whole trips list.
  const tripIds = [...new Set([...truckingRefs.values()].flatMap((ref) => {
    const parsed = parseTruckingRef(ref);
    return parsed?.kind === "trip" || parsed?.kind === "trip-charges" ? [parsed.id] : [];
  }))];
  const { consignments: jobConsignments } = useConsignments({ shipmentId: shipment.id }, { enabled: truckingRefs.size > 0 });
  const tripRefs = useTripRefs(tripIds);
  // A master job's share of its own costs (Master Jobs → Costs Breakdown), and the selling row of a
  // share sold on at cost, are read-only here too, tagged with the master job and linked to it, where they change.
  // A master job's cost charged on, taken off the invoice, is sold for nothing: only a manager may (the
  // server refuses anyone else, who asks for the row's deletion instead).
  const { user } = useAuth();
  const mayUntickSplit = isDetailsManager(user?.role ?? "");
  const masterJobRows = new Map([...(data?.costs ?? []), ...(data?.sellingCosts ?? [])].flatMap((c) => (c.sourceMasterJobRef ? [[c.id, c.sourceMasterJobRef]] : [])));
  // What a selling row of a master job's share is compared with: the share's real cost, or else its estimate.
  const soldAtCostOf = (sellingId: string): number | null => {
    const ref = data?.sellingCosts?.find((c) => c.id === sellingId)?.sourceMasterJobRef;
    const share = ref ? data?.costs?.find((c) => c.sourceMasterJobRef === ref) : undefined;
    const amount = share?.realAmount ?? share?.estAmount;
    return amount == null ? null : Number(amount);
  };
  const hasSoldAtCost = (data?.sellingCosts ?? []).some((c) => c.sourceMasterJobRef);
  const sellingRequests = useShipmentSellingAmountRequests(shipment.id, hasSoldAtCost);
  // A manager's answer changes the row: the costs are read again when a waiting request is answered.
  const requestsWaiting = sellingRequests.requests.filter((q) => q.status === "pending").length;
  const lastWaiting = useRef(requestsWaiting);
  useEffect(() => {
    if (requestsWaiting < lastWaiting.current) void queryClient.invalidateQueries({ queryKey: ["invoicing", shipment.id] });
    lastWaiting.current = requestsWaiting;
  }, [requestsWaiting, queryClient, shipment.id]);
  // Trucking's rows and a master job's shares are read-only here: a reorder leaves them where they are
  // (the server refuses to move them), on both sides.
  const ownRow = (r: { id: string }) => !truckingRefs.has(r.id) && !masterJobRows.has(r.id);
  const truckingTagOf = (id: string) =>
    truckingCostTag(truckingRefs.get(id), { consignments: jobConsignments, tripRefs, shipmentId: shipment.id }) ??
    masterJobTagOf(masterJobRows.get(id), shipment, data?.shareMasterJobs);

  // Costs feed the shipment's totals (list rows, the customer's rollups), so those refresh too.
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["shipments"] });
    // …and what is worked out from them elsewhere: the Invoicing queue's counts (to bill, lines
    // invoiced), the invoice preview and the customer's Shipments tab figures
    invalidateInvoicingDerived(queryClient);
    // …and the suppliers' What we owe (received and paid move it), and their Open jobs and last use (a vendor link moves them)
    queryClient.invalidateQueries({ queryKey: ["supplier-costs"] });
    queryClient.invalidateQueries({ queryKey: ["supplier-usage"] });
    return queryClient.invalidateQueries({ queryKey: ["invoicing", shipment.id] });
  };
  // A buying line is matched to its supplier invoice on Finance → Accounts Payable by its number (Council Outlay 9):
  // a change of one books, moves or sends back for approval an invoice there, so those lists refresh too.
  const invalidateBuy = () => {
    queryClient.invalidateQueries({ queryKey: supplierInvoiceKeys.all });
    return invalidate();
  };

  /** A failed write must be shown — it used to be swallowed, and the button seemed to do nothing. */
  const showError = (what: string) => (e: unknown) => {
    const detail = e instanceof NotSent || e instanceof RealCostSaveDropped ? e.message : apiErrorMessage(e);
    console.error(`[CostsTab] ${what}`, e);
    message.error(`${what}: ${detail}`);
  };
  /** A line's save refused as changed meanwhile: the costs are read again, and what was typed is said, as its box shows the line's own value then. */
  const showSaveError = (reload: () => unknown) => (e: unknown, change: object) => {
    const changed = isAPIError(e) && e.code === ErrCode.Aborted;
    const typed = Object.entries(change).filter(([k, v]) => TYPED_PARTS.includes(k) && typeof v === "string" && v.trim());
    showError(`Could not save the change${changed && typed.length ? ` (you typed ${typed.map(([, v]) => `"${v}"`).join(", ")})` : ""}`)(e);
    if (changed) void reload();
  };

  /* ── One write that adds rows at a time ──
     Add, Duplicate, Copy from buying, Copy from quote and Undo add rows the server does not tell apart
     from the ones there (a selling row copied from buying is not checked against its source): a second
     click while one runs would add them twice. Their buttons wait meanwhile; the ref is the lock
     itself, so a second click or Enter is turned away even before the screen shows them waiting. */
  const [addingRow, setAdding] = useState(false);
  // Nor while the shipment's customer is being saved: the billing currency of a new row may move with it.
  const customerSaving = useCustomerSaving(shipment.id);
  const adding = addingRow || customerSaving;
  const addingNow = useRef(false);
  const oneAtATime = async (run: () => Promise<unknown>) => {
    if (addingNow.current || customerSaving) return;
    addingNow.current = true;
    setAdding(true);
    try {
      await run();
    } finally {
      addingNow.current = false;
      setAdding(false);
    }
  };

  /* ── A new line sent twice adds one ──
     The page gives the line its id. Kept until the server has answered: a click after a lost answer ("could not be
     reached") sends the same id, and the server hands back the line it added already (fault 293). */
  const newIds = useRef(new Map<string, string>());
  const addOnce = async <T,>(what: string, rows: readonly { id: string }[], add: (lineId: string) => Promise<T>): Promise<T> => {
    let id = newIds.current.get(what);
    // The line came after all, and is shown: this is another one.
    if (!id || rows.some((r) => r.id === id)) newIds.current.set(what, (id = uuid()));
    try {
      const added = await add(id);
      newIds.current.delete(what);
      return added;
    } catch (e) {
      if (answered(e)) newIds.current.delete(what);
      else void invalidateBuy();
      throw e;
    }
  };

  // Every line save carries it: closing the page while one is on its way is asked about (askWhileSaving).
  const costsWriteKey = [...SHIPMENT_COSTS_WRITE_KEY, shipment.id];
  // The writes that are no line save of their own - Undo, Duplicate, Copy from buying, Copy from quote, and the rows
  // they move aside - run under the same key: a reload in the middle of a copy asked nothing, and lost half of it.
  const costsWrite = useMutation({ mutationKey: costsWriteKey, mutationFn: (run: () => Promise<unknown>) => run() });

  /* ── Buying costs ── */
  // a new row: Qty = 1, currencies of the chosen billing currency - on Real only when the
  // shipment's estimate comes from its quote
  const addBuy = useMutation({
    mutationKey: costsWriteKey,
    mutationFn: () => addOnce("buying", buyRows, async (lineId) => {
      const currency = await billingCurrencyNow(queryClient, shipment.id);
      return api.invoicing.invoicingAddBuyingCost(shipment.id, {
        lineId,
        ...(quotePriced ? {} : { estQty: "1", estCurrency: currency }),
        realQty: "1", realCurrency: currency,
        sortOrder: buyRows.length,
      });
    }),
    onSuccess: (res) => { unlock(res.cost.id); return invalidateBuy(); },
    onError: showError("Could not add the buying cost"),
  });
  const updateBuy = useMutation({
    mutationKey: costsWriteKey,
    mutationFn: async ({ id, ...params }: { id: string } & controllers.UpdateBuyingRequest) =>
      api.invoicing.invoicingUpdateBuyingCost(shipment.id, id, cleanAmounts(params)),
    onSuccess: ({ cost }) => {
      const alsoOn = invoiceAlsoOnText(cost);
      if (alsoOn) message.warning(alsoOn);
      return invalidateBuy();
    },
    onError: showSaveError(() => invalidateBuy()),
  });
  // What each box of a line shows (AmountInput): its save goes on that, not on the row as last loaded.
  const shownBoxes = useRef(new Map<string, string>());
  const showBox = (id: string, field: string) => (drawn: string | null) => {
    if (drawn === null) shownBoxes.current.delete(`${id}.${field}`);
    else shownBoxes.current.set(`${id}.${field}`, drawn);
  };
  const drawnOf = (id: string) => (field: string) => shownBoxes.current.get(`${id}.${field}`);
  /** Saves a buying line's change, told with what the page showed of it; `row` may carry the value a text box was typed over. */
  const saveBuy = (row: BuyingRow, change: controllers.UpdateBuyingRequest) =>
    lineSaves(row.id, shownParts(row, drawnOf(row.id), change, BUY_PARTS), change, (was) => updateBuy.mutateAsync({ id: row.id, ...change, ...(Object.keys(was).length ? { was } : {}) }));
  /** A text box's save (StoredTextInput): why it failed was said by the mutation, and the box is told what to show. */
  const saveText = (saving: Promise<unknown>): Promise<TextAfterSave> => saving.then(() => null, textAfterFailure);
  /** The same where nothing waits for the answer: a refusal was said by the mutation. */
  const saveBuyNow = (row: BuyingRow, change: controllers.UpdateBuyingRequest) => void saveBuy(row, change).catch(() => undefined);
  /** A quantity or an amount that can be read two ways is not saved: said why, and the box keeps it. */
  const holdFigure = (typed: string) => {
    const why = ambiguousFigure(typed);
    if (why) message.error(why);
    return !!why;
  };
  const deleteBuy = useMutation({
    mutationKey: costsWriteKey,
    mutationFn: (id: string) => api.invoicing.invoicingDeleteBuyingCost(shipment.id, id),
    onSuccess: invalidateBuy,
    onError: showError("Could not delete the row"),
  });

  /* ── Selling costs ── */
  // a new row: Qty = 1, the billing currency, ticked for Invoice
  const addSell = useMutation({
    mutationKey: costsWriteKey,
    mutationFn: async (params: controllers.AddSellingRequest = {}) =>
      addOnce("selling", sellRows, async (lineId) => api.invoicing.invoicingAddSellingCost(shipment.id, cleanAmounts({
        lineId, qty: "1", currency: await billingCurrencyNow(queryClient, shipment.id), invoice: true,
        sortOrder: sellRows.length, ...params,
      }))),
    onSuccess: (res) => { unlock(res.sellingCost.id); return invalidate(); },
    onError: showError("Could not add the selling cost"),
  });
  const updateSell = useMutation({
    mutationKey: costsWriteKey,
    mutationFn: async ({ id, ...params }: { id: string } & controllers.UpdateSellingRequest) =>
      api.invoicing.invoicingUpdateSellingCost(shipment.id, id, cleanAmounts(params)),
    onSuccess: invalidate,
    onError: showSaveError(() => invalidate()),
  });
  /** A selling line's change, as saveBuy. */
  const saveSell = (row: SellingRow, change: controllers.UpdateSellingRequest) =>
    lineSaves(row.id, shownParts(row, drawnOf(row.id), change, SELL_PARTS), change, (was) => updateSell.mutateAsync({ id: row.id, ...change, ...(Object.keys(was).length ? { was } : {}) }));
  const saveSellNow = (row: SellingRow, change: controllers.UpdateSellingRequest) => void saveSell(row, change).catch(() => undefined);
  const deleteSell = useMutation({
    mutationKey: costsWriteKey,
    mutationFn: (id: string) => api.invoicing.invoicingDeleteSellingCost(shipment.id, id),
    onSuccess: invalidate,
    onError: showError("Could not delete the row"),
  });

  /* ── Empty table ──
     No row is created by itself: merely opening the tab would write to the database, and
     empty costs would then show up on the Invoicing page too. An empty table has a button
     that adds the first row with one click instead. */

  /* ── Undo as a stack ──
     Several deleted rows are remembered, and each comes back at its ORIGINAL position, as it was: the server
     restores it (a buying row's receipt and payment; a selling row's VAT code, its warehouse charge and when it was
     added, faults 46, 96-98). One not brought back for a lost connection is remembered on. */
  interface UndoEntry { index: number; id: string }
  const undoBuyStack = useRef<UndoEntry[]>([]);
  const undoSellStack = useRef<UndoEntry[]>([]);
  const [undoBuyCount, setUndoBuyCount] = useState(0);
  const [undoSellCount, setUndoSellCount] = useState(0);

  /** an empty row is not worth bringing back */
  const buyRowFilled = (r: BuyingRow) =>
    !!(r.category || r.description || r.vendor || r.estAmount || r.realAmount || r.invoiceNumber);
  const sellRowFilled = (r: SellingRow) => !!(r.category || r.description || r.customer || r.amount);

  /** whether a row is filled — a filled row locks; an amount typed as 0 is filled in */
  const buyLocked = (r: BuyingRow) =>
    billed || (!unlocked.has(r.id) && (!!r.category || amountFilledIn(r.estAmount) || realCounts(r)));
  const sellLocked = (r: SellingRow) =>
    (!unlocked.has(r.id) || !invoicedKnown) && !!(r.category || num(r.amount));

  // Selling rows on an issued invoice (a credited one frees them): the invoice each is on - or the
  // partial credit note that put a negative row on the shipment, which settles it while the invoice stands.
  // Until the list has come, no filled row opens for editing (it may turn out to be invoiced).
  // A list that could not be read does not keep them shut: the card says so, and the rows open,
  // as the server refuses a change to an invoiced row whatever is shown here.
  const { data: invoiceDocs, isError: invoiceDocsFailed } = useInvoiceDocList(shipment.id);
  const invoicedKnown = !!invoiceDocs || invoiceDocsFailed;
  const invoicedBy = new Map<string, InvoiceDoc>();
  for (const doc of billingDocs(invoiceDocs?.invoices ?? [])) {
    for (const line of doc.lines) if (line.sourceSellingCostId) invoicedBy.set(line.sourceSellingCostId, doc);
  }
  // The PDF of the invoice a row is on, shown by its mark in the app's preview.
  const filePreview = useFilePreview();
  // Billed: with an issued invoice what is invoiced stays as it was, and so does the buying, until the
  // invoice is credited (the server refuses it too). Selling rows can still come and change: they go
  // on the next invoice, and each shows it is not on an invoice yet, so the change in profit is seen.
  const billed = (invoiceDocs?.invoices ?? []).some((d) => isOpenInvoice(d) && !onlyCollects(d, data?.sellingCosts ?? []));
  const { standing: splitStanding, isError: splitUnread } = useMasterJobSplitStanding(shipment.masterJobId);
  const splitWarning = splitStandingWarning(shipment.masterJobMczNumber, splitStanding, data && carriesShare(data.costs, shipment.masterJobId));
  const splitNote = splitUnread ? SPLIT_NOT_CHECKED : splitWarning && `${splitWarning}.`;
  const notInvoiced = (r: SellingRow) => notInvoicedMark(r, invoiceDocs?.invoices ?? []);
  // A charge typed by hand that the handling agent's booking, or its own charge, has brought already.
  const buyTwice = typedTwice(buyRows, (r) => ownRow(r) && !buyRows.find((b) => b.id === r.id)?.collectedSellingId);
  const sellTwice = typedTwice(sellRows, (r) => ownRow(r) && !sellRows.find((s) => s.id === r.id)?.sourceCreditNoteId);
  const agentPill = (tag: AgentTag | null, twice = false) =>
    (tag || twice) && (
      <span className="block px-[9px] pb-[3px]">
        {tag && (
          <Pill tone={tag.tone} title={tag.title}>
            {tag.text}
          </Pill>
        )}
        {tag?.note && <span className="block text-[11px] text-slate-500">{tag.note}</span>}
        {twice && (
          <span className="block text-[11px] font-semibold text-amber-700" title="A line that came from the handling agent has the same charge: check that it is not counted twice">
            Same charge as the agent&apos;s line
          </span>
        )}
      </span>
    );
  const notInvoicedPill = (r: SellingRow) => {
    const mark = notInvoiced(r);
    return mark ? (
      <span className="block px-[9px] pb-[3px]">
        <Pill tone="amber" title="On no issued invoice yet: it goes on the next one, and changes the job's profit">{mark}</Pill>
      </span>
    ) : null;
  };

  /** a locked row: fields look like text, a double-click opens them (or Enter on the row; the
   *  fields themselves are read-only and out of the Tab order meanwhile, see `closed`) */
  const lockedField = (locked: boolean) =>
    locked
      ? " !border-transparent !bg-transparent pointer-events-none"
      : "";
  /** What makes a field of a locked row unreachable by the keyboard too: read-only, no Tab stop. */
  const closed = (locked: boolean) => (locked ? { readOnly: true, tabIndex: -1 } : {});
  /** A locked row is one Tab stop: Enter opens it, Enter in one of its fields closes it again. */
  const rowKeys = (id: string, locked: boolean) => ({
    tabIndex: locked ? 0 : undefined,
    onKeyDown: (e: React.KeyboardEvent<HTMLTableRowElement>) => {
      if (e.key !== "Enter") return;
      if (locked) {
        if (e.target !== e.currentTarget) {
          // A billed row's field that stays open (its invoice number, a late invoice's real cost): Enter saves it,
          // as it does in an open row (User Council B3); the row stays as it is.
          if (closesRow(e.target, e.currentTarget) && !(e.target as HTMLInputElement).readOnly) (e.target as HTMLElement).blur();
          return;
        }
        // opened, the row is no Tab stop any more: the focus goes on to its first field
        const row = e.currentTarget;
        unlock(id);
        window.setTimeout(() => row.querySelector<HTMLElement>('input:not([readonly]):not([disabled]):not([tabindex="-1"])')?.focus(), 0);
        return;
      }
      if (!closesRow(e.target, e.currentTarget)) return;
      (e.target as HTMLElement).blur();
      lock(id);
    },
  });

  // Remembered once it is deleted: a row that failed to delete has nothing to bring back. Each
  // delete's own promise, as callbacks handed to mutate run for the last of several deletes only.
  const removeBuy = (row: BuyingRow, index: number) => {
    deleteBuy.mutateAsync(row.id).then(() => {
      if (!buyRowFilled(row)) return;
      // Off a billed shipment it can't be brought back: the server takes no new cost there.
      if (billed) return;
      undoBuyStack.current.push({ index, id: row.id });
      setUndoBuyCount(undoBuyStack.current.length);
    }, () => { /* onError has said why */ });
  };
  const askRemoveBuy = (row: BuyingRow, index: number) => {
    if (!billed) return removeBuy(row, index);
    modal.confirm({
      title: "Delete this expected cost?",
      content: "It was agreed with the agent after the customer was invoiced. Delete it only if the agent will not invoice it: it can't be brought back.",
      okText: "Delete",
      okButtonProps: { danger: true },
      cancelText: "Keep it",
      onOk: () => removeBuy(row, index),
    });
  };

  /**
   * Runs a handler that talks to the API directly (not via a line mutation) and
   * surfaces any failure — otherwise a rejected promise from an onClick just
   * disappears and the button looks like it did nothing. One at a time: each
   * of them adds or moves rows (oneAtATime); under the costs write key (costsWrite).
   */
  const guarded = (what: string, run: () => Promise<void>) => () => {
    oneAtATime(() => costsWrite.mutateAsync(run)).catch(showError(what));
  };

  /** Add buying cost / Add selling cost, one at a time; a refusal is said by the mutation's onError. */
  const [secondBuyClick] = useState(doubleClickGuard);
  const [secondSellClick] = useState(doubleClickGuard);
  const addBuyRow = (e: React.MouseEvent) => {
    if (secondBuyClick(e)) return;
    oneAtATime(() => addBuy.mutateAsync()).catch(() => undefined);
  };
  const addSellRow = (e: React.MouseEvent) => {
    if (secondSellClick(e)) return;
    oneAtATime(() => addSell.mutateAsync({})).catch(() => undefined);
  };

  const undoBuy = async () => {
    const entry = undoBuyStack.current.pop();
    setUndoBuyCount(undoBuyStack.current.length);
    if (!entry) return;
    // back to its original position, the job's own rows around it making room (placeForNewRow)
    const { sortOrder, moves } = placeForNewRow(data?.costs ?? [], entry.index, ownRow);
    try {
      await api.invoicing.invoicingRestoreBuyingCost(shipment.id, entry.id, { sortOrder });
    } catch (e) {
      if (!answered(e)) setUndoBuyCount(undoBuyStack.current.push(entry));
      throw e;
    }
    await Promise.all(moves.map((m) => api.invoicing.invoicingUpdateBuyingCost(shipment.id, m.id, { sortOrder: m.sortOrder })));
    await invalidateBuy();
  };

  // Remembered once it is deleted, as a buying row is: a row the server kept (one on an issued
  // invoice) is not in the way of Undo.
  const removeSell = (row: SellingRow, index: number) => {
    deleteSell.mutateAsync(row.id).then(() => {
      if (!sellRowFilled(row)) return;
      undoSellStack.current.push({ index, id: row.id });
      setUndoSellCount(undoSellStack.current.length);
    }, () => { /* onError has said why */ });
  };

  const undoSell = async () => {
    const entry = undoSellStack.current.pop();
    setUndoSellCount(undoSellStack.current.length);
    if (!entry) return;
    const { sortOrder, moves } = placeForNewRow(data?.sellingCosts ?? [], entry.index, ownRow);
    try {
      await api.invoicing.invoicingRestoreSellingCost(shipment.id, entry.id, { sortOrder });
    } catch (e) {
      if (!answered(e)) setUndoSellCount(undoSellStack.current.push(entry));
      throw e;
    }
    await Promise.all(moves.map((m) => api.invoicing.invoicingUpdateSellingCost(shipment.id, m.id, { sortOrder: m.sortOrder })));
    await invalidate();
  };

  /* ── Duplicate a row ──
     Invoice number and Received are not copied: they belong to one particular invoice.
     A selling copy does not keep the link to its source row: it is a new, independent row. */
  const duplicateBuy = async (r: BuyingRow, index: number) => {
    // right under its row; Trucking's rows and master job shares keep their place (placeForNewRow)
    const { sortOrder, moves } = placeForNewRow(data?.costs ?? [], index + 1, ownRow);
    // the copy is a line added by hand: no estimate of its own once the quote's lines are in
    await addOnce(`copy of ${r.id}`, buyRows, (lineId) => api.invoicing.invoicingAddBuyingCost(shipment.id, {
      lineId,
      category: r.category, description: r.description, vendor: r.vendor,
      // the copy names the same supplier: its link goes with it (Council Review 5, R6)
      ...(r.supplierCustomerId ? { supplierCustomerId: r.supplierCustomerId } : {}),
      ...(quotePriced ? {} : { estQty: r.estQty, estAmount: r.estAmount, estCurrency: r.estCurrency }),
      realQty: r.realQty, realAmount: r.realAmount, realCurrency: r.realCurrency,
      sortOrder,
    }));
    await Promise.all(moves.map((m) => api.invoicing.invoicingUpdateBuyingCost(shipment.id, m.id, { sortOrder: m.sortOrder })));
    await invalidateBuy();
  };

  // A copy of a row on an issued invoice is a new charge, not one more line of the same: it is not
  // ticked for Invoice (or it would go straight onto the next one) and takes no own text from that
  // invoice - it is printed by its Description until it is given one. A VAT code picked by hand goes with every copy.
  const duplicateSell = async (r: SellingRow, index: number, invoiced = false) => {
    const { sortOrder, moves } = placeForNewRow(data?.sellingCosts ?? [], index + 1, ownRow);
    await addOnce(`copy of ${r.id}`, sellRows, (lineId) => api.invoicing.invoicingAddSellingCost(shipment.id, {
      lineId,
      category: r.category, description: r.description,
      ...(invoiced ? { invoice: false } : { customer: r.customer, invoice: r.invoice }),
      qty: r.qty, amount: r.amount, currency: r.currency,
      ...(r.vatCode ? { vatCode: r.vatCode } : {}),
      sortOrder,
    }));
    await Promise.all(moves.map((m) => api.invoicing.invoicingUpdateSellingCost(shipment.id, m.id, { sortOrder: m.sortOrder })));
    await invalidate();
  };

  /* ── A currency change on Estimated is mirrored to Real while Real is empty: a real amount filled in, even 0, keeps its own ── */
  const changeEstCurrency = (r: BuyingRow, currency: string) => {
    const mirror = !realCounts(r);
    saveBuyNow(r, { estCurrency: currency, ...(mirror ? { realCurrency: currency } : {}) });
  };

  /* ── Received follows the invoice number being filled in; it can't be ticked by hand ──
     Clearing the number of a paid line also takes its payment back: that is asked first (K8). */
  /* A billed row's invoice number as typed, until its save is back: its real cost opens with it (billedRealCostOpen),
     so a click on Real Cost right after typing the number is not lost. A real cost saved meanwhile waits for the
     number's save, as the server reads the number from the line. */
  const [typedNumbers, setTypedNumbers] = useState<Map<string, string>>(new Map());
  const setTypedNumber = (id: string, value: string | null) =>
    setTypedNumbers((p) => {
      if (value === null && !p.has(id)) return p;
      const n = new Map(p);
      if (value === null) n.delete(id);
      else n.set(id, value);
      return n;
    });
  const numberSaves = useRef(new Map<string, Promise<unknown>>());
  const afterNumber = (id: string) => numberSaves.current.get(id) ?? Promise.resolve();
  /* A row's real cost saves (Qty, Real Cost, Cur) go one after another, after its number's: an amount typed and its
     currency picked at once otherwise reach the server side by side, and on a billed shipment the second, read before
     the first was written, is refused as changed meanwhile (mock council S1-06) though nobody else typed. Each sends
     all three was-values, read as the line's previous own save left it (realCostQueue, mock test run F1); once one is
     refused as changed meanwhile, the row's saves still waiting are dropped and the costs loaded again. The queue is
     the page's (realCostSaves), not the tab's, which is drawn afresh each time it is opened (review of system-22). */
  /* What each line's Qty and Real Cost boxes show (RealCostInput): a save with none of its own still running goes on
     that, not on the row as last loaded - a real cost loaded while the user typed is refused, not typed over unseen
     (review of system-22). */
  const shownReal = useRef(new Map<string, ShownRealCost>());
  const showReal = (id: string, part: keyof ShownRealCost) => (drawn: string | null) => {
    const shown = { ...shownReal.current.get(id) };
    if (drawn === null) delete shown[part];
    else shown[part] = drawn;
    shownReal.current.set(id, shown);
  };
  const saveRealCost = (r: BuyingRow, change: Pick<controllers.UpdateBuyingRequest, "realQty" | "realAmount" | "realCurrency">) =>
    realCostSaves(r.id, {
      drawn: shownRealCost(r, shownReal.current.get(r.id)),
      after: afterNumber(r.id),
      save: (was) => updateBuy.mutateAsync({ id: r.id, ...change, ...was }).then((res) => res.cost),
      changedMeanwhile: (err) => isAPIError(err) && err.code === ErrCode.Aborted,
      onChanged: () => void invalidateBuy(),
    });
  /** Enter in an amount box goes on to its Cur box, and the row stays open (mock council R4; curBoxAfter). */
  const toCurOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || e.currentTarget.readOnly) return;
    const cur = curBoxAfter<HTMLInputElement>(e.currentTarget);
    if (!cur) return;
    e.preventDefault();
    e.stopPropagation();
    cur.focus();
  };
  const changeInvoiceNumber = (r: BuyingRow, field: HTMLInputElement, base: string) => {
    const value = field.value;
    if (value === r.invoiceNumber) return setTypedNumber(r.id, null);
    // A refused number (a paid supplier invoice's line, …) shows the stored one again; onError says why.
    const save = () => {
      const saving = saveBuy({ ...r, invoiceNumber: base }, { invoiceNumber: value, received: !!value.trim() }).then(
        // Saved, and the line read again with it (updateBuy's onSuccess): its real cost follows the line's number from now on.
        () => setTypedNumbers((p) => typedNumbersAfterSave(p, r.id, value)),
        () => {
          field.value = r.invoiceNumber;
          setTypedNumber(r.id, null);
        },
      );
      numberSaves.current.set(r.id, saving);
      void saving.finally(() => numberSaves.current.get(r.id) === saving && numberSaves.current.delete(r.id));
    };
    if (value.trim() || !r.paidOn) return save();
    modal.confirm({
      title: "Take back the payment?",
      content: `This cost was noted as paid on ${formatDate(r.paidOn)}. Without an invoice number it is no longer received, so the payment is taken back too.`,
      okText: "Clear number and payment",
      okButtonProps: { danger: true },
      cancelText: "Keep them",
      onOk: save,
      onCancel: () => {
        field.value = r.invoiceNumber;
        setTypedNumber(r.id, null);
      },
    });
  };

  /* ── Copy from buying ──
     Always copies Estimated (Qty × Est. Amount in the estimated currency) — Real is never
     used. Rows copied before are skipped (linked by sourceBuyId), and so are a quote's while its
     selling lines are here (pricedByQuote). */
  const copyFromBuying = async () => {
    const already = new Set(sellRows.map((r) => r.sourceBuyId).filter(Boolean));
    const quotePricedIds = new Set(pricedByQuote(data?.costs ?? [], data?.sellingCosts ?? []).map((c) => c.id));
    // A master job's cost charged on reaches selling through its split: a manager may have approved taking it off.
    const copyable = buyRows.filter((r) => !already.has(r.id) && !estimateReplaced(r) && !truckingRefs.has(r.id) && !r.chargedOn && !r.collectedSellingId && (r.category || num(r.estAmount)));
    const rows = copyable.filter((r) => !quotePricedIds.has(r.id));
    const left = leftToQuote(copyable.length - rows.length);
    if (!rows.length) {
      message.info(left ? left : already.size ? "All buying rows are already copied" : "No buying costs to copy");
      return;
    }
    // A single empty row is dropped when copying, so it isn't left over as an extra.
    const onlyEmpty =
      sellRows.length === 1 && !sellRowFilled(sellRows[0]!) ? sellRows[0]! : null;

    const baseOrder = onlyEmpty ? 0 : sellRows.length;
    await Promise.all([
      ...rows.map((r, i) =>
        addOnce(`from ${r.id}`, sellRows, (lineId) => api.invoicing.invoicingAddSellingCost(shipment.id, {
          lineId,
          category: r.category,
          description: r.description,
          qty: r.estQty || "1",
          amount: r.estAmount || "",
          currency: r.estCurrency,
          sourceBuyId: r.id,
          sortOrder: baseOrder + i,
        }))),
      ...(onlyEmpty ? [api.invoicing.invoicingDeleteSellingCost(shipment.id, onlyEmpty.id)] : []),
    ]);
    await invalidate();
    message.success(`Copied ${rows.length} row(s) from buying`);
    if (left) message.info(left);
    // Real is never used: a row with no estimate comes with no amount, and that is said.
    const noAmount = copiedWithoutAmount(rows);
    if (noAmount) message.warning(noAmount);
  };

  /* ── Copy from quote (mockup: openQuoteModal / doQuoteImport) ──
     The reference is typed in a dialog. The quote a shipment was sold from is the one in its
     Sales Number, so the dialog starts with that. */
  const forgetQuoteAnswer = () => {
    setQuoteAgain(false);
    setQuoteReplaces(null);
  };
  const openQuoteModal = () => {
    const salesNumber = (shipment.salesNumber ?? "").trim();
    // Nothing typed the time before is left in it (SH30-1668).
    setQuoteInput(isSalesQuoteRef(salesNumber) ? salesNumber : "");
    setQuoteErr("");
    forgetQuoteAnswer();
    setQuoteModal(true);
  };

  // The server copies the lines of the quote as it is stored - one row per line, each in its own
  // currency - to both sides: its buying lines to buying, its selling lines to selling. A side
  // that holds the quote's lines already is left as it is. One copy at a time: an Enter pressed
  // again while it runs would be refused as copied already, and the try after that would copy again.
  const importQuoteCosts = () => oneAtATime(() => costsWrite.mutateAsync(async () => {
    // The whole reference, variant suffix included: QCZ...-2 is another quote than QCZ...
    const quoteNumber = quoteInput.trim();
    if (!quoteNumber) { setQuoteErr("Enter the quotation reference."); return; }

    setQuoteLoading(true);
    setQuoteErr("");
    try {
      const copied = await api.invoicing.invoicingImportQuote(shipment.id, { quoteNumber, target: "both", force: quoteAgain || undefined, replace: !!quoteReplaces || undefined });
      invalidateBuy();
      const counts = [
        copied.buying ? `${copied.buying} buying` : "",
        copied.selling ? `${copied.selling} selling` : "",
      ].filter(Boolean);
      const kept = copied.alreadyCopied?.length ? ` - its ${copied.alreadyCopied.join(" and ")} costs were here already` : "";
      const lines = copied.buying + copied.selling;
      if (lines) message.success(`Copied ${counts.join(" and ")} cost line${lines === 1 ? "" : "s"} from ${quoteNumber}${kept}`);
      else message.info(`${quoteNumber} has no cost lines`);
      setQuoteModal(false);
    } catch (err) {
      // A quote is copied to a side once; with both sides holding it, copying it again has to be
      // asked for: the dialog stays, says so, and its next try is that request. (A quote not Won
      // is refused for good.)
      // Lines of an earlier copy on a side that gets new ones make way for them: what goes is said first.
      const refused = isAPIError(err) && err.code === ErrCode.FailedPrecondition ? err.details : undefined;
      if (refused?.alreadyCopied === true) setQuoteAgain(true);
      if (refused?.replaces) setQuoteReplaces(refused.replaces as interfaces.QuoteImportReplaces);
      // The server's own sentence: it names the reference that was not found or already copied.
      const reason = apiErrorMessage(err);
      setQuoteErr(sentence(`${reason.charAt(0).toUpperCase()}${reason.slice(1)}`));
    }
    setQuoteLoading(false);
  }));

  /** Currencies on a row (plus the billing currency) that ČNB has no rate for. */
  const missingFor = (...currencies: string[]) =>
    [...new Set([...currencies, billingCur].filter((c) => c && c !== "CZK" && !rates[c]))].join(", ");

  /** A row's total in the billing currency, or a dash that says which rate is missing. */
  const rowTotal = (total: number | null | undefined, ...currencies: string[]) =>
    total == null ? (
      <Tooltip title={`No exchange rate for ${missingFor(...currencies)} — this row is left out of the totals`}>
        <span className="text-amber-700 cursor-help">—</span>
      </Tooltip>
    ) : (
      <span className="block truncate" title={money(total)}>{money(total)}</span>
    );
  // Only the side the row counts needs its rate: its real cost once its amount is filled in, else its estimate.
  const buyRowTotal = (r: BuyingRow) => rowTotal(t.buyRowTotals[r.id], realCounts(r) ? r.realCurrency : r.estCurrency);
  const sellRowTotal = (r: SellingRow) => rowTotal(t.sellRowTotals[r.id], r.currency);

  // No blocking screen: the cards always render. Until the data arrives the tables are
  // empty and a thin progress bar runs at the top.


  return (
    <div>
      {/* An accepted remeasurement: its quantities to check. */}
      <RemeasureCostsNotice shipmentId={shipment.id} />
      {/* A remeasure difference the customer has not been told of yet (Owl Council 2, S5). */}
      <RemeasureNotToldNotice shipmentId={shipment.id} reference={shipment.jobNumber} />
      {/* What the warehouse did for the job that may be charged, to add as selling lines (Owl Council 2, F5). */}
      <ChargesToBillCard shipmentId={shipment.id} />
      {/* A re-weigh beyond the tolerance of the declared weight (Owl Council 2, F4). */}
      <ReweighCostsNotice shipmentId={shipment.id} />
      {billed && (
        <Alert
          className="mb-4"
          type="info"
          showIcon
          icon={<LockOutlined />}
          message="This shipment is billed: what is invoiced is locked"
          description="The rows on the issued invoice and the buying costs stay as they are until the invoice is credited. Selling rows can still be added and changed: they go on the next invoice. A supplier's invoice that comes later can still be booked on its line, here or through Document / Text Reading: fill in its invoice number first, then its real cost on a line that has none yet: its quantity, currency and amount. It can still be put right here until its supplier invoice is approved on Finance → Accounts Payable; then it stays as it is, as the estimate and a real cost from before the billing do. Its payment is noted on Finance → Accounts Payable."
        />
      )}
      {invoiceDocs && !billed && splitNote && (
        <div className={`${WARNING_BANNER} mb-4`}>
          <WarningOutlined className={WARNING_ICON} />
          <span className={WARNING_TEXT}>{splitNote}</span>
        </div>
      )}
      {/* ═══════════ 1. BUYING COSTS ═══════════ */}
      <div className="mb-4">
      <SectionCard
        title="Buying costs"
        bodyClassName="rounded-b-xl overflow-hidden"
        extra={
          <>
            <HeadBtn onClick={guarded("Could not restore the row", undoBuy)} disabled={billed || !undoBuyCount || adding} title="Bring back the last deleted buying cost" ariaLabel="Undo the last deleted buying cost">
              <RollbackOutlined />
              Undo
            </HeadBtn>
            {/* Copies the quote's buying and selling costs both. */}
            <HeadBtn onClick={openQuoteModal} disabled={billed || !!costsUnread}>
              Copy from quote
            </HeadBtn>
            <HeadBtn primary disabled={billed || adding || !!costsUnread} onClick={addBuyRow}><PlusOutlined />Add buying cost</HeadBtn>
          </>
        }
      >
        {invoiceDocsFailed && !invoiceDocs && (
          <div role="status" className="flex items-center gap-2 px-4 py-2 border-b border-slate-100 text-[12px] text-red-600">
            <WarningOutlined />
            Could not check whether the job is billed — on a billed job the server refuses changes to buying costs.
          </div>
        )}
        <div className="overflow-x-auto" data-cost-scroll>
          <table className={`${COST_TABLE} ${BUYING_MIN_W}`}>
            <BuyingCols curFirst={billed} />
            <thead>
              {/* grouped Estimated / Real header */}
              <tr>
                <th colSpan={3} className="border-b border-slate-200" />
                <th colSpan={3} className={`${HEAD} !text-center bg-indigo-50 !text-indigo-700`}>
                  Estimated buying costs
                </th>
                <th colSpan={5} className={`${HEAD} ${SPLIT} !text-center bg-amber-50 !text-amber-700`}>
                  Real buying costs
                </th>
                <th colSpan={2} className={`border-b border-slate-200 ${STICKY_BTNS}`} />
              </tr>
              <tr>
                {/* widths: BUYING_COLS */}
                <th className={HEAD}>Category</th>
                <th className={HEAD}>Description</th>
                <th className={HEAD}>Vendor</th>
                <th className={`${HEAD} !text-center`}>Qty</th>
                <th className={`${HEAD} text-right`}>Est. Amount</th>
                <th className={HEAD}>Cur</th>
                <th className={`${HEAD} ${SPLIT} !text-center`}>Qty</th>
                <RealPair
                  curFirst={billed}
                  amount={<th className={`${HEAD} text-right`}>Real Cost</th>}
                  cur={<th className={HEAD}>Cur</th>}
                />
                <th className={HEAD}>Invoice number</th>
                <th className={`${HEAD} !text-center`} title="Supplier invoice received · paid">Received · Paid</th>
                <th className={`${HEAD} text-right ${STICKY_TOTAL}`}>Total in {billingCur}</th>
                <th className={`${HEAD} ${STICKY_BTNS}`} />
              </tr>
            </thead>
            <tbody>
              {buyRows.map((r, rowIndex) => {
                const truckingTag = truckingTagOf(r.id);
                if (truckingTag) {
                  return (
                    <tr key={r.id} className="bg-indigo-50/40">
                      <td className={CELL}><span className={READ_SELECT}>{r.category ? chargeLabel(r.category) : "—"}</span></td>
                      <td className={CELL}>
                        <span className={READ}>{r.description}</span>
                        <TruckingCostTagLink tag={truckingTag} />
                      </td>
                      <td className={CELL}><span className={READ}>{r.vendor}</span></td>
                      <td className={CELL}><span className={`${READ} text-center`}>{amountInBox(r.estQty)}</span></td>
                      <td className={CELL}><span className={`${READ} text-right tabular-nums`}>{amountInBox(r.estAmount)}</span></td>
                      <td className={CELL}><span className={READ_SELECT}>{r.estCurrency}</span></td>
                      <td className={`${CELL} ${SPLIT}`}><span className={`${READ} text-center`}>{amountInBox(r.realQty)}</span></td>
                      <RealPair
                        curFirst={billed}
                        amount={
                          <td className={`${CELL} ${t.buyRowOver[r.id] ? "bg-red-100" : t.buyRowUnder[r.id] ? "bg-emerald-100" : ""}`}>
                            <span className={`${READ} text-right tabular-nums`}>{amountInBox(r.realAmount)}</span>
                          </td>
                        }
                        cur={<td className={CELL}><span className={READ_SELECT}>{r.realCurrency}</span></td>}
                      />
                      <td className={CELL}><span className={READ}>{r.invoiceNumber}</span></td>
                      <td className={`${CELL} text-center`}>
                        <span className="inline-flex items-center gap-1.5">
                          <Checkbox checked={r.received} disabled aria-label="Supplier invoice received" />
                          {r.supplierInvoiceId ? (
                            <CostPaidCell received={r.received} paidOn={r.paidOn} paidBy={r.paidBy} paidAt={r.paidAt} supplierInvoiceId={r.supplierInvoiceId} />
                          ) : (
                            <Tooltip title={r.paidOn ? `Paid on ${formatDate(r.paidOn)}${r.paidBy ? ` · ${r.paidBy}` : ""}` : undefined}>
                              <span>
                                <Checkbox checked={!!r.paidOn} disabled aria-label={r.paidOn ? `Paid on ${formatDate(r.paidOn)}` : "Supplier invoice paid"} />
                              </span>
                            </Tooltip>
                          )}
                        </span>
                        {r.supplierInvoiceId && <ApInvoiceLink id={r.supplierInvoiceId} />}
                      </td>
                      <td className={`${CELL} text-right text-[13px] font-semibold tabular-nums text-slate-900 ${STICKY_TOTAL} ${TRUCKING_SOLID}`}>{buyRowTotal(r)}</td>
                      <td className={`${CELL} ${STICKY_BTNS} ${TRUCKING_SOLID}`} />
                    </tr>
                  );
                }
                const locked = buyLocked(r);
                const fromQuote = quoteRefs.get(r.id);
                const replaced = estimateReplaced(r);
                // the quote's fields look like text and do not open, whatever the rest of the row does
                // Money owed on to the agent follows its line under Selling: only the agent's invoice (real cost, number) is entered here.
                const owed = !!r.collectedSellingId;
                const fixed = lockedField(locked || !!fromQuote || owed);
                // the Estimated cells: the quote's on its lines, and nobody's on a line added by hand -
                // one typed before the quote's lines came stays open until its amount is cleared, which
                // takes its Qty with it (SHP-1102): a Qty left behind kept the cells open, and the server
                // refuses any estimate on such a line
                const estClosed = !!fromQuote || owed || manualEstimateClosed(quotePriced, r.estAmount);
                const handClosed = estClosed && !fromQuote && !owed;
                const est = lockedField(locked || estClosed);
                // A line of a supplier invoice marked paid stays as paid: its real cost, number and vendor are
                // refused until the payment is taken back on Finance → Accounts Payable (Council Outlay 9, D11).
                const invoicePaid = !!r.supplierInvoiceId && !!r.paidOn;
                const realLocked = locked || invoicePaid;
                // On a billed shipment the invoice number stays open (D6): a supplier's invoice that comes after
                // the billing is booked on the line it bills, and Received follows it as anywhere. Its real cost
                // opens with the number while the line has none, so the invoice reaches Accounts Payable with its
                // amount (User Council Q1), and stays open until that supplier invoice is approved (mock council M1);
                // a real cost from before the billing, the vendor and the estimate stay as billed.
                const numberLocked = billed ? invoicePaid : realLocked;
                const realCostLocked = billed ? !billedRealCostOpen(r, invoicePaid, typedNumbers.get(r.id)) : realLocked;
                const real = lockedField(realLocked);
                const realCost = lockedField(realCostLocked);
                // Why the row is as it is; its Real Cost cell says it too, beside its own mark (N3).
                const rowTitle = billed
                  ? `Billed: the buying costs stay as they are until the invoice is credited${invoicePaid ? ". Its supplier invoice is marked paid too: the real cost, invoice number and vendor also need the payment taken back on Finance → Accounts Payable" : " - a supplier's invoice number can still be filled in, and with it its real cost while the line has none, until that supplier invoice is approved"}`
                  : invoicePaid
                    ? "On a supplier invoice marked paid: its real cost, invoice number and vendor stay as paid until the payment is taken back on Finance → Accounts Payable"
                    : locked ? "Double-click to edit" : undefined;
                return (
                <tr
                  key={r.id}
                  className={`hover:bg-slate-50/60 ${locked && !billed ? `cursor-pointer ${ROW_FOCUS}` : ""}`}
                  title={rowTitle}
                  data-cost-row={r.id}
                  onDoubleClick={() => unlock(r.id)}
                  {...rowKeys(r.id, locked)}
                >
                  <td className={CELL}>
                    <SearchSelect
                      value={r.category || undefined}
                      placeholder="—"
                      variant="borderless"
                      className={`${CATEGORY_SELECT}${locked || fromQuote || owed ? ` ${CATEGORY_SELECT_LOCKED}` : ""}`}
                      options={ownDirectionFirst(chargeOptions(r.category, shipment.freightMode), shipment.tradeDirection)}
                      optionFilterProp="label"
                      popupMatchSelectWidth={380}
                      open={locked || fromQuote || owed ? false : undefined}
                      tabIndex={locked || fromQuote || owed ? -1 : undefined}
                      onChange={(v) => saveBuyNow(r, { category: v })}
                    />
                  </td>
                  <td className={CELL}>
                    <StoredTextInput
                      className={`${FIELD}${fixed}`}
                      {...closed(locked || !!fromQuote || owed)}
                      stored={r.description}
                      aria-label="Description"
                      onLeave={(field, base) => (field.value === base ? undefined : saveText(saveBuy({ ...r, description: base }, { description: field.value })))}
                    />
                    {agentPill(buyTagOf(r), buyTwice.has(r.id))}
                    {/* A quote's estimate the master job has brought at its real cost stays to be seen (Council Outlay 17, D3). */}
                    {replaced && (
                      <span className="block px-[11px] pb-1 text-[11px] leading-4 text-slate-500" title="The master job's split has brought the real cost of this charge. The quote's estimate stays here to compare with and is left out of the cost and the profit.">
                        Not counted: the real cost came with the master job
                      </span>
                    )}
                  </td>
                  <td className={CELL}>
                    <VendorCell row={r} locked={realLocked || owed} paid={invoicePaid} className={owed ? fixed : real} onSave={(change, onFailed) => void saveBuy(r, change).catch(onFailed)} />
                  </td>
                  {/* Estimated */}
                  <td className={CELL}>
                    <AmountInput
                      // drawn again once the line's estimate closes, so a Qty taken off with the amount is not still shown
                      key={handClosed ? "closed" : "open"}
                      className={`${FIELD} text-center${est}`}
                      {...closed(locked || estClosed)}
                      stored={handClosed ? "" : r.estQty}
                      inputMode="decimal"
                      onKeyDown={onlyNumbers}
                      onShown={showBox(r.id, "estQty")}
                      onHold={holdFigure}
                      onSave={(estQty) => saveBuy(r, { estQty })}
                    />
                  </td>
                  <td className={CELL}>
                    <AmountInput
                      className={`${FIELD} text-right${est}`}
                      {...closed(locked || estClosed)}
                      stored={r.estAmount}
                      title={wholeAmount(r.estAmount)}
                      inputMode="decimal"
                      aria-label="Est. Amount"
                      onKeyDown={(e) => { onlyNumbers(e); toCurOnEnter(e); }}
                      onShown={showBox(r.id, "estAmount")}
                      onHold={holdFigure}
                      onSave={(estAmount) => saveBuy(r, { estAmount, ...(!fromQuote && clearsHandEstimate(quotePriced, estAmount) ? { estQty: "" } : {}) })}
                    />
                  </td>
                  <td className={CELL}>
                    {estClosed ? (
                      <span className="block px-[11px] text-[13px] text-slate-900">{fromQuote || owed || num(r.estAmount) ? r.estCurrency : ""}</span>
                    ) : (
                      <CurrencyPicker locked={locked} value={r.estCurrency} onChange={(v) => changeEstCurrency(r, v)} />
                    )}
                  </td>
                  {/* Real. Each save sends the whole real cost it was typed on (saveRealCost): on a billed job one typed over
                      someone else's newer real cost is refused instead of overwriting it (mock test run F1). Its boxes
                      follow the line as it is loaded again, and say what they show (RealCostInput, review of system-22). */}
                  <td className={`${CELL} ${SPLIT}`}>
                    <RealCostInput
                      className={`${FIELD} text-center${realCost}`}
                      {...closed(realCostLocked)}
                      stored={r.realQty}
                      inputMode="decimal"
                      onKeyDown={onlyNumbers}
                      onShown={showReal(r.id, "realQty")}
                      onHold={holdFigure}
                      onSave={(realQty) => saveRealCost(r, { realQty })}
                    />
                  </td>
                  <RealPair
                    curFirst={billed}
                    amount={
                      <td
                        className={`${CELL} ${
                          t.buyRowOver[r.id] ? "bg-red-100" : t.buyRowUnder[r.id] ? "bg-emerald-100" : ""
                        }`}
                        title={
                          [
                            // An amount longer than its box is read in full on hover.
                            wholeAmount(r.realAmount),
                            t.buyRowOver[r.id] ? "Real Cost is higher than Estimated" : t.buyRowUnder[r.id] ? "Real Cost is lower than Estimated" : "",
                            realCostLocked ? rowTitle : "",
                          ].filter(Boolean).join(". ") || undefined
                        }
                      >
                        <RealCostInput
                          className={`${FIELD} text-right${realCost} ${t.buyRowUnder[r.id] ? "!text-emerald-700 font-bold" : ""}`}
                          {...closed(realCostLocked)}
                          stored={r.realAmount}
                          inputMode="decimal"
                          aria-label="Real Cost"
                          onKeyDown={(e) => { onlyNumbers(e); if (!billed) toCurOnEnter(e); }}
                          onShown={showReal(r.id, "realAmount")}
                          onHold={holdFigure}
                          onSave={(realAmount) => saveRealCost(r, { realAmount })}
                        />
                      </td>
                    }
                    cur={
                      <td className={CELL}>
                        <CurrencyPicker
                          locked={realCostLocked}
                          value={r.realCurrency}
                          ariaLabel="Real cost currency"
                          onChange={(v) => void saveRealCost(r, { realCurrency: v }).catch(() => undefined)}
                        />
                      </td>
                    }
                  />
                  <td className={CELL}>
                    <StoredTextInput
                      className={`${FIELD}${lockedField(numberLocked)}`}
                      {...closed(numberLocked)}
                      stored={r.invoiceNumber}
                      aria-label="Invoice number"
                      onChange={billed ? (e) => setTypedNumber(r.id, e.target.value) : undefined}
                      onLeave={(field, base) => changeInvoiceNumber(r, field, base)}
                    />
                  </td>
                  <td className={`${CELL} text-center`}>
                    <span className="inline-flex items-center gap-1.5">
                      <Tooltip title={`Received is ticked automatically once the invoice number is filled in${r.receivedAt ? ` (${formatDate(businessDayOf(r.receivedAt))})` : ""}`}>
                        <span>
                          <Checkbox checked={r.received} disabled tabIndex={-1} />
                        </span>
                      </Tooltip>
                      {/* Paid is noted on Finance → Accounts Payable; shown here. */}
                      <CostPaidCell
                        received={r.received}
                        paidOn={r.paidOn}
                        paidBy={r.paidBy}
                        paidAt={r.paidAt}
                        supplierInvoiceId={r.supplierInvoiceId}
                        onTakeBack={() => updateBuy.mutate({ id: r.id, paidOn: "" })}
                      />
                    </span>
                    {r.supplierInvoiceId && <ApInvoiceLink id={r.supplierInvoiceId} />}
                  </td>
                  <td className={`${CELL} text-right text-[13px] font-semibold tabular-nums ${replaced ? "text-slate-400 line-through" : "text-slate-900"} ${STICKY_TOTAL}`}>{buyRowTotal(r)}</td>
                  <td className={`${CELL} text-center whitespace-nowrap ${STICKY_BTNS}`}>
                    <Tooltip title="Duplicate row">
                      <button
                        onClick={guarded("Could not duplicate the row", () => duplicateBuy(r, rowIndex))}
                        disabled={billed || adding || owed}
                        aria-label="Duplicate buying cost row"
                        className={ROW_BTN}
                      >
                        <CopyOutlined />
                      </button>
                    </Tooltip>
                    {fromQuote ? (
                      <Tooltip title={`Copied from ${fromQuote}: category, description and estimate stay as the quote has them, and the row can't be deleted`}>
                        <span
                          role="img"
                          aria-label={`Copied from ${fromQuote}, estimate fixed`}
                          className="w-7 h-7 rounded-md place-items-center text-slate-400 inline-grid align-middle"
                        >
                          <LockOutlined />
                        </span>
                      </Tooltip>
                    ) : (
                      <Tooltip title="Delete row">
                        <button
                          onClick={() => askRemoveBuy(r, rowIndex)}
                          // it goes with its line under Selling; left behind by one, it can be deleted
                          disabled={(billed && !billedDeleteOpen(r, mayUntickSplit)) || (owed && sellRows.some((s) => s.id === r.collectedSellingId))}
                          aria-label="Delete buying cost row"
                          className={ROW_DELETE_BTN}
                        >
                          <DeleteOutlined />
                        </button>
                      </Tooltip>
                    )}
                  </td>
                </tr>
                );
              })}
              {/* While the costs are on their way, not "No buying costs yet" (user council x2). */}
              {!buyRows.length && costsLoading && (
                <tr>
                  <td colSpan={13} className={`px-4 py-8 text-center ${HINT}`}>
                    Loading costs…
                  </td>
                </tr>
              )}
              {costsUnread && (
                <tr>
                  <td colSpan={13} className="px-4 py-8 text-center">
                    <LoadFailed what="the costs" error={costsUnread.error} onRetry={costsUnread.retry} />
                  </td>
                </tr>
              )}
              {!buyRows.length && !costsLoading && !costsUnread && (
                <tr>
                  <td colSpan={13} className="px-4 py-8 text-center">
                    <button
                      onClick={addBuyRow}
                      disabled={billed || adding}
                      className={ADD_FIRST_BTN}
                    >
                      No buying costs yet — add the first one
                    </button>
                  </td>
                </tr>
              )}
            </tbody>
            {/* totals: under Est. Amount and Real Cost, the currency always under the Cur column */}
            <tfoot>
              <tr className="bg-slate-50">
                <td className={FOOT_LABEL} colSpan={4}>
                  Total buying
                </td>
                <td className={FOOT}>
                  {costsUnread ? <span className={EMPTY}>—</span> : money(t.estTotal)}
                  {/* All that was estimated, to compare with: also a quote's estimate the master job's cost replaced, struck through above. */}
                  {!costsUnread && buyRows.some(estimateReplaced) && <span className="block text-[11px] font-normal leading-4 text-slate-500">incl. the one not counted</span>}
                </td>
                <td className={FOOT_UNIT}>{billingCur}</td>
                <td className={`${SPLIT} ${FOOT_LINE}`} />
                <RealPair
                  curFirst={billed}
                  amount={
                    <td className={FOOT}>
                      {t.hasReal ? <span className="block truncate" title={money(t.realStrictTotal)}>{money(t.realStrictTotal)}</span> : <span className={EMPTY}>—</span>}
                    </td>
                  }
                  cur={<td className={FOOT_UNIT}>{t.hasReal ? billingCur : ""}</td>}
                />
                <td colSpan={2} className={FOOT_LINE} />
                <td colSpan={2} className={`${FOOT_LINE} ${STICKY_BTNS} !bg-slate-50`} />
              </tr>
            </tfoot>
          </table>
        </div>
      </SectionCard>
      </div>

      {/* ═══════════ 2. SELLING COSTS ═══════════ */}
      <div className="mb-4">
      <SectionCard
        title="Selling costs"
        bodyClassName="rounded-b-xl overflow-hidden"
        extra={
          <>
            <HeadBtn onClick={guarded("Could not restore the row", undoSell)} disabled={!undoSellCount || adding} title="Bring back the last deleted selling cost" ariaLabel="Undo the last deleted selling cost">
              <RollbackOutlined />
              Undo
            </HeadBtn>
            <HeadBtn onClick={guarded("Could not copy from buying", copyFromBuying)} disabled={adding || !!costsUnread}>Copy from buying</HeadBtn>
            <HeadBtn primary disabled={adding || !!costsUnread} onClick={addSellRow}><PlusOutlined />Add selling cost</HeadBtn>
          </>
        }
      >
        {invoiceDocsFailed && !invoiceDocs && (
          <div role="status" className="flex items-center gap-2 px-4 py-2 border-b border-slate-100 text-[12px] text-red-600">
            <WarningOutlined />
            Could not check which rows are invoiced — the server still refuses changes to invoiced rows.
          </div>
        )}
        <div className="overflow-x-auto" data-cost-scroll>
          <table className={`${COST_TABLE} min-w-[1080px]`}>
            <SellingCols />
            <thead>
              <tr>
                {/* widths: SELLING_COLS */}
                <th className={`${HEAD} !text-center`} title="Include in the billing calculation sheet">Invoice</th>
                {/* each head starts (or ends) where its column's text does: a Select's 12px, an input's 9px */}
                <th className={`${HEAD} !pl-[18px]`}>Category</th>
                {/* what the invoice line prints: the row's own text (set in Issue invoice), else its Description, else the category */}
                <th className={`${HEAD} !pl-[15px]`} title="Printed on the invoice line: the row's Description, or a text of its own set in Issue invoice">Invoice text</th>
                <th className={`${HEAD} !text-center`}>Qty</th>
                <th className={`${HEAD} !text-right !pr-[15px]`}>Amount</th>
                <th className={`${HEAD} !pl-[18px]`}>Cur</th>
                <th className={`${HEAD} !text-right`}>Total in {billingCur}</th>
                <th className={HEAD} />
              </tr>
            </thead>
            <tbody>
              {sellRows.map((r, rowIndex) => {
                const truckingTag = truckingTagOf(r.id);
                // On an issued invoice: read-only (the server refuses changes too) and tinted green.
                const invoicedOn = invoicedBy.get(r.id);
                if (truckingTag || invoicedOn) {
                  return (
                    <tr key={r.id} className={invoicedOn ? "bg-emerald-50/70" : "bg-indigo-50/40"}>
                      <td className={`${CELL} text-center`}>
                        {/* A cost sold on from a master job is billed as the shipment decides: on the invoice or not. */}
                        {masterJobRows.has(r.id) && !invoicedOn ? (
                          <Tooltip title={r.invoice && !mayUntickSplit ? "Only a manager takes it off the invoice — ask for the row's deletion instead" : undefined}>
                            <Checkbox
                              aria-label="Include in the invoice"
                              checked={r.invoice}
                              disabled={r.invoice && !mayUntickSplit}
                              onChange={(e) => updateSell.mutate({ id: r.id, invoice: e.target.checked })}
                            />
                          </Tooltip>
                        ) : (
                          <Checkbox checked={r.invoice} disabled aria-label="Include in the invoice" />
                        )}
                      </td>
                      <td className={CELL}><span className={READ_SELECT}>{r.category ? chargeLabel(r.category) : "—"}</span></td>
                      <td className={CELL}>
                        {/* what the invoice line printed (an invoiced row) or prints */}
                        <span className={READ}>
                          {invoicedOn?.lines.find((l) => l.sourceSellingCostId === r.id)?.description ?? printedText(r)}
                        </span>
                        {/* a partial credit note's negative row: what it took off the charge (its description names it) */}
                        {r.sourceCreditNoteId ? (
                          <span className={OWN_TEXT_HINT}>{r.description || "Credited on a credit note"}</span>
                        ) : (
                          r.customer.trim() && <span className={OWN_TEXT_HINT}>Own text from Issue invoice</span>
                        )}
                        {truckingTag && <TruckingCostTagLink tag={truckingTag} />}
                        {agentPill(sellTagOf(r))}
                        {!invoicedOn && notInvoicedPill(r)}
                      </td>
                      <td className={CELL}><span className={`${READ} text-center`}>{amountInBox(r.qty)}</span></td>
                      <td className={CELL}>
                        {/* A cost sold on from a master job: its number is the one thing that changes here. */}
                        {masterJobRows.has(r.id) && !invoicedOn ? (
                          <SoldAtCostAmount
                            amount={r.amount}
                            currency={r.currency}
                            cost={soldAtCostOf(r.id)}
                            request={sellingRequests.requests.find((q) => q.sellingCostId === r.id && q.status !== "withdrawn")}
                            onChange={async (amount, reason) => (await sellingRequests.change.mutateAsync({ sellingId: r.id, amount, reason, was: { amount: r.amount || "0", currency: r.currency } })).outcome}
                            onWithdraw={(id) => sellingRequests.withdraw.mutateAsync(id)}
                            onDone={invalidate}
                          />
                        ) : (
                          <span className={`${READ} text-right tabular-nums`}>{amountInBox(r.amount)}</span>
                        )}
                      </td>
                      <td className={CELL}><span className={READ_SELECT}>{r.currency}</span></td>
                      <td className={`${CELL} text-right text-[13px] font-semibold tabular-nums ${r.invoice ? "text-slate-900" : "text-slate-400 line-through"}`}>{sellRowTotal(r)}</td>
                      <td className={`${CELL} text-center whitespace-nowrap`}>
                        {/* Duplicate, then the invoice mark: in the places an open row has Duplicate and Delete.
                            A copy is a new row, not on the invoice and not ticked for it: it can be changed and invoiced. */}
                        {invoicedOn && (truckingTag || r.collect ? (
                          <span aria-hidden className="inline-block w-7" />
                        ) : (
                          <Tooltip title="Duplicate row">
                            <button
                              onClick={guarded("Could not duplicate the row", () => duplicateSell(r, rowIndex, true))}
                              disabled={adding}
                              aria-label="Duplicate selling cost row"
                              className={ROW_BTN}
                            >
                              <CopyOutlined />
                            </button>
                          </Tooltip>
                        ))}
                        {masterJobRows.has(r.id) && !invoicedOn && (
                          <SoldAtCostRemove
                            amount={r.amount}
                            currency={r.currency}
                            waiting={sellingRequests.requests.some((q) => q.sellingCostId === r.id && q.status === "pending")}
                            gone={soldAtCostOf(r.id) === null}
                            className={ROW_DELETE_BTN}
                            onAsk={(reason) => sellingRequests.askRemoval.mutateAsync({ sellingId: r.id, reason })}
                          />
                        )}
                        {invoicedOn && (
                          <InvoicedMark doc={invoicedOn} shipmentId={shipment.id} onShow={() => void filePreview.open(invoicePdfSource(invoicedOn))} />
                        )}
                      </td>
                    </tr>
                  );
                }
                const locked = sellLocked(r);
                const fld = lockedField(locked);
                return (
                <tr
                  key={r.id}
                  className={`hover:bg-slate-50/60 ${locked ? `cursor-pointer ${ROW_FOCUS}` : ""}`}
                  title={locked ? "Double-click to edit" : undefined}
                  data-cost-row={r.id}
                  onDoubleClick={() => unlock(r.id)}
                  {...rowKeys(r.id, locked)}
                >
                  <td className={`${CELL} text-center`}>
                    <Checkbox
                      aria-label="Include in the invoice"
                      checked={r.invoice}
                      onChange={(e) => updateSell.mutate({ id: r.id, invoice: e.target.checked })}
                    />
                  </td>
                  <td className={CELL}>
                    <SearchSelect
                      value={r.category || undefined}
                      placeholder="—"
                      variant="borderless"
                      className={`${CATEGORY_SELECT}${locked ? ` ${CATEGORY_SELECT_LOCKED}` : ""}`}
                      options={ownDirectionFirst(chargeOptions(r.category, shipment.freightMode), shipment.tradeDirection)}
                      optionFilterProp="label"
                      popupMatchSelectWidth={380}
                      open={locked ? false : undefined}
                      tabIndex={locked ? -1 : undefined}
                      onChange={(v) => saveSellNow(r, { category: v })}
                    />
                  </td>
                  <td className={CELL}>
                    {r.customer.trim() ? (
                      // A text of its own, set in Issue invoice, is what the line prints: shown here, with
                      // a way back to the Description (which it hides meanwhile).
                      <div className="flex items-start gap-1">
                        <div className="min-w-0 flex-1">
                          <span className={`${READ} !min-h-0 !pb-0 break-words`}>{r.customer}</span>
                          <span className={OWN_TEXT_HINT}>Own text from Issue invoice</span>
                        </div>
                        <Tooltip title={`Clear the own text: the line prints ${r.description.trim() ? `the Description ("${r.description.trim()}")` : "the category"} again`}>
                          <button
                            type="button"
                            onClick={() => updateSell.mutate({ id: r.id, customer: "" })}
                            aria-label="Clear the own invoice text"
                            className={ROW_BTN}
                          >
                            <CloseOutlined />
                          </button>
                        </Tooltip>
                      </div>
                    ) : (
                      <StoredTextInput
                        className={`${FIELD}${fld}`}
                        {...closed(locked)}
                        stored={r.description}
                        placeholder={r.category ? chargeLabel(r.category) : undefined}
                        aria-label="Invoice text"
                        onLeave={(field, base) => (field.value === base ? undefined : saveText(saveSell({ ...r, description: base }, { description: field.value })))}
                      />
                    )}
                    {agentPill(sellTagOf(r), sellTwice.has(r.id))}
                    {notInvoicedPill(r)}
                  </td>
                  <td className={CELL}>
                    <AmountInput
                      className={`${FIELD} text-center${fld}`}
                      {...closed(locked)}
                      stored={r.qty}
                      inputMode="decimal"
                      onKeyDown={onlyNumbers}
                      onShown={showBox(r.id, "qty")}
                      onHold={holdFigure}
                      onSave={(qty) => saveSell(r, { qty })}
                    />
                  </td>
                  <td className={CELL}>
                    <AmountInput
                      className={`${FIELD} text-right${fld}`}
                      {...closed(locked)}
                      stored={r.amount}
                      title={wholeAmount(r.amount)}
                      inputMode="decimal"
                      onKeyDown={onlyNumbers}
                      onShown={showBox(r.id, "amount")}
                      onHold={holdFigure}
                      onSave={(amount) => saveSell(r, { amount })}
                    />
                  </td>
                  <td className={CELL}>
                    <CurrencyPicker locked={locked} value={r.currency} onChange={(v) => saveSellNow(r, { currency: v })} />
                  </td>
                  <td className={`${CELL} text-right text-[13px] font-semibold tabular-nums ${r.invoice ? "text-slate-900" : "text-slate-400 line-through"}`}>{sellRowTotal(r)}</td>
                  <td className={`${CELL} text-center whitespace-nowrap`}>
                    <Tooltip title="Duplicate row">
                      <button
                        onClick={guarded("Could not duplicate the row", () => duplicateSell(r, rowIndex))}
                        disabled={adding || !!r.collect}
                        aria-label="Duplicate selling cost row"
                        className={ROW_BTN}
                      >
                        <CopyOutlined />
                      </button>
                    </Tooltip>
                    <Tooltip title="Delete row">
                      <button
                        onClick={() => removeSell(r, rowIndex)}
                        aria-label="Delete selling cost row"
                        className={ROW_DELETE_BTN}
                      >
                        <DeleteOutlined />
                      </button>
                    </Tooltip>
                  </td>
                </tr>
                );
              })}
              {!sellRows.length && costsLoading && (
                <tr>
                  <td colSpan={8} className={`px-4 py-8 text-center ${HINT}`}>
                    Loading costs…
                  </td>
                </tr>
              )}
              {costsUnread && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center">
                    <LoadFailed what="the costs" error={costsUnread.error} onRetry={costsUnread.retry} />
                  </td>
                </tr>
              )}
              {!sellRows.length && !costsLoading && !costsUnread && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center">
                    <button
                      onClick={addSellRow}
                      disabled={adding}
                      className={ADD_FIRST_BTN}
                    >
                      No selling costs yet — add the first one
                    </button>
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr className="bg-slate-50">
                <td className={FOOT_LABEL} colSpan={6}>
                  Total selling
                  {/* Only rows ticked for invoicing count towards the total and the profit. */}
                  {t.sellNotInvoicedCount > 0 && (
                    <span className={`ml-2 ${HINT} font-normal normal-case tracking-normal`}>
                      ({t.sellNotInvoicedCount} row{t.sellNotInvoicedCount === 1 ? "" : "s"} not
                      ticked for Invoice — {money(t.sellNotInvoicedTotal)} {billingCur} excluded
                      {t.sellNotInvoicedTotal > 0 && "; the shipment stays Not Invoiced until every row with an amount is on an invoice"})
                    </span>
                  )}
                </td>
                {/* under the rows' totals, in the same currency, as Total buying above */}
                <td className={FOOT}>
                  {costsUnread ? <span className={EMPTY}>—</span> : money(t.sellTotal)}
                  {billingCur !== "CZK" && <div className={`${HINT} font-normal`}>{money(t.sellTotalCZK)} CZK</div>}
                </td>
                <td className={FOOT_UNIT}>{billingCur}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </SectionCard>
      </div>

      {/* ═══════════ 3. RATES ═══════════
          The ČNB rate of the job's tax date: ATA for imports, ATD for exports; provisional by
          ETA / ETD until then; a Domestic or Road Department job goes by its delivery. The server (fx service) picks it; this only shows it. */}
      <div className={`${CARD} flex items-center gap-4 flex-wrap px-4 py-3 mb-4`}>
        <span className={LABEL_TEXT}>
          ČNB rate
        </span>

        {/* three rates side by side: EUR / CZK / USD; below one another on a phone */}
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {([
            ["EUR", rates.EUR],
            ["CZK", 1],
            ["USD", rates.USD],
          ] as [string, number | undefined][]).map(([code, value]) => (
            <span
              key={code}
              className="inline-flex items-center gap-2 border border-slate-200 rounded-lg px-3 h-8 bg-white"
            >
              <span className="text-[12px] font-bold text-slate-500">{code}</span>
              <span className="text-[13px] font-semibold text-slate-900 tabular-nums">
                {value ? value.toFixed(3) : <span className={EMPTY}>—</span>}
              </span>
            </span>
          ))}
        </div>

        {/* state: locked at ATA / ATD, or provisional */}
        {fx && (
          fx.ratesMissing ? (
            <Tooltip title="The ČNB fixing of the job's tax date should be stored but isn't (the import failed). The job can't lock until it is imported.">
              <Pill tone="red">Rate missing</Pill>
            </Tooltip>
          ) : fx.status === "locked" ? (
            <Tooltip title={`Locked ${formatDateTime(fx.lockedAt)}${fx.previousRateDate ? ` · re-locked from ${formatDate(fx.previousRateDate)} after ${basisWords(fx.basis)} changed` : ""}`}>
              <Pill tone="slate">Locked</Pill>
            </Tooltip>
          ) : (
            <Pill tone="amber">Provisional</Pill>
          )
        )}

        {/* where the rate comes from */}
        <span className="text-[13px] text-slate-500">
          {ratesLoading ? (
            "Loading rates…"
          ) : ratesError || !fx ? (
            <span className="text-amber-700 font-semibold">Could not load the ČNB rates</span>
          ) : fx.ratesMissing ? (
            <span className="text-red-600 font-semibold">
              ČNB rate for {formatDate(fx.rateDate)} not imported — <Link href="/exchange" className={LINK}>sync it in Exchange</Link>
            </span>
          ) : fx.rates.length === 0 ? (
            <span className="text-amber-700 font-semibold">
              No ČNB rates stored — <Link href="/exchange" className={LINK}>check Exchange</Link>
            </span>
          ) : fx.status === "locked" ? (
            <>ČNB {formatDate(fx.rates.find((r) => r.currency === "EUR")?.fixingDate ?? fx.rateDate)} · by {basisWords(fx.basis)} {formatDate(fx.rateDate)}</>
          ) : fx.basis === "today" ? (
            <span className="text-amber-700 font-semibold">
              {noRateDate(fx, isDeliveryDated(shipment))}
            </span>
          ) : (
            <>
              ČNB {formatDate(fx.rates.find((r) => r.currency === "EUR")?.fixingDate ?? fx.rateDate)} · by {basisWords(fx.basis)} {formatDate(fx.rateDate)}
              {" "}· locks at {locksAt(fx, isDeliveryDated(shipment))}
            </>
          )}
          {fx?.directionAssumed && <span className="text-slate-400"> · no trade direction, treated as import</span>}
        </span>

        {/* Issue invoice: the invoice is made right here (Invoicing's own panel, in a dialog on the
            shipment page; Invoicing itself switches to its Invoice tab). The app's main action.
            Only where the page offers it. */}
        {onIssueInvoice && (
          <button
            type="button"
            onClick={onIssueInvoice}
            className={`${BTN_PRIMARY} ml-auto`}
          >
            <SendOutlined />
            Issue invoice
          </button>
        )}
      </div>

      {/* Rows in a currency the rate sheet does not cover are left out of every
          total — say so rather than letting the numbers look complete. A row that counts its real
          cost stays in at it when only its estimate has no rate: that estimate is what is left out. */}
      {/* Only once the rates were read: with none read it is not ČNB that has none (fault 258). */}
      {fx && (t.missingCurrencies.length > 0 || t.estimateMissingCurrencies.length > 0) && (
        <div className={`${WARNING_BANNER} mb-4`}>
          <WarningOutlined className={WARNING_ICON} />
          <span className={WARNING_TEXT}>
            <strong>ČNB publishes no rate for {[...new Set([...t.missingCurrencies, ...t.estimateMissingCurrencies])].sort().join(", ")}.</strong>
            {t.unconvertibleRowCount > 0 &&
              ` ${t.unconvertibleRowCount} row${t.unconvertibleRowCount === 1 ? " is" : "s are"} left out of the totals below.`}
            {t.estimateLeftOutCount > 0 &&
              ` The estimate of ${t.estimateLeftOutCount} row${t.estimateLeftOutCount === 1 ? "" : "s"} is left out of the estimated total and of Real − Estimated; ${t.estimateLeftOutCount === 1 ? "it counts its" : "they count their"} real cost.`}
          </span>
        </div>
      )}

      {/* ═══════════ 4. REPORT ═══════════ */}
      {/* Its bar is dark on purpose: the job's result, set apart from the cost cards above. */}
      <div className={`${CARD} overflow-hidden`}>
        <button
          onClick={() => setReportOpen((v) => !v)}
          title="Show / hide report"
          className="w-full min-h-[42px] px-4 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 bg-slate-900 text-white
                     text-[13px] leading-5 font-bold uppercase tracking-wider border-0 cursor-pointer"
        >
          <span>Report</span>
          <DownOutlined className={`text-[10px] transition-transform ${reportOpen ? "rotate-180" : ""}`} />
          {/* The bar's figures are in CZK whatever the billing currency, so it says so. Selling is the
              job's revenue, so "Selling total", not "costs" (User Council x6) - and "in CZK", as the Quote card's
              Selling total is in the billing currency. On a phone each figure takes a line of its own. */}
          <span className="ml-auto flex flex-wrap justify-end items-center gap-x-5 gap-y-1 normal-case tracking-normal">
            {[
              { k: "Buying costs", v: t.hasAny ? `${money(t.buyCZK)} CZK` : "—" },
              { k: "Selling total in CZK", v: t.hasAny ? `${money(t.sellCZK)} CZK` : "—" },
              { k: "Profit", v: t.hasAny ? `${signed(t.profitCZK)} CZK` : "—", profit: true },
            ].map((x) => (
              <span key={x.k} className="flex items-center gap-2">
                <span className="text-[12px] font-semibold text-slate-400">{x.k}</span>
                <span
                  className={`text-[13px] font-bold tabular-nums whitespace-nowrap ${
                    !t.hasAny ? "text-slate-400"
                      : x.profit ? (t.profitCZK >= 0 ? "text-emerald-400" : "text-red-400")
                        : "text-white"
                  }`}
                >
                  {x.v}
                </span>
              </span>
            ))}
            {vsQuoteCZK !== null && (
              <span className="flex items-center gap-2" title={`The job's profit minus the profit ${profitQuoteRef} calculated, in CZK`}>
                <span className="text-[12px] font-semibold text-slate-400">vs quote</span>
                <span
                  className={`text-[13px] font-bold tabular-nums whitespace-nowrap ${
                    vsQuoteCZK > 0.004 ? "text-emerald-400" : vsQuoteCZK < -0.004 ? "text-red-400" : "text-slate-300"
                  }`}
                >
                  {signed(vsQuoteCZK)} CZK
                </span>
              </span>
            )}
          </span>
        </button>

        {reportOpen && (
          <div className="p-4">
            {/* Profit tabulka v CZK / USD / EUR */}
            <table className="w-full max-w-[720px] border-separate border-spacing-0">
              <thead>
                <tr>
                  <th className={TH} />
                  <th className={`${TH} text-right`}>CZK</th>
                  <th className={`${TH} text-right`}>USD</th>
                  <th className={`${TH} text-right`}>EUR</th>
                </tr>
              </thead>
              <tbody>
                {[
                  { label: "Buying costs", czk: t.buyCZK, signed: false },
                  { label: "Selling total", czk: t.sellCZK, signed: false },
                  { label: "Profit", czk: t.profitCZK, signed: true },
                ].map((row) => (
                  <tr key={row.label} className={row.signed ? "font-bold" : ""}>
                    <td className={TD}>
                      {row.label}
                    </td>
                    {/* A missing rate must never be substituted with 1 — that would
                        reprint the CZK figure verbatim under a USD/EUR heading. */}
                    {[row.czk, rates.USD ? row.czk / rates.USD : null, rates.EUR ? row.czk / rates.EUR : null].map((v, i) => (
                      <td key={i} className={REPORT_NUM}>
                        <span
                          className={
                            !t.hasAny || v === null ? EMPTY
                              : row.signed ? (t.profitCZK >= 0 ? "text-emerald-700 font-bold" : "text-red-600 font-bold")
                                : "text-slate-900"
                          }
                        >
                          {t.hasAny && v !== null ? (row.signed ? signed(v) : money(v)) : "—"}
                        </span>
                      </td>
                    ))}
                  </tr>
                ))}
                {profitQuoteRef && <QuoteProfitRows quoteRef={profitQuoteRef} data={profitQuoteData} loading={profitQuote.isLoading} rates={rates} profitCZK={t.profitCZK} hasAny={t.hasAny} />}
              </tbody>
            </table>

            {/* R x E: Real - Estimated */}
            <div className="mt-5">
              <div className="flex items-center gap-3 mb-2">
                <span className={LABEL_TEXT}>
                  R x E — Real − Estimated
                </span>
                {/* The Tooltip needs an element of its own to hover: ProfitVsEstimate passes it no pointer events (QA SHP-0580). */}
                <Tooltip title="Real − Estimated on buying costs: a real cost above the estimate is Profit Burning, one below it Profit Optimalization.">
                  <span>
                    {t.hasRxe ? (
                      <ProfitVsEstimate delta={t.rxeTotal} currency={billingCur} className="!text-[13px]" />
                    ) : (
                      <span className={`text-[13px] font-bold ${EMPTY}`}>—</span>
                    )}
                  </span>
                </Tooltip>
              </div>

              {t.rxeRows.length > 0 && (
                <table className="w-full max-w-[720px] border-separate border-spacing-0">
                  <thead>
                    <tr>
                      <th className={TH}>Category</th>
                      <th className={TH}>Vendor</th>
                      <th className={`${TH} text-right`}>R x E</th>
                      <th className={`${TH} text-right`}>%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {t.rxeRows.map((x) => (
                      <tr key={x.id}>
                        <td className={TD}>{x.cat}</td>
                        <td className={TD}>
                          {x.vendor || <span className={EMPTY}>—</span>}
                        </td>
                        <td className={`${TD} text-right`}>
                          <ProfitVsEstimate delta={x.delta} currency={billingCur} />
                        </td>
                        <td className={`${TD} text-right tabular-nums`}>
                          {x.pct ? `${x.pct > 0 ? "+" : "−"}${Math.abs(x.pct).toFixed(1)} %` : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </div>

      {/* the Copy from quote dialog */}
      <Modal
        open={quoteModal}
        onCancel={() => { setQuoteModal(false); setQuoteErr(""); }}
        onOk={importQuoteCosts}
        okText={quoteReplaces ? "Replace" : quoteAgain ? "Copy again" : "Import"}
        cancelText="Cancel"
        confirmLoading={quoteLoading}
        title="Copy from quote"
        width={430}
        afterOpenChange={quoteFocus.afterOpenChange}
      >
        <p className="text-[13px] text-slate-700 mb-3.5">
          Enter the reference of a Won quotation. Its buying and selling costs will be imported to the
          buying and selling costs here.
        </p>
        <Input
          ref={quoteFocus.ref}
          placeholder="QCZ20260815001"
          value={quoteInput}
          onChange={(e) => { setQuoteInput(e.target.value); setQuoteErr(""); forgetQuoteAnswer(); }}
          onPressEnter={importQuoteCosts}
          className="tabular-nums tracking-[.03em]"
        />
        <div className={`${quoteAgain || quoteReplaces ? "text-amber-700" : "text-red-600"} text-[13px] font-semibold min-h-[17px] mt-[7px]`}>
          {quoteErr}
          {quoteAgain && !quoteReplaces && " Copy again?"}
        </div>
        {quoteReplaces && (
          <div role="status" className="mt-1 text-[13px] text-slate-700">
            {replacesLines(quoteReplaces).map((line) => <div key={line}>{line}</div>)}
          </div>
        )}
      </Modal>

      {filePreview.modal}
    </div>
  );
}

// The Report's comparison with the quote: the profit the quote calculated - in each column's
// currency, at the quote's own rates - and how far the job's profit is from it now. A difference
// below zero is profit lost against the quote.
function QuoteProfitRows({ quoteRef, data, loading, rates, profitCZK, hasAny }: {
  quoteRef: string;
  data: ReturnType<typeof asData> | null;
  loading: boolean;
  rates: Record<string, number>;
  profitCZK: number;
  hasAny: boolean;
}) {
  const label = TD;
  const cell = REPORT_NUM;
  const columns = ["CZK", "USD", "EUR"];
  if (!data) {
    return (
      <tr>
        <td className={label}>Quote profit ({quoteRef})</td>
        <td colSpan={3} className={cell}><span className="text-slate-400">{loading ? "Loading the quote…" : "The quote could not be read"}</span></td>
      </tr>
    );
  }
  const quoted = columns.map((c) => quoteProfitIn(data, rates, c));
  // A quote line in a currency without a rate is not in the quote's own profit either.
  const incomplete = computeTotals(data, rates).missingRates.length > 0;
  const now = columns.map((c) => (c === "CZK" ? profitCZK : rates[c] ? profitCZK / rates[c] : null));
  const diff = columns.map((_, i) => (quoted[i] === null || now[i] === null ? null : now[i]! - quoted[i]!));
  const tone = (v: number) => (v > 0.004 ? "text-emerald-700" : v < -0.004 ? "text-red-600" : "text-slate-500");
  return (
    <>
      <tr>
        <td className={label}>
          Quote profit{" "}
          <Link href={`/sales/quote/${quoteRef}`} className={LINK}>{quoteRef}</Link>
          {incomplete && (
            <Tooltip title="A line of the quote is in a currency without a rate and is left out of its profit">
              <WarningOutlined className="ml-1.5 text-amber-700" />
            </Tooltip>
          )}
        </td>
        {quoted.map((v, i) => (
          <td key={i} className={cell}><span className={v === null ? EMPTY : "text-slate-900"}>{v === null ? "—" : signed(v)}</span></td>
        ))}
      </tr>
      <tr className="font-bold">
        <td className={label}>
          <Tooltip title="The job's profit now minus the profit the quote calculated. Below zero, the job earns less than the quote did.">
            <span>Difference vs quote</span>
          </Tooltip>
        </td>
        {diff.map((v, i) => (
          <td key={i} className={cell}><span className={!hasAny || v === null ? EMPTY : tone(v)}>{hasAny && v !== null ? signed(v) : "—"}</span></td>
        ))}
      </tr>
    </>
  );
}

// Where a line's supplier invoice is paid (Council Outlay 9, D11): Accounts Payable, opened on that invoice.
function ApInvoiceLink({ id }: { id: string }) {
  return (
    <Tooltip title="Its payment is noted for the whole invoice on Finance → Accounts Payable">
      <Link href={apInvoiceHref(id)} className={`${LINK} block mt-0.5 text-[11px] leading-[14px]`}>
        Accounts Payable
      </Link>
    </Tooltip>
  );
}

interface VendorCellProps {
  row: BuyingRow;
  /** A locked row: the field reads as text until the row is opened. */
  locked: boolean;
  /** On a supplier invoice marked paid: the vendor stays as paid, and the field takes no typing (SHP-0534). */
  paid: boolean;
  className: string;
  /** `onFailed` is called when the save is refused. */
  onSave: (change: { vendor: string; supplierCustomerId: string }, onFailed: () => void) => void;
}

const sameSupplier = (a: SupplierValue, b: SupplierValue) => a.name === b.name && a.supplierCustomerId === b.supplierCustomerId;

// The vendor of a buying row: a supplier picked from the Customer Database (saved at once, linked, with
// its stars) or a name typed (saved when the field is left, unlinked), as the other fields save on blur.
function VendorCell({ row, locked, paid, className, onSave }: VendorCellProps) {
  const stored: SupplierValue = { name: row.vendor, supplierCustomerId: row.supplierCustomerId };
  const [value, setValue] = useState<SupplierValue>(stored);
  // What the field holds now, for the blur that follows a pick before the state has caught up.
  const latest = useRef(stored);
  // What was last saved (or read): the blur after a pick must not save the same pick again before the row is
  // read back (F-5). An Enter that picks no longer leaves the row (closesRow).
  const sent = useRef(stored);
  useEffect(() => {
    const next = { name: row.vendor, supplierCustomerId: row.supplierCustomerId };
    latest.current = next;
    sent.current = next;
    setValue(next);
  }, [row.vendor, row.supplierCustomerId]);

  const save = (next: SupplierValue) => {
    if (sameSupplier(next, sent.current)) return;
    sent.current = next;
    // A refused save shows the stored vendor again, not the one that was not saved.
    const back = { name: row.vendor, supplierCustomerId: row.supplierCustomerId };
    onSave({ vendor: next.name, supplierCustomerId: next.supplierCustomerId ?? "" }, () => {
      latest.current = back;
      sent.current = back;
      setValue(back);
    });
  };
  useKeepTyped(() => !sameSupplier(latest.current, sent.current), () => save(latest.current));

  return (
    <SupplierPicker
      value={value}
      className={className}
      plain={locked}
      readOnly={paid}
      readOnlyReason="On a supplier invoice marked paid: the vendor stays as paid until the payment is taken back on Finance → Accounts Payable"
      ariaLabel="Vendor"
      placeholder="—"
      onChange={(next) => {
        latest.current = next;
        setValue(next);
        if (next.supplierCustomerId) save(next);
      }}
      onBlur={() => save(latest.current)}
    />
  );
}

interface InvoicedMarkProps {
  doc: InvoiceDoc;
  shipmentId: string;
  /** Shows the invoice's PDF in the app's preview. */
  onShow: () => void;
}

/**
 * The mark of a selling row that is on an issued invoice: hovering or focusing it shows the invoice's
 * number (a link to its PDF) and where to find it in Invoicing; a click (or Enter) shows the PDF in
 * the app's preview.
 */
function InvoicedMark({ doc, shipmentId, onShow }: InvoicedMarkProps) {
  // Closed when the PDF is shown: a popover is drawn above a dialog, so it would stay over the preview.
  const [open, setOpen] = useState(false);
  const show = () => {
    setOpen(false);
    onShow();
  };
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="left"
      trigger={["hover", "focus"]}
      content={
        <div className="text-[13px] leading-5">
          <div className="text-slate-500">Invoiced on</div>
          <button type="button" onClick={show} className={`${LINK} ${REF} font-semibold cursor-pointer bg-transparent border-none p-0`}>
            {doc.number}
          </button>
          <div className="text-slate-500 tabular-nums">DUZP {formatDate(doc.duzp)}</div>
          <Link href={`/invoicing?shipment=${encodeURIComponent(shipmentId)}&tab=documents`} className={`${LINK} block mt-1 text-[12px]`}>
            Invoices &amp; credit notes →
          </Link>
        </div>
      }
    >
      <button
        type="button"
        onClick={show}
        aria-label={`Invoiced on ${doc.number} — show the invoice`}
        className={`${ICON_BTN_GHOST} !bg-emerald-100 !text-emerald-700 hover:!bg-emerald-200`}
      >
        <FileDoneOutlined />
      </button>
    </Popover>
  );
}
