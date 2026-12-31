"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Popover, Select, Tooltip } from "antd";
import { WarningOutlined } from "@ant-design/icons";
import { useShipmentMutations, type ShipmentItem } from "@/hooks/useShipments";
import { useShipment } from "@/hooks/useShipment";
import { useInvoiceDocList } from "@/hooks/useInvoiceDocs";
import { useInvoicing } from "@/hooks/useInvoicing";
import { AppCard } from "@/components/AppCard";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { Pill } from "@/components/Pill";
import { CARD, LABEL_TEXT, LINK, PAGE_TITLE, REF } from "@/styles/ui";
import { BackLink } from "@/components/BackLink";
import { CopyButton } from "@/components/CopyButton";
import { formatDate } from "@/lib/date";
import { StatusBadge } from "@/components/StatusBadge";
import { money } from "@/lib/money";
import { INVOICED_STATUS_KEPT } from "@/lib/shipmentEditRule";
import { useToast } from "@/lib/toast";
import { saveProblem } from "@/lib/changedMeanwhile";
import { CostsTab } from "@/app/shipments/[jobNumber]/tabs/CostsTab";
import { signed } from "@/app/shipments/[jobNumber]/tabs/costsCalc";
import { useCostsData } from "@/app/shipments/[jobNumber]/tabs/useCostsData";
import { asData } from "@/app/sales/_lib/salesQuote";
import { useSalesQuoteByRef } from "@/hooks/useSalesQuote";
import { InvoicePanel } from "./InvoicePanel";
import { BillingQueue } from "./BillingQueue";
import { invoicedLineCount } from "../_lib/lineCounts";
import { jobDuzp } from "../_lib/openInvoices";
import { estimatesLeftOutText, jobTotalsState, leftOutText } from "../_lib/jobTotalsState";
import { profitQuoteRef, quoteVsJob, type QuoteVsJob } from "../_lib/quoteVsJob";

/** Tabs of a job, as on the shipment detail page; the default one is left out of the URL. */
const TABS = [
  { key: "invoice", label: "Invoice" },
  { key: "costs", label: "Costs Breakdown" },
  { key: "documents", label: "Invoices & Credit Notes" },
] as const;
type TabKey = (typeof TABS)[number]["key"];
const DEFAULT_TAB: TabKey = "invoice";
const isTabKey = (v: string | null): v is TabKey => TABS.some((t) => t.key === v);

const INVOICING_STATUSES = ["Not Invoiced", "Invoiced"];

function InvoicingStatusTag({ value }: { value: string }) {
  return value === "Invoiced" ? <Pill tone="green">Invoiced</Pill> : <Pill tone="red">{value || "Not Invoiced"}</Pill>;
}

interface SummaryItemProps {
  label: string;
  className?: string;
  children: React.ReactNode;
}

// One fact of the header: a small caps label over its value, as in the shipment header
// (ShipmentFacts). Nothing wraps: a value too long for its column is cut, with the full text on hover.
function SummaryItem({ label, className = "", children }: SummaryItemProps) {
  return (
    <div className={`min-w-0 ${className}`}>
      <div className={`${LABEL_TEXT} whitespace-nowrap truncate`} title={label}>{label}</div>
      <div className="mt-0.5 min-h-[24px] flex items-center whitespace-nowrap overflow-hidden text-[13px] font-medium text-slate-900 min-w-0">{children}</div>
    </div>
  );
}

/** A plain value that is cut instead of widening its column. */
const text = (v: string | null | undefined) => (v ? <span className="truncate" title={v}>{v}</span> : EMPTY_CELL);

interface ShipmentProps {
  shipment: ShipmentItem;
}

/**
 * Job facts at a glance with its two statuses: Shipment Status ("Billing" puts the job in the
 * queue) and Invoicing Status, which issuing the invoice of the last charge sets automatically.
 * By hand it may be set to Invoiced only once all the charges are on an open invoice (the server
 * refuses it before, whoever asks), so the option is off until Lines Invoiced is complete; while
 * it is, an Invoiced job stays Invoiced and the other options are off.
 */
