// A sailing's Earnings to take away (Council Outlay 19, F5): one sheet both the CSV and the PDF are
// written from, headed by the day and hour it was read, as the figures move with every cost. Managers
// only, as the tab is. Pure.

import { csvNumber } from "@/lib/csv";
import { formatDate } from "@/lib/date";
import {
  BOX_COST_LABEL,
  amountWords,
  boxCostWords,
  breakEvenWords,
  earningsChecks,
  earningsNotes,
  floorWords,
  invoicedProfit,
  marginWords,
  profitRemarks,
  sailingProfitOf,
  type EarningsAmount,
  type EarningsRow,
  type SailingEarnings,
} from "./earnings";

export interface EarningsHeading {
  service: string;
  sailing: string;
  vessel: string;
  departureDate: string | null;
  containers: string;
}

export interface EarningsSheet {
  title: string;
  service: string;
  facts: string;
  /** "Read 31.12.2026 14:05 - …" */
  readAt: string;
  figures: { label: string; value: string; under: string }[];
  /** Profit at invoiced costs, break-even, the service's minimum: a sentence each. */
  lines: string[];
  /** What makes a total wrong until it is fixed: said on the paper too. */
  warnings: string[];
  costs: { cost: string; amount: string; value: string }[];
  rows: { shipment: string; customer: string; wm: string; revenue: string; own: string; before: string; box: string; profit: string; grey: boolean }[];
  total: { shipment: string; wm: string; revenue: string; own: string; before: string; box: string; profit: string };
}

const inBox = (r: EarningsRow) => r.counted && !r.leftBehind;
const wm = (v: number) => (v > 0 ? v.toLocaleString("en-US", { maximumFractionDigits: 2 }) : "");
const main = (a: EarningsAmount | null) => (a ? amountWords(a).main : "");
const own = (r: { inland: EarningsAmount; other: EarningsAmount }): EarningsAmount => ({
  czk: r.inland.czk + r.other.czk,
  eur: r.inland.eur === null || r.other.eur === null ? null : r.inland.eur + r.other.eur,
});

/** The sheet of a sailing's earnings as they were read at `readAt` ("31.12.2026 14:05"). */
export function earningsSheet(e: SailingEarnings, h: EarningsHeading, readAt: string): EarningsSheet {
  const t = e.totals;
  const known = e.moneyKnown;
  const loaded = t.shipments > 0;
  const figure = (label: string, a: EarningsAmount | null, none: string, more = "") => {
    const words = a && amountWords(a);
    return { label, value: words ? words.main : none, under: [words?.under, more].filter(Boolean).join(" · ") };
  };
  const remarks = known && e.boxCosts.set ? profitRemarks(sailingProfitOf("", e)).join(", ") : "";
  const at = invoicedProfit(e);
  return {
    title: `Earnings of ${h.sailing}`,
    service: h.service,
    facts: [h.vessel === h.sailing ? "" : h.vessel, h.departureDate ? `departure ${formatDate(h.departureDate)}` : "no departure date", h.containers].filter(Boolean).join(" · "),
    readAt: `Read ${readAt}. The figures move with the shipments' costs and invoices. For managers only.`,
    figures: [
      figure("Revenue", known ? t.selling : null, "Not known"),
      figure("Inland delivery and other costs", known ? own(t) : null, "Not known"),
      figure("Box costs", t.boxCosts, "Not set"),
      figure("Profit", known && loaded ? t.profit : null, !known ? "Not known" : loaded ? "No box costs yet" : "Nothing loaded", [t.marginPct === null || !loaded ? "" : `margin ${marginWords(t.marginPct)}`, remarks].filter(Boolean).join(" · ")),
    ],
    lines: [at ? `Profit at invoiced costs: ${at.main} (${at.note}).` : "", known ? (breakEvenWords(e) ?? "") : "", floorWords(e)].filter(Boolean),
    warnings: earningsChecks(e).filter((c) => c.wrong).map((c) => c.text),
    costs: e.boxCosts.containers.flatMap((c) =>
      c.lines.map((l) => ({
        cost: `${BOX_COST_LABEL[l.kind]}${e.boxCosts.containers.length > 1 ? `, container ${c.containerNo}` : ""}`,
        amount: boxCostWords(l.amount, l.currency),
        value: l.amount === null ? "" : l.czk === null ? "No rate" : main({ czk: l.czk, eur: e.boxCosts.eurRate ? l.czk / e.boxCosts.eurRate : null }),
      })),
    ),
    rows: e.rows.map((r) => ({
      shipment: r.jobNumber || "(no number yet)",
      customer: r.customer ?? "",
      wm: wm(r.freightTons),
      revenue: r.moneyKnown ? main(r.selling) : "not read",
      own: r.moneyKnown ? main(own(r)) : "",
      before: r.moneyKnown ? main(r.beforeBox) : "",
      box: main(r.boxShare ?? null),
      profit: r.moneyKnown ? main(r.profit ?? null) : "",
      grey: !inBox(r),
    })),
    total: {
      shipment: `Total, ${t.shipments} ${t.shipments === 1 ? "shipment" : "shipments"}`,
      wm: wm(t.freightTons),
      revenue: known ? main(t.selling) : "",
      own: known ? main(own(t)) : "",
      before: known ? main(t.beforeBox) : "",
      box: main(t.boxCosts),
      profit: known && loaded ? main(t.profit) : "",
    },
  };
}

