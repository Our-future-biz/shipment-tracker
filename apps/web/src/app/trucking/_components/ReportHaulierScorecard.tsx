"use client";

import { useMemo } from "react";
import Link from "next/link";
import { AppGrid, type AppGridColumn } from "@/components/AppGrid";
import type { HaulierScore } from "@/hooks/useTruckingReports";
import { HINT, LINK } from "@/styles/ui";
import { HAULIER_STATUS_CHIP } from "../_lib/hauliers";
import { acceptedText, claimsText, daysText, haulierStatusLabel, perKgText, sortHauliers } from "../_lib/reports";
import { formatMoney, formatPercent } from "../_lib/tariffs";
import { HaulierStatusChip } from "./HaulierStatusChip";
import { haulierHref } from "./TruckingHauliersTab";

const STATUS_LABELS = (["blocked", "warning", "ok"] as const).map((s) => HAULIER_STATUS_CHIP[s].label);
const byNullable = (a: number | null, b: number | null) => (a ?? -Infinity) - (b ?? -Infinity);

const COLUMNS: AppGridColumn<HaulierScore>[] = [
  {
    key: "name",
    title: "Haulier",
    text: (h) => h.name,
    sorter: (a, b) => a.name.localeCompare(b.name, "cs"),
    render: (_, h) => (
      <Link href={haulierHref(h.haulierCustomerId)} className={`${LINK} font-semibold`}>
        {h.name}
      </Link>
    ),
  },
  { key: "status", title: "Status", text: (h) => haulierStatusLabel(h.status), filterOptions: STATUS_LABELS, render: (_, h) => <HaulierStatusChip status={h.status} /> },
  { key: "trips", title: "Trips", align: "right", text: (h) => String(h.trips), sorter: (a, b) => a.trips - b.trips },
  { key: "partnerLegs", title: "Partner deliveries", align: "right", text: (h) => String(h.partnerLegs), sorter: (a, b) => a.partnerLegs - b.partnerLegs },
  { key: "consignments", title: "Consignments", align: "right", text: (h) => String(h.consignments), sorter: (a, b) => a.consignments - b.consignments },
  // Each haulier on its own leg against its own order (Owl Council 3, M4 · H10).
  { key: "onTime", title: "Delivered on time", align: "right", text: (h) => formatPercent(h.onTimePercent), sorter: (a, b) => byNullable(a.onTimePercent, b.onTimePercent) },
  { key: "pickupOnTime", title: "Picked up on time", align: "right", text: (h) => formatPercent(h.pickupOnTimePercent), sorter: (a, b) => byNullable(a.pickupOnTimePercent, b.pickupOnTimePercent) },
  {
    key: "accepted",
    title: "Accepted",
    align: "right",
    // "No answer by the pick-up day" counts as a refusal; the orders answered are shown of those sent (Test Council S9-Q2).
    text: (h) => acceptedText(h),
    sorter: (a, b) => byNullable(a.acceptedPercent, b.acceptedPercent),
  },
  {
    key: "hoursToConfirm",
    title: "Time to confirm (usual)",
    align: "right",
    text: (h) => (h.hoursToConfirm === null ? "—" : `${h.hoursToConfirm} h`),
    sorter: (a, b) => byNullable(a.hoursToConfirm, b.hoursToConfirm),
  },
  {
    key: "noShows",
    title: "No-shows",
    align: "right",
    text: (h) => String(h.noShows),
    sorter: (a, b) => a.noShows - b.noShows,
    render: (_, h) => (h.noShows > 0 ? <span className="font-semibold text-red-600">{h.noShows}</span> : <span className="text-slate-500">0</span>),
  },
  {
    key: "firstAttempt",
    title: "First attempt",
    align: "right",
    text: (h) => formatPercent(h.firstAttemptPercent),
    sorter: (a, b) => byNullable(a.firstAttemptPercent, b.firstAttemptPercent),
  },
  { key: "daysToPod", title: "Days to POD", align: "right", text: (h) => daysText(h.avgDaysToPod), sorter: (a, b) => byNullable(a.avgDaysToPod, b.avgDaysToPod) },
  { key: "claims", title: "Claims", align: "right", text: (h) => claimsText(h.claims, h.claimedCzk), sorter: (a, b) => a.claimedCzk - b.claimedCzk },
  {
    // Trips cancelled or swapped because the haulier let us down (Owl Council 3, M2 · R6)
    key: "takenOff",
    title: "Let us down",
    align: "right",
    text: (h) => String(h.takenOff),
    sorter: (a, b) => a.takenOff - b.takenOff,
    render: (_, h) => (h.takenOff > 0 ? <span className="font-semibold text-amber-700">{h.takenOff} taken off</span> : <span className="text-slate-500">0</span>),
  },
  { key: "cost", title: "Cost", align: "right", text: (h) => formatMoney(h.costCzk, "CZK"), money: (h) => ({ amount: h.costCzk, currency: "CZK" }), sorter: (a, b) => a.costCzk - b.costCzk },
  { key: "costPerKg", title: "Cost per kg", align: "right", text: (h) => perKgText(h.costPerKg), money: (h) => (h.costPerKg === null ? null : { amount: h.costPerKg, currency: "CZK/kg" }), sorter: (a, b) => byNullable(a.costPerKg, b.costPerKg) },
  {
    key: "invoicesBlocked",
    title: "Invoices blocked",
    align: "right",
    text: (h) => String(h.invoicesBlocked),
    sorter: (a, b) => a.invoicesBlocked - b.invoicesBlocked,
    render: (_, h) => (h.invoicesBlocked > 0 ? <span className="font-semibold text-red-600">{h.invoicesBlocked} blocked</span> : <span className="text-slate-500">0</span>),
  },
  {
    key: "invoiceDifference",
    title: "Invoice differences",
    align: "right",
    text: (h) => formatMoney(h.invoiceDifferenceCzk, "CZK"),
    money: (h) => ({ amount: h.invoiceDifferenceCzk, currency: "CZK" }),
    sorter: (a, b) => a.invoiceDifferenceCzk - b.invoiceDifferenceCzk,
  },
];

interface ReportHaulierScorecardProps {
  hauliers: HaulierScore[];
}

// How each haulier did in the period: service, claims, cost and invoices; a name opens the haulier page.
export const ReportHaulierScorecard = ({ hauliers }: ReportHaulierScorecardProps) => {
  const rows = useMemo(() => sortHauliers(hauliers), [hauliers]);
  return (
    <>
      <AppGrid<HaulierScore>
        columns={COLUMNS}
        rows={rows}
        rowKey={(h) => h.haulierCustomerId}
        storageKey="trucking:reports:hauliers:v1"
        exportFilePrefix="trucking-haulier-scorecard"
        emptyText="No haulier carried a consignment delivered in this period."
      />
      <p className={`m-0 mt-2 ${HINT}`}>
        Status is the haulier&apos;s status now. Cost is the real cost where an approved haulier invoice exists, else the expected cost. Invoice differences are the
        sum of the differences of its approved invoices, either way.
      </p>
    </>
  );
};
