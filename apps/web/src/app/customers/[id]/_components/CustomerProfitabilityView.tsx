"use client";

import { useMemo } from "react";
import type { ReactNode } from "react";
import { Spin } from "antd";
import { RightOutlined } from "@ant-design/icons";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { SectionCard } from "@/components/SectionCard";
import { CUSTOMER_SHIPMENTS_LIMIT, useCustomerShipments } from "@/hooks/useCustomerShipments";
import { useAllCustomerShipmentFinancials } from "@/hooks/useCustomerShipmentFinancials";
import { isCancelled } from "@/app/shipments/_components/cancelReason";
import type { CustomerItem } from "@/hooks/useCustomers";
import { CHART_COLORS } from "../../_lib/constants";
import { fmtMoney } from "../../_lib/customerMoney";
import { profitability } from "./profitability";
import { CustomerKpiTile, KPI_GRID_CLASS, profitTone } from "./CustomerKpiTile";
import { EMPTY, LINK } from "@/styles/ui";

const compactNumber = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const formatAxisValue = (value: number) => compactNumber.format(value);
// The profit line's scale always takes in 0, so the zero line shows and a loss sits below it, even when every
// month is a loss (recharts would otherwise fit the scale to the losses alone, every label the same).
const WITH_ZERO: [(min: number) => number, (max: number) => number] = [(min) => Math.min(0, min), (max) => Math.max(0, max)];

// Chart chrome stays quiet (hairline slate grid, small slate text) so the bars and the line are the only colour.
const CHART_BOX_CLASS = "h-[260px]";
const CHART_MARGIN = { top: 8, right: 8, bottom: 0, left: 0 };
const GRID_STROKE = CHART_COLORS.grid;
const BASELINE_STROKE = CHART_COLORS.baseline;
const AXIS_TICK = { fontSize: 11, fill: CHART_COLORS.axis };
const AXIS_LINE = { stroke: GRID_STROKE };
const TOOLTIP_CONTENT_STYLE = { borderRadius: 8, border: `1px solid ${GRID_STROKE}`, fontSize: 12 };
const TOOLTIP_LABEL_STYLE = { color: CHART_COLORS.label, fontWeight: 600 };
// Tooltip rows are printed in ink; recharts would otherwise colour them like their series, which is hard to read.
const TOOLTIP_ITEM_STYLE = { color: CHART_COLORS.ink };
const LEGEND_STYLE = { fontSize: 12 };
// Rounded at the value end, square at the baseline.
const BAR_RADIUS: [number, number, number, number] = [4, 4, 0, 0];
const MAX_BAR_SIZE = 24;
const LINE_DOT = { r: 4, fill: CHART_COLORS.profit, stroke: CHART_COLORS.dotRing, strokeWidth: 2 };

const renderLegendLabel = (value: string) => <span className="text-slate-700">{value}</span>;

interface CustomerProfitabilityViewProps {
  customer: CustomerItem;
  onSelectTab: (key: string) => void;
}

