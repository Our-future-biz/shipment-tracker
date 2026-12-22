"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Alert, Button, DatePicker, Spin } from "antd";
import dayjs from "dayjs";
import { Table } from "@/components/Table";
import type { ColumnsType } from "antd/es/table";
import { KPI_GRID_CLASS, KpiTile } from "@/components/KpiTile";
import { SectionCard } from "@/components/SectionCard";
import { useAllSalesQuotes } from "@/hooks/useAllSalesQuotes";
import { useCurrentExchangeRates } from "@/hooks/useExchangeRates";
import { computeTotals, fmtByCurrency, newestFirst, type CurrencyAmount, type QuoteTotals, type SalesQuote } from "@/app/sales/_lib/salesQuote";
import { QUOTE_STATUS_MAP, serviceTypeLabel } from "@/app/sales/_lib/types";
import { countedQuotes, hitRate, inMonthRange, percentText, tileCzk, weightedMargin, wentToCustomer, type CzkFigures } from "@/app/sales/_lib/salesReport";
import { toCzkAt, usePeriodAverages } from "@/app/sales/_lib/usePeriodAverages";
import { ExchangeRatesError } from "./ExchangeRatesError";
import { QuotesLoadError } from "./QuotesLoadError";
import { QuotesLoading } from "./QuotesLoading";
import { QuoteRefLink } from "./QuoteRefLink";
import { QuoteStatusPill } from "./QuoteStatusPill";
import { SalesDialog } from "./SalesDialog";
import { businessToday, formatDate } from "@/lib/date";
import { CARD, LINK } from "@/styles/ui";

interface Kpi {
  label: string;
  value: string;
  // The value in full, on hover, where the tile shows it shorter.
  exact?: string;
  hint?: string;
}

// Money in the rows below is in CZK: each quote's figures converted at the ČNB average of the month
// it was first sent (or created, if never sent) - fixed rates, no ROE %. Kept as formatted text.
interface ServiceRow {
  serviceType: string;
  quotes: number;
  won: number;
  selling: string;
  profit: string;
  margin: number | null;
}

interface StatusRow {
  status: string;
  count: number;
  selling: string;
}

interface OwnerRow {
  owner: string;
  quotes: number;
  won: number;
  lost: number;
  selling: string;
  margin: number | null;
  hitRate: number | null;
}

// A quote with its totals, which are in the quote's own currency, and those in CZK (null when the
// month's ČNB average for its currency is not known).
interface PricedQuote extends SalesQuote {
  month: string;
  totals: QuoteTotals;
  czk: { selling: number; profit: number } | null;
}

// The quotes of one table row, added up.
interface Group {
  quotes: number;
  won: number;
  lost: number;
  selling: CurrencyAmount[];
  profit: CurrencyAmount[];
  // Profit over selling of the row's quotes, in CZK (weightedMargin).
  margin: number | null;
}

// One quote's own margin, in the dialog that lists a row's quotes; a quote without selling shows 0.
const marginOf = (q: PricedQuote) => q.totals.margin ?? 0;

function groupQuotes(priced: PricedQuote[], keyOf: (q: PricedQuote) => string): [string, Group][] {
  const groups = new Map<string, Group & { figures: CzkFigures[] }>();
  for (const q of priced) {
    const key = keyOf(q);
    const group = groups.get(key) ?? { quotes: 0, won: 0, lost: 0, selling: [], profit: [], margin: null, figures: [] };
    group.quotes += 1;
    if (q.status === "won") group.won += 1;
    if (q.status === "lost") group.lost += 1;
    if (q.czk) {
      group.selling.push(["CZK", q.czk.selling]);
      group.profit.push(["CZK", q.czk.profit]);
    }
    group.figures.push(q.czk);
    groups.set(key, group);
  }
  return [...groups].map(([key, { figures, ...group }]) => [key, { ...group, margin: weightedMargin(figures) }]);
}

// What a quote is counted under in each table.
const ownerOf = (q: SalesQuote) => q.ownerName || "Unassigned";
const serviceOf = (q: SalesQuote) => q.data.serviceType || "Unspecified";
const statusLabel = (status: string) => QUOTE_STATUS_MAP[status]?.label ?? status;

// A row clicked in one of the tables: its quotes are listed in a dialog.
type QuoteGroup = { by: "owner" | "service" | "status"; value: string };
const GROUP_KEY: Record<QuoteGroup["by"], (q: SalesQuote) => string> = { owner: ownerOf, service: serviceOf, status: (q) => q.status };

// A row's name in a table, which opens the quotes counted in it.
function GroupLink({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={`font-medium ${LINK} bg-transparent border-0 p-0 cursor-pointer`}>
      {children}
    </button>
  );
}

// A table cell with a sum per currency; a dash when the row has nothing to add up.
const money = (v: string) => v || "—";