function ShipmentSummary({ shipment, nextDuzp }: ShipmentProps & { nextDuzp: string | null }) {
  const toast = useToast();
  const { updateShipment } = useShipmentMutations();
  const [saving, setSaving] = useState(false);
  const { data } = useInvoiceDocList(shipment.id);
  // the shared invoicing query (selling rows), already loaded for the Invoice tab
  const { data: costs } = useInvoicing(shipment.id);
  // counted once both have loaded, so a fully invoiced job never flashes a red 0/N first
  const lines = costs && data ? invoicedLineCount(costs.sellingCosts, data.invoices) : null;
  const status = shipment.status ?? "";

  const handleInvoicingStatus = async (value: string) => {
    setSaving(true);
    try {
      await updateShipment({ id: shipment.id, data: { invoicingStatus: value, expected: { invoicingStatus: shipment.invoicingStatus ?? "" } } });
      toast.success(`Invoicing Status of ${shipment.jobNumber} set to ${value}`);
    } catch (e) {
      toast.error(saveProblem(e, "Invoicing Status", value));
    } finally {
      setSaving(false);
    }
  };

  const job = shipment.jobNumber ?? shipment.id;
  // Why Invoiced can't be picked yet (the server's rule, shipments lib/shipmentEditRule invoicedRefusal).
  const invoicedBlocked =
    !lines || shipment.invoicingStatus === "Invoiced"
      ? null
      : lines.total === 0
        ? "No charges to invoice yet"
        : lines.invoiced < lines.total
          ? `Not all charges are invoiced: ${lines.invoiced} of ${lines.total} selling lines`
          : null;
  // And why an Invoiced job can't be taken off it, by anybody.
  const keptInvoiced = lines && lines.total > 0 && lines.invoiced >= lines.total && shipment.invoicingStatus === "Invoiced" ? INVOICED_STATUS_KEPT : null;

  return (
    // Two rows of six on a wide screen, lined up as in the shipment header: Job, Direction, Customer,
    // Shipment Status, Invoicing Status, Lines Invoiced; then Port of Loading, Port of Discharge,
    // Destination, DUZP, Quote, Quote profit. Below 1400 px (87.5rem), where six columns
    // do not fit beside the menu, there are three, and the job number has a row of its own. In rem: Tailwind writes a px
    // breakpoint before sm's, which would win over it.
    <div className="grid grid-cols-2 sm:grid-cols-3 min-[87.5rem]:grid-cols-[minmax(max-content,1fr)_minmax(124px,1fr)_minmax(100px,1.3fr)_minmax(140px,1fr)_minmax(140px,1fr)_minmax(150px,1.2fr)] gap-x-6 min-[87.5rem]:gap-x-4 2xl:gap-x-6 gap-y-3 min-[87.5rem]:gap-y-1.5 min-[87.5rem]:[&>*:not(:first-child)]:[contain:inline-size] min-[87.5rem]:[&>*:nth-child(n+7)]:pt-1.5 min-[87.5rem]:[&>*:nth-child(n+7)]:border-t min-[87.5rem]:[&>*:nth-child(n+7)]:border-indigo-100">
      <SummaryItem label="Job" className="col-span-full min-[87.5rem]:col-span-1">
        {/* The job number is the page's title, and leads to the shipment. */}
        <div className="flex items-center gap-1 min-w-0">
          <h1 className={`${PAGE_TITLE} ${REF} truncate`} title={job}>
            <Link href={`/shipments/${shipment.id}`} className="text-inherit hover:text-indigo-600">
              {job}
            </Link>
          </h1>
          <CopyButton text={job} what="job number" />
        </div>
      </SummaryItem>
      <SummaryItem label="Direction">{text(shipment.tradeDirection)}</SummaryItem>
      <SummaryItem label="Customer">
        {shipment.customer ? text(shipment.customer) : <span className="text-slate-500">Not linked</span>}
      </SummaryItem>
      <SummaryItem label="Shipment Status">
        {status ? <StatusBadge status={status} className="max-w-full truncate" /> : EMPTY_CELL}
      </SummaryItem>
      <SummaryItem label="Invoicing Status">
        <Select
          size="small"
          value={shipment.invoicingStatus || "Not Invoiced"}
          onChange={(v) => void handleInvoicingStatus(v)}
          loading={saving}
          options={INVOICING_STATUSES.map((v) => {
            const blocked = v === "Invoiced" ? invoicedBlocked : keptInvoiced;
            return { value: v, disabled: !!blocked, title: blocked ?? undefined, label: <InvoicingStatusTag value={v} /> };
          })}
          className="w-full max-w-[140px]"
          aria-label="Invoicing Status"
        />
      </SummaryItem>
      {/* as the queue's column: selling lines on an open invoice, of all; green once all are */}
      <SummaryItem label="Lines Invoiced">
        {lines?.total ? (
          <span
            className={`tabular-nums font-semibold ${lines.invoiced === lines.total ? "text-emerald-600" : "text-red-600"}`}
            title={`${lines.invoiced} of ${lines.total} selling lines invoiced`}
          >
            {lines.invoiced}/{lines.total}
          </span>
        ) : (
          EMPTY_CELL
        )}
      </SummaryItem>
      <SummaryItem label="Port of Loading">{text(shipment.pol)}</SummaryItem>
      <SummaryItem label="Port of Discharge">{text(shipment.pod)}</SummaryItem>
      {/* the final destination, which the old Route column also showed */}
      <SummaryItem label="Destination">{text(shipment.destination)}</SummaryItem>
      {/* The tax date: of the newest open invoice once issued, else the one the Invoice tab would use */}
      <SummaryItem label="DUZP">
        <span className="tabular-nums">{formatDate(jobDuzp(data?.invoices ?? [], nextDuzp)) || EMPTY_CELL}</span>
      </SummaryItem>
      {/* The quote the job was priced from, and its profit against the job's. */}
      <QuoteProfitFacts shipment={shipment} />
    </div>
  );
}