// Finance sub-view "Profitability": total cost, average profit per shipment, and how money moved month by month.
// Cancelled shipments are left out.
export function CustomerProfitabilityView({ customer, onSelectTab }: CustomerProfitabilityViewProps) {
  const { shipments, isCapped, isLoading: shipmentsLoading, isError: shipmentsFailed } = useCustomerShipments(customer.id);
  const currency = customer.currency || "CZK";
  // Cancelled jobs earn nothing, as on the customer's list.
  const live = useMemo(() => shipments.filter((s) => !isCancelled(s.status)), [shipments]);
  const ids = useMemo(() => live.map((s) => s.id), [live]);
  // Revenue and cost are each job's Costs, as the Shipments tab shows them - not the selling and buying typed on
  // the shipment itself, which never follow the real costs (CDB-0468).
  const financials = useAllCustomerShipmentFinancials(customer.id, ids, currency);
  const isLoading = shipmentsLoading || financials.isLoading;
  const isError = shipmentsFailed || financials.isError;
  const ready = !isLoading && !isError;
  const { monthly, totalCost, avgProfit, unvalued } = useMemo(() => profitability(live, financials.items ?? []), [live, financials.items]);

  const formatTooltipValue = (value: unknown) => fmtMoney(Number(value), currency);

  const handleViewShipments = () => onSelectTab("shipments");

  let chartPlaceholder: ReactNode = null;
  if (isLoading) {
    chartPlaceholder = (
      <div className="h-full flex items-center justify-center">
        <Spin />
      </div>
    );
  } else if (isError) {
    chartPlaceholder = <div className="h-full flex items-center justify-center text-[13px] text-slate-400">Could not load the figures.</div>;
  } else if (monthly.length === 0) {
    chartPlaceholder = <div className="h-full flex items-center justify-center text-[13px] text-slate-400">No shipments to chart yet</div>;
  }

  return (
    <div className="space-y-5">
      <div className={KPI_GRID_CLASS}>
        <CustomerKpiTile label="Total cost" value={ready && totalCost !== null ? fmtMoney(totalCost, currency) : <span className={EMPTY}>—</span>} />
        <CustomerKpiTile
          label="Avg profit / shipment"
          value={!ready || avgProfit === null ? <span className={EMPTY}>—</span> : fmtMoney(avgProfit, currency)}
          tone={!ready || avgProfit === null ? undefined : profitTone(avgProfit)}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <SectionCard title="Revenue vs cost vs profit — monthly">
          <div className={CHART_BOX_CLASS}>
            {chartPlaceholder ?? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthly} margin={CHART_MARGIN} barGap={2}>
                  <CartesianGrid vertical={false} stroke={GRID_STROKE} />
                  <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={AXIS_LINE} />
                  <YAxis width={48} tick={AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={formatAxisValue} />
                  <Tooltip
                    formatter={formatTooltipValue}
                    cursor={{ fill: CHART_COLORS.cursor }}
                    contentStyle={TOOLTIP_CONTENT_STYLE}
                    labelStyle={TOOLTIP_LABEL_STYLE}
                    itemStyle={TOOLTIP_ITEM_STYLE}
                  />
                  <Legend iconType="square" iconSize={10} wrapperStyle={LEGEND_STYLE} formatter={renderLegendLabel} itemSorter={null} />
                  <ReferenceLine y={0} stroke={BASELINE_STROKE} />
                  <Bar dataKey="revenue" name="Revenue" fill={CHART_COLORS.revenue} radius={BAR_RADIUS} maxBarSize={MAX_BAR_SIZE} />
                  <Bar dataKey="cost" name="Cost" fill={CHART_COLORS.cost} radius={BAR_RADIUS} maxBarSize={MAX_BAR_SIZE} />
                  <Bar dataKey="profit" name="Profit" fill={CHART_COLORS.profit} radius={BAR_RADIUS} maxBarSize={MAX_BAR_SIZE} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </SectionCard>

        <SectionCard title="Profit trend">
          <div className={CHART_BOX_CLASS}>
            {chartPlaceholder ?? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={monthly} margin={CHART_MARGIN}>
                  <CartesianGrid vertical={false} stroke={GRID_STROKE} />
                  <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={AXIS_LINE} />
                  <YAxis width={48} tick={AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={formatAxisValue} domain={WITH_ZERO} />
                  <Tooltip
                    formatter={formatTooltipValue}
                    cursor={{ stroke: CHART_COLORS.cursorLine }}
                    contentStyle={TOOLTIP_CONTENT_STYLE}
                    labelStyle={TOOLTIP_LABEL_STYLE}
                    itemStyle={TOOLTIP_ITEM_STYLE}
                  />
                  <ReferenceLine y={0} stroke={BASELINE_STROKE} />
                  <Line
                    type="linear"
                    dataKey="profit"
                    name="Profit"
                    stroke={CHART_COLORS.profit}
                    strokeWidth={2}
                    dot={LINE_DOT}
                    activeDot={{ r: 5 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </SectionCard>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-slate-400">
        <span>
          Months follow each shipment&apos;s ETA, or its creation date when it has none.
          {isCapped && ` Figures cover the newest ${CUSTOMER_SHIPMENTS_LIMIT} shipments.`}
          {ready && unvalued > 0 && ` ${unvalued} ${unvalued === 1 ? "shipment" : "shipments"} could not be valued at a ČNB rate: left out of the charts, and no total is shown.`}
        </span>
        <button
          type="button"
          onClick={handleViewShipments}
          className={`flex items-center gap-1 p-0 border-none bg-transparent text-[13px] font-semibold cursor-pointer ${LINK}`}
        >
          View shipments
          <RightOutlined className="text-[10px]" />
        </button>
      </div>
    </div>
  );
}