export function SalesReportTab() {
  // The report is over every quote of the company: they are loaded completely before anything is
  // added up, and the rows below keep the order of a list that is newest first.
  const { quotes, isLoading, progress, isError, reload } = useAllSalesQuotes();
  const exchange = useCurrentExchangeRates();
  // The row whose quotes are listed in the dialog, while it is open.
  const [group, setGroup] = useState<QuoteGroup | null>(null);
  // The period the report counts (S6): months by the quote's report month - first sent, or created if
  // never sent - as Job Profit's month range. The default (this year to this month) is Prague's month, as
  // countedQuotes counts (not the browser's own clock), read after mount, so a page rendered on the
  // server can't disagree with it.
  const [range, setRange] = useState<[string, string] | null>(null);
  useEffect(() => {
    const thisMonth = businessToday().slice(0, 7);
    setRange((r) => r ?? [`${thisMonth.slice(0, 4)}-01`, thisMonth]);
  }, []);
  // A quote and its revisions count once, over every quote and not only the period's: the month is the first sending's.
  const counted = useMemo(() => countedQuotes(quotes), [quotes]);
  // The averages of every quote's year, so choosing another period does not wait for them again.
  const avg = usePeriodAverages(counted.map((q) => Number(q.month.slice(0, 4))).filter(Boolean));

  const priced = useMemo<PricedQuote[]>(
    () =>
      counted
        .filter((q) => range !== null && inMonthRange(q.month, range))
        .sort(newestFirst)
        .map((q) => {
        const totals = computeTotals(q.data, exchange.rates, exchange);
        const selling = toCzkAt(totals.selling, totals.currency, q.month, avg);
        const profit = toCzkAt(totals.profit, totals.currency, q.month, avg);
        return { ...q, totals, czk: selling === null || profit === null ? null : { selling, profit } };
      }),
    [counted, exchange, avg, range],
  );

  // The report counts the quotes that went to the customer (Quotes Sent); only By status lists the unsent ones too.
  // A Lost quote only when it was sent first: one lost straight from Draft never reached the customer (SAL-2876).
  const sent = useMemo(() => priced.filter(wentToCustomer), [priced]);

  // Their figures leave lines out; the report says so instead of passing partial sums for whole ones.
  const incomplete = priced.filter((q) => q.totals.missingRates.length > 0);
  // Quotes whose month has no ČNB average for their currency are not in the CZK sums.
  const unconvertible = priced.filter((q) => q.czk === null);

  const kpis = useMemo<Kpi[]>(() => {
    const total = sent.length;
    const won = sent.filter((q) => q.status === "won");
    const lost = sent.filter((q) => q.status === "lost");
    // Every figure is in CZK here (q.czk): in whole crowns, so the tile holds it.
    const wonRevenue = tileCzk(won.reduce((sum, q) => sum + (q.czk?.selling ?? 0), 0));
    return [
      { label: "Quotes Sent", value: String(total) },
      { label: "Won", value: String(won.length) },
      { label: "Lost", value: String(lost.length) },
      { label: "Revenue (Won)", value: wonRevenue.value, exact: wonRevenue.exact },
      // Money-weighted (S6 / Q11): profit over selling of the quotes sent, in CZK.
      { label: "Margin", value: percentText(weightedMargin(sent.map((q) => q.czk))), hint: "profit ÷ selling" },
      // Named and counted as on the Managers page: won over won + lost, never over every quote sent.
      { label: "Hit rate", value: percentText(hitRate(won.length, lost.length)), hint: `${won.length} won / ${lost.length} lost` },
    ];
  }, [sent]);

  const serviceRows = useMemo<ServiceRow[]>(
    () =>
      groupQuotes(sent, serviceOf).map(([serviceType, g]) => ({
        serviceType,
        quotes: g.quotes,
        won: g.won,
        selling: fmtByCurrency(g.selling),
        profit: fmtByCurrency(g.profit),
        margin: g.margin,
      })),
    [sent],
  );

  // By the status that is shown: a quote whose validity has passed counts as Expired, not as Quoted.
  const statusRows = useMemo<StatusRow[]>(
    () =>
      groupQuotes(priced, (q) => q.status).map(([status, g]) => ({
        status,
        count: g.quotes,
        selling: fmtByCurrency(g.selling),
      })),
    [priced],
  );

  const ownerRows = useMemo<OwnerRow[]>(
    () =>
      groupQuotes(sent, ownerOf).map(([owner, g]) => ({
        owner,
        quotes: g.quotes,
        won: g.won,
        lost: g.lost,
        selling: fmtByCurrency(g.selling),
        margin: g.margin,
        hitRate: hitRate(g.won, g.lost),
      })),
    [sent],
  );

  const ownerColumns: ColumnsType<OwnerRow> = [
    {
      title: "Quoted By",
      dataIndex: "owner",
      // Opens the quotes counted in the row.
      render: (v: string) => <GroupLink onClick={() => setGroup({ by: "owner", value: v })}>{v}</GroupLink>,
    },
    { title: "Quotes Sent", dataIndex: "quotes" },
    { title: "Won", dataIndex: "won" },
    { title: "Lost", dataIndex: "lost" },
    { title: "Selling total", dataIndex: "selling", align: "right", render: money },
    { title: "Margin", dataIndex: "margin", align: "right", render: percentText },
    // Won over won + lost; the Won and Lost columns beside it are the counts.
    { title: "Hit rate", dataIndex: "hitRate", align: "right", render: percentText },
  ];

  const serviceColumns: ColumnsType<ServiceRow> = [
    {
      title: "Freight Mode",
      dataIndex: "serviceType",
      render: (v: string) => <GroupLink onClick={() => setGroup({ by: "service", value: v })}>{serviceTypeLabel(v)}</GroupLink>,
    },
    { title: "Quotes Sent", dataIndex: "quotes" },
    { title: "Won", dataIndex: "won" },
    { title: "Selling total", dataIndex: "selling", align: "right", render: money },
    { title: "Profit", dataIndex: "profit", align: "right", render: money },
    { title: "Margin", dataIndex: "margin", align: "right", render: percentText },
  ];

  const statusColumns: ColumnsType<StatusRow> = [
    {
      title: "Quote Status",
      dataIndex: "status",
      render: (v: string) => {
        const def = QUOTE_STATUS_MAP[v];
        return (
          <span className="text-slate-700">
            <span className={`inline-block w-2 h-2 rounded-full mr-1.5 ${def?.tone.dot ?? ""}`} />
            <GroupLink onClick={() => setGroup({ by: "status", value: v })}>{statusLabel(v)}</GroupLink>
          </span>
        );
      },
    },
    { title: "Count", dataIndex: "count" },
    { title: "Selling total", dataIndex: "selling", align: "right", render: money },
  ];

  // Figures over the quotes that happened to load would be too small, and zeros would be a lie.
  if (isError) return <QuotesLoadError onRetry={() => reload()} />;
  if (isLoading) return <QuotesLoading progress={progress} />;

  // Drafts are priced at today's ČNB rates and the sums use the monthly averages: both must be in.
  if (exchange.isLoading || avg.loading || !range) {
    return (
      <div className="flex items-center justify-center py-16">
        <Spin />
      </div>
    );
  }
  // Averages that could not be read are unknown, not missing: every sum is in CZK at them, so the
  // figures are not shown without them (nor the quotes "without a ČNB monthly average").
  if (avg.isError) {
    return (
      <Alert
        type="error"
        showIcon
        message="ČNB monthly averages could not be loaded"
        description="The report's amounts are in CZK at the average of each quote's month - try again."
        action={
          <Button size="small" onClick={() => avg.reload()}>
            Retry
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className={`flex flex-wrap items-center gap-3 ${CARD} px-4 py-3`}>
        <DatePicker.RangePicker
          picker="month"
          allowClear={false}
          value={[dayjs(`${range[0]}-01`), dayjs(`${range[1]}-01`)]}
          onChange={(v) => v && v[0] && v[1] && setRange([v[0].format("YYYY-MM"), v[1].format("YYYY-MM")])}
          format="MMM YYYY"
        />
        <span className="text-[13px] text-slate-500">A quote counts in the month it was first sent (or created, if never sent)</span>
      </div>
      {/* What the figures cover: the quotes of the period that were really loaded - all of them, or the report would not be shown. */}
      <div className="text-xs text-slate-500">
        {sent.length.toLocaleString("en-US")} quotes sent of {priced.length.toLocaleString("en-US")} in the period: the figures count the quotes
        that went to the customer (Quoted, Feedback, Won, Lost, Expired, Replaced); By status lists the unsent ones too. A quote and its
        revisions count once, as the latest one sent.
      </div>
      <div className="text-xs text-slate-500">
        Amounts in CZK at the ČNB average of the month each quote was first sent (or created). Margin is profit ÷ selling of the quotes together. Hit
        rate is won ÷ (won + lost): open, expired and replaced quotes are not in it, and a quote is Lost only once someone marks it.
      </div>
      {/* Rates that could not be read leave the same lines out, but nothing is missing. */}
      <ExchangeRatesError exchange={exchange} />
      {!exchange.isError && incomplete.length > 0 && (
        <Alert
          type="warning"
          showIcon
          message="Lines in a currency ČNB does not publish are not in the figures below"
          description={`Quotes: ${incomplete.map((q) => q.quoteNumber).join(", ")}.`}
        />
      )}
      {unconvertible.length > 0 && (
        <Alert
          type="warning"
          showIcon
          message="Quotes without a ČNB monthly average for their currency are not in the CZK sums"
          description={`Quotes: ${unconvertible.map((q) => q.quoteNumber).join(", ")}.`}
        />
      )}
      <div className={`${KPI_GRID_CLASS} mb-4`}>
        {kpis.map((k) => (
          <KpiTile key={k.label} label={k.label} value={k.exact ? <span title={k.exact}>{k.value}</span> : k.value} hint={k.hint} />
        ))}
      </div>

      <SectionCard title="By who quoted" bodyClassName="p-0">
        <Table<OwnerRow>
          size="small"
          rowKey="owner"
          dataSource={ownerRows}
          columns={ownerColumns}
          scroll={{ x: 760 }}
          pagination={false}
          locale={{ emptyText: "No quotes sent in the period" }}
        />
      </SectionCard>

      {group && (
        <GroupQuotesDialog
          group={group}
          quotes={(group.by === "status" ? priced : sent).filter((q) => GROUP_KEY[group.by](q) === group.value)}
          onClose={() => setGroup(null)}
        />
      )}

      <SectionCard title="By service type" bodyClassName="p-0">
        <Table<ServiceRow>
          size="small"
          rowKey="serviceType"
          dataSource={serviceRows}
          columns={serviceColumns}
          scroll={{ x: 760 }}
          pagination={false}
          locale={{ emptyText: "No quotes sent in the period" }}
        />
      </SectionCard>

      <SectionCard title="By status" bodyClassName="p-0">
        <Table<StatusRow>
          size="small"
          rowKey="status"
          dataSource={statusRows}
          columns={statusColumns}
          scroll={{ x: 480 }}
          pagination={false}
          locale={{ emptyText: "No quotes in the period" }}
        />
      </SectionCard>
    </div>
  );
}

// The quotes a row of one of the tables counts, newest first, with the figures the report adds up
// for them: selling in CZK at the month's ČNB average and the margin. A reference opens the quote.
// The column the rows were grouped by is left out - it would say the same on every line.
function GroupQuotesDialog({ group, quotes, onClose }: { group: QuoteGroup; quotes: PricedQuote[]; onClose: () => void }) {
  const title = {
    owner: `Quotes of ${group.value}`,
    service: `${serviceTypeLabel(group.value)} quotes`,
    status: `${statusLabel(group.value)} quotes`,
  }[group.by];
  const columns: ColumnsType<PricedQuote> = [
    { title: "Sales Reference", dataIndex: "quoteNumber", width: 170, render: (v: string) => <QuoteRefLink quoteNumber={v} /> },
    { title: "Customer", key: "customer", ellipsis: true, render: (_: unknown, q) => q.data.customerName || "—" },
    ...(group.by === "owner" ? [] : [{ title: "Quoted By", key: "owner", width: 140, ellipsis: true, render: (_: unknown, q: PricedQuote) => ownerOf(q) }]),
    ...(group.by === "service" ? [] : [{ title: "Freight Mode", key: "service", width: 120, ellipsis: true, render: (_: unknown, q: PricedQuote) => serviceTypeLabel(serviceOf(q)) }]),
    ...(group.by === "status" ? [] : [{ title: "Status", key: "status", width: 110, render: (_: unknown, q: PricedQuote) => <QuoteStatusPill status={q.status} /> }]),
    { title: "Created", key: "created", width: 100, render: (_: unknown, q) => <span className="tabular-nums">{formatDate(q.createdAt)}</span> },
    {
      title: "Selling (CZK)",
      key: "selling",
      width: 140,
      align: "right",
      // A quote that sells nothing (yet) shows a dash, as one without CZK figures does, not an empty cell (SAL-2226).
      render: (_: unknown, q) => <span className="tabular-nums">{(q.czk && fmtByCurrency([["CZK", q.czk.selling]])) || "—"}</span>,
    },
    { title: "Margin", key: "margin", width: 80, align: "right", render: (_: unknown, q) => `${marginOf(q)}%` },
  ];
  return (
    <SalesDialog
      open
      size="reading"
      onClose={onClose}
      title={title}
      subtitle={`${quotes.length} ${quotes.length === 1 ? "quote" : "quotes"}, as counted in the report`}
      footer={<Button onClick={onClose}>Close</Button>}
    >
      <Table<PricedQuote>
        size="small"
        rowKey="quoteNumber"
        dataSource={quotes}
        columns={columns}
        tableLayout="fixed"
        scroll={{ x: 760 }}
        pagination={quotes.length > 20 ? { pageSize: 20, size: "small", showSizeChanger: false } : false}
        locale={{ emptyText: "No quotes" }}
      />
    </SalesDialog>
  );
}