// What a difference reads as: green above the quote, red below it.
const diffTone = (v: number) => (v > 0.004 ? "text-ok" : v < -0.004 ? "text-danger" : "text-slate-500");

/** Why the job's profit is not the quote's: the parts of the difference, each in the billing currency. */
interface QuoteDifferenceProps {
  cmp: QuoteVsJob;
  jobProfit: number;
  quoteRef: string;
  currency: string;
  /** The job's rows that count their real cost while their estimate has no rate (computeCosts): those estimates are not in Real − Estimated. */
  estimatesLeftOut: { currencies: readonly string[]; rows: number };
}

function QuoteDifference({ cmp, jobProfit, quoteRef, currency, estimatesLeftOut }: QuoteDifferenceProps) {
  const row = (label: string, value: string, className = "") => (
    <div className={`flex items-baseline justify-between gap-6 ${className}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
  return (
    <div className="text-[13px] text-slate-700 min-w-[300px] flex flex-col gap-1">
      {row(`Quote ${quoteRef}, at its own rates`, money(cmp.quoteProfit))}
      {row("This job now, at its rates", money(jobProfit))}
      {row("Difference", signed(cmp.difference), `font-semibold border-t border-slate-200 pt-1 ${diffTone(cmp.difference)}`)}
      <div className="pl-3 flex flex-col gap-0.5 text-slate-500">
        {row("Exchange rates and ROE", signed(cmp.ratesAndRoe))}
        {row("Real costs against the estimates", signed(cmp.realVsEstimate))}
        {row("Rows added, changed or removed", signed(cmp.otherRows))}
      </div>
      {cmp.missingRates.length > 0 && (
        <div className="text-[12px] text-amber-700">Quote lines in {cmp.missingRates.join(", ")} have no rate on the job and are left out of the rates part.</div>
      )}
      {estimatesLeftOut.rows > 0 && (
        <div className="text-[12px] text-amber-700">{estimatesLeftOutText(estimatesLeftOut)}</div>
      )}
      <div className="text-[12px] text-slate-500">All in {currency}. Nothing is recalculated: the quote keeps its own figure.</div>
    </div>
  );
}

/**
 * The quote the job was priced from, and how its profit compares with the job's: the quote's own
 * figure at its own rates, the difference, and on hover what makes it up (Costs Breakdown's
 * Report compares the same quote).
 */
function QuoteProfitFacts({ shipment }: ShipmentProps) {
  const { data, costsUnread, billingCur, rates, ratesLoading, ratesError, totals: t } = useCostsData(shipment);
  const jobTotals = jobTotalsState({
    costsLoaded: !!data,
    costsFailed: !!costsUnread,
    ratesLoading,
    ratesError,
    missingCurrencies: t.missingCurrencies,
    unconvertibleRowCount: t.unconvertibleRowCount,
  });
  const ref = profitQuoteRef(
    data?.billingSettings?.quoteRef,
    (data?.costs ?? []).map((c) => c.sourceQuoteNumber ?? ""),
    shipment.salesNumber,
  );
  const quote = useSalesQuoteByRef(ref);
  const quoteData = quote.data?.quote ? asData(quote.data.quote.data) : null;
  // The quote's reference as it is now: the job's copy can be from before its Freight Mode letters changed.
  const shownRef = quote.data?.quote.quoteNumber ?? ref;
  const jobProfit = t.sellTotal - t.buyTotal;
  const cmp = quoteData ? quoteVsJob(quoteData, { profit: jobProfit, rxeTotal: t.rxeTotal, billingCurrency: billingCur, rates }) : null;

  // The job's side needs its rates (the quote's lines are valued at them too): without them its rows in
  // another currency - all of them, billed in one - are left out, and its profit reads 0 or a part of it.
  const leftOut = jobTotals.kind === "ready" ? jobTotals.leftOut : null;

  let profit: React.ReactNode = EMPTY_CELL;
  // Without the job's costs its profit reads 0, which is no figure to compare the quote's with.
  if (ref && jobTotals.kind === "no-costs") profit = <span className="text-slate-500 truncate" title="The job's costs could not be loaded">The job&apos;s costs could not be loaded</span>;
  else if (ref && (quote.isLoading || jobTotals.kind === "wait" || ratesLoading)) profit = <span className="text-slate-500">…</span>;
  else if (ref && ratesError) profit = <span className="text-slate-500 truncate" title="The job's exchange rates could not be loaded">The job&apos;s exchange rates could not be loaded</span>;
  else if (ref && leftOut) profit = <span className="text-slate-500 truncate" title={leftOutText(leftOut)}>No ČNB rate for {leftOut.currencies.join(", ")}</span>;
  else if (ref && !quoteData) profit = <span className="text-slate-500 truncate" title="The quote could not be read">The quote could not be read</span>;
  else if (ref && !cmp) profit = <span className="text-slate-500 truncate" title="No rate for its currency">No rate for its currency</span>;
  else if (ref && cmp) {
    profit = (
      <Popover
        content={<QuoteDifference cmp={cmp} jobProfit={jobProfit} quoteRef={shownRef ?? ref} currency={billingCur} estimatesLeftOut={{ currencies: t.estimateMissingCurrencies, rows: t.estimateLeftOutCount }} />}
        trigger={["hover", "focus"]}
        placement="bottom"
      >
        <button type="button" className="inline-flex items-baseline gap-2 bg-transparent border-0 p-0 cursor-help text-[13px] tabular-nums whitespace-nowrap">
          <strong className="text-slate-900">{money(cmp.quoteProfit)}</strong>
          <span className={`font-semibold ${diffTone(cmp.difference)}`} aria-label={`The job is ${signed(cmp.difference)} ${billingCur} against the quote`}>
            {signed(cmp.difference)} now
          </span>
        </button>
      </Popover>
    );
  }

  return (
    <>
      <SummaryItem label="Quote">
        {shownRef ? (
          <Link href={`/sales/quote/${shownRef}`} className={`${REF} font-semibold ${LINK}`}>
            {shownRef}
          </Link>
        ) : (
          EMPTY_CELL
        )}
      </SummaryItem>
      <SummaryItem label={`Quote profit (${billingCur})`}>
        {profit}
      </SummaryItem>
    </>
  );
}

/** The job's Buying / Selling / Profit (the Costs Breakdown totals), shown on every tab. */
function CostsTotals({ shipment }: ShipmentProps) {
  const { data, costsUnread, billingCur, ratesLoading, ratesError, totals: t } = useCostsData(shipment);
  // "…" while the rows or the rates they need are on the way, or when those rates could not be loaded:
  // never 0.00 or a part of the totals as if it were all of them.
  const state = jobTotalsState({
    costsLoaded: !!data,
    costsFailed: !!costsUnread,
    ratesLoading,
    ratesError,
    missingCurrencies: t.missingCurrencies,
    unconvertibleRowCount: t.unconvertibleRowCount,
  });
  const shown = state.kind === "ready";
  const figure = (v: number) => (shown ? money(v) : state.kind === "no-costs" ? "—" : "…");
  const profit = t.sellTotal - t.buyTotal;
  return (
    // one block that does not squeeze; its parts wrap only if it is wider than the whole row
    <div className="ml-auto shrink-0 max-w-full whitespace-nowrap flex flex-wrap items-center gap-x-4 gap-y-1 px-2 py-2.5 text-[13px] text-slate-500 tabular-nums">
      <span>Buying <strong className="text-slate-900">{figure(t.buyTotal)}</strong></span>
      <span>Selling <strong className="text-slate-900">{figure(t.sellTotal)}</strong></span>
      <span>
        Profit{" "}
        <strong className={!shown ? "text-slate-900" : profit >= 0 ? "text-ok" : "text-danger"}>
          {figure(profit)}
        </strong>
      </span>
      <span className="text-slate-500">{billingCur}</span>
      {state.kind === "no-costs" && costsUnread && (
        <button type="button" onClick={costsUnread.retry} title={costsUnread.error} className="inline-flex items-center gap-1 bg-transparent border-0 p-0 cursor-pointer text-danger underline">
          <WarningOutlined aria-hidden /> costs not loaded: retry
        </button>
      )}
      {state.kind === "no-rates" && (
        <Tooltip title="The job's exchange rates could not be loaded, so its rows in other currencies cannot be added up. Reload the page to try again.">
          <span className="inline-flex items-center gap-1 text-danger">
            <WarningOutlined aria-hidden /> rates not loaded
          </span>
        </Tooltip>
      )}
      {state.kind === "ready" && state.leftOut && (
        <Tooltip title={leftOutText(state.leftOut)}>
          <span className="inline-flex items-center gap-1 text-warn">
            <WarningOutlined aria-hidden /> rows left out
          </span>
        </Tooltip>
      )}
    </div>
  );
}

interface JobTabsProps extends ShipmentProps {
  active: TabKey;
  onChange: (key: TabKey) => void;
}

/** The tab bar under the job header, with the costs totals at its right end. */
function JobTabs({ shipment, active, onChange }: JobTabsProps) {
  const { data } = useInvoiceDocList(shipment.id);
  const docCount = data?.invoices.length;

  return (
    // wrap-reverse: on a narrow screen the totals go above the tabs, so the tabs stay the strip's bottom edge
    // (in wrap-reverse items-start is the bottom, as items-end was before)
    <div className="flex items-start justify-between gap-x-4 flex-wrap-reverse border-b border-slate-200">
      <div role="tablist" aria-label="Invoicing of the job" className="flex flex-wrap shrink-0 max-w-full">
        {TABS.map((tab) => (
          <button
            key={tab.key}
            id={`invoicing-tab-${tab.key}`}
            type="button"
            role="tab"
            aria-selected={active === tab.key}
            aria-controls="invoicing-tab-panel"
            onClick={() => onChange(tab.key)}
            // the classes of the app's tab strip (RecordTabs), which has no tab ids or counts
            className={`px-4 py-2.5 text-[13px] whitespace-nowrap cursor-pointer bg-transparent border-0 border-b-2 transition-colors ${
              active === tab.key
                ? "font-semibold text-indigo-600 border-indigo-600"
                : "font-medium text-slate-500 border-transparent hover:text-slate-900"
            }`}
          >
            {tab.label}
            {tab.key === "documents" && !!docCount && <span className="tabular-nums"> ({docCount})</span>}
          </button>
        ))}
      </div>
      <CostsTotals shipment={shipment} />
    </div>
  );
}

/**
 * Invoicing works on the same buying / selling rows as the shipment's Costs tab:
 * the Costs Breakdown tab here IS that tab, and the invoice is built from the selling rows
 * ticked for Invoice. The chosen shipment and tab are kept in the URL (?shipment=…&tab=…),
 * so the page can be linked to and survives a reload.
 */
export const InvoicingView = () => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const selectedShipmentId = searchParams.get("shipment");
  // By id from the API: the shipments list only holds the newest rows, the queue spans all.
  const {
    shipment: selectedShipment,
    isLoading: shipmentLoading,
    notFound,
  } = useShipment(selectedShipmentId ?? undefined);

  const rawTab = searchParams.get("tab");
  const activeTab: TabKey = isTabKey(rawTab) ? rawTab : DEFAULT_TAB;
  // The Costs editor is mounted the first time its tab opens for a job and then kept (hidden on
  // other tabs), so its Undo and unlocked rows survive a look at the Invoice tab, as before.
  const [costsMountedFor, setCostsMountedFor] = useState<string | null>(null);
  // The DUZP the Invoice tab would use, shown on the job card (kept with the job it belongs to)
  const [nextDuzp, setNextDuzp] = useState<{ id: string; iso: string } | null>(null);
  const handleDuzp = useCallback(
    (iso: string) => selectedShipmentId && setNextDuzp({ id: selectedShipmentId, iso }),
    [selectedShipmentId],
  );
  if (activeTab === "costs" && selectedShipmentId && costsMountedFor !== selectedShipmentId) {
    setCostsMountedFor(selectedShipmentId);
  }

  const handleSelect = (id: string | null) => {
    const params = new URLSearchParams(searchParams.toString());
    if (id) params.set("shipment", id);
    else {
      params.delete("shipment");
      // the job's tab means nothing on the queue
      params.delete("tab");
    }
    const qs = params.toString();
    // push, not replace: Back returns from a job to the queue on the same tab and filters
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const handleTab = (key: TabKey) => {
    const params = new URLSearchParams(searchParams.toString());
    if (key === DEFAULT_TAB) params.delete("tab");
    else params.set("tab", key);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  if (!selectedShipmentId) return <BillingQueue onOpen={handleSelect} />;

  // Back to the queue as it was left: its filters stay, only the job and its tab go.
  const queueParams = new URLSearchParams(searchParams.toString());
  queueParams.delete("shipment");
  queueParams.delete("tab");
  const queueQs = queueParams.toString();
  const queueHref = queueQs ? `${pathname}?${queueQs}` : pathname;

  return (
    <div className="bg-slate-50 min-h-full px-8 py-6">
      <div className="max-w-[1400px] mx-auto flex flex-col gap-5">
        {/* The way back to the queue, then the job at a glance - its job number first - and the tabs, as on the shipment detail */}
        <div>
          <BackLink href={queueHref}>Invoicing queue</BackLink>
          {selectedShipment && (
            <div className={`${CARD} mt-3 px-5 pt-3 pb-2.5`}>
              <ShipmentSummary shipment={selectedShipment} nextDuzp={nextDuzp?.id === selectedShipment.id ? nextDuzp.iso : null} />
            </div>
          )}
          {selectedShipment && (
            <div className="mt-3.5">
              <JobTabs shipment={selectedShipment} active={activeTab} onChange={handleTab} />
            </div>
          )}
        </div>

        {selectedShipment ? (
          <>
            <div role="tabpanel" id="invoicing-tab-panel" aria-labelledby={`invoicing-tab-${activeTab}`} className="min-w-0">
              {/* key: a fresh Costs editor per shipment */}
              {costsMountedFor === selectedShipment.id && (
                <div hidden={activeTab !== "costs"}>
                  <CostsTab key={selectedShipment.id} shipment={selectedShipment} onIssueInvoice={() => handleTab("invoice")} />
                </div>
              )}
              {/* Mounted on every tab, so the DUZP, customer and note picked on the Invoice tab stay */}
              <InvoicePanel
                key={`inv-${selectedShipment.id}`}
                shipment={selectedShipment}
                section={activeTab === "costs" ? null : activeTab}
                onDuzpChange={handleDuzp}
                onOpenCosts={() => handleTab("costs")}
              />
            </div>
          </>
        ) : (
          <AppCard>
            <div className="flex items-center justify-center h-[120px] text-slate-500 text-sm">
              {shipmentLoading
                ? "Loading the shipment…"
                : notFound
                  ? "Shipment not found — go back to the Invoicing queue and open another job."
                  : "Could not load the shipment."}
            </div>
          </AppCard>
        )}
      </div>
    </div>
  );
};