const fixed = (v: number | null) => (v === null ? "" : csvNumber(v.toFixed(2)));
const pair = (a: EarningsAmount | null | undefined, known = true): string[] => (a && known ? [fixed(a.eur), fixed(a.czk)] : ["", ""]);

/**
 * The same as CSV cells: a line for each shipment and their total, each with the day it was read, the service and the
 * sailing, so lines of several sailings can be put under one another; then the box costs, and the profit both ways.
 * An amount in EUR and in CZK, each in a column of its own. A shipment that is not counted says so.
 */
export function earningsCells(e: SailingEarnings, h: EarningsHeading, readAt: string): string[][] {
  const t = e.totals;
  const lead = [readAt, h.service, h.sailing, h.departureDate ?? ""];
  const money = ["Revenue", "Inland delivery", "Other costs", "Earned before box", "Box cost share", "Profit"].flatMap((m) => [`${m} EUR`, `${m} CZK`]);
  const at = e.atInvoiced;
  return [
    ["Read", "Service", "Sailing", "Departure", "Shipment", "Customer", "Counted", "W/M", ...money, "Notes"],
    ...e.rows.map((r) => [
      ...lead,
      r.jobNumber,
      r.customer ?? "",
      r.leftBehind ? "no, Short-shipped" : r.counted ? "yes" : "no, cancelled",
      csvNumber(r.freightTons),
      ...[r.selling, r.inland, r.other, r.beforeBox].flatMap((a) => pair(a, r.moneyKnown)),
      ...pair(r.boxShare),
      ...pair(r.profit, r.moneyKnown),
      earningsNotes(r).map((n) => n.text).join("; "),
    ]),
    [
      ...lead,
      "Total",
      "",
      String(t.shipments),
      csvNumber(t.freightTons),
      ...[t.selling, t.inland, t.other, t.beforeBox].flatMap((a) => pair(a, e.moneyKnown)),
      ...pair(t.boxCosts),
      ...pair(t.shipments > 0 ? t.profit : null, e.moneyKnown),
      earningsChecks(e).filter((c) => c.wrong).map((c) => c.text).join(" "),
    ],
    [],
    ["Box costs", "Container", "Amount", "Currency", "Value CZK", "Note"],
    ...e.boxCosts.containers.flatMap((c) => c.lines.map((l) => [BOX_COST_LABEL[l.kind], String(c.containerNo), fixed(l.amount), l.amount === null ? "" : l.currency, fixed(l.czk), l.amount === null ? "Not set" : l.note])),
    ...(at ? [[], ["Profit at invoiced costs", "Costs invoiced", "Of", "EUR", "CZK", "Margin %"], ["", String(at.invoiced), String(at.costs), ...pair(at.profit), at.marginPct === null ? "" : csvNumber(at.marginPct)]] : []),
  ];
}

/** "Earnings_WEEK_52_2026-12-31": the sailing and the day it was read. */
export const earningsFileName = (h: Pick<EarningsHeading, "sailing">, day: string): string =>
  ["Earnings", h.sailing.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, ""), day].filter(Boolean).join("_");
