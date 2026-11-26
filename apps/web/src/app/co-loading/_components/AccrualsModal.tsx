"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Select, Spin } from "antd";
import { AppModal } from "@/components/AppModal";
import { useCoLoadingAccruals } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { businessToday, formatDate } from "@/lib/date";
import { fmtMoney } from "@/lib/money";
import { BTN, HINT, LABEL_TEXT, LINK, TD, TH } from "@/styles/ui";
import { ACCRUAL_GROUP_HINT, ACCRUAL_GROUP_LABEL, accrualCells, accrualFileName, accrualRemarks, lastMonth, monthChoices, monthWords, type AccrualGroup, type AccrualRow } from "../_lib/accruals";

const GROUPS: AccrualGroup[] = ["nothing_booked", "part_booked", "no_costs", "not_read"];

const money = (a: { czk: number; eur: number | null } | null) =>
  a === null ? <span className="text-slate-400">—</span> : (
    <>
      {fmtMoney(a.czk, "CZK", true)}
      {a.eur !== null && <div className="text-[11px] text-slate-500">{fmtMoney(a.eur, "EUR", true)}</div>}
    </>
  );

// The month-end accrual list, for managers (Owl Council 2, F10): the list finance needs on the third
// day of a month. The month's departed sailings of every service whose box costs are estimated and not
// booked in full on their shipments yet - accrue the estimate, or the rest of it - and those with no
// box costs at all. In CZK, the ledger's currency, with EUR beside. Downloaded as CSV; the app books
// nothing.
export function AccrualsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const today = businessToday();
  const [month, setMonth] = useState(() => lastMonth(today));
  useEffect(() => {
    if (open) setMonth(lastMonth(businessToday()));
  }, [open]);
  const { accruals, isLoading, isError, error, refetch } = useCoLoadingAccruals(month, open);

  return (
    <AppModal
      open={open}
      onClose={onClose}
      size="xlarge"
      title="Month-end accruals"
      subtitle="Co-Loading sailings that departed in the month, of every service, whose box costs are not booked in full yet. The app books nothing: it lists."
      footer={
        <div className="flex justify-end gap-2">
          <Button disabled={!accruals || accruals.rows.length === 0} onClick={() => accruals && downloadCsv(accrualFileName(accruals.month), accrualCells(accruals))}>
            Download CSV
          </Button>
          <Button type="primary" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex items-center gap-2">
          <span className={LABEL_TEXT}>Month</span>
          <Select
            aria-label="Month"
            value={month}
            onChange={setMonth}
            options={monthChoices(today).map((m) => ({ value: m, label: monthWords(m) }))}
            className="w-[200px]"
          />
        </label>
        {isLoading ? (
          <div className="flex justify-center p-10">
            <Spin />
          </div>
        ) : isError || !accruals ? (
          <p className="m-0 flex flex-wrap items-center gap-2 text-[13px] text-slate-700" role="alert">
            The accruals could not be worked out - {apiErrorMessage(error)}.
            <button type="button" className={BTN} onClick={() => void refetch()}>
              Try again
            </button>
          </p>
        ) : (
          <>
            <p className="m-0 text-[13px] font-medium text-slate-800">
              {accruals.sailings === 0
                ? `No sailing departed in ${monthWords(accruals.month)}${accruals.monthOpen ? " so far" : ""}.`
                : `${accruals.sailings === 1 ? "1 sailing" : `${accruals.sailings} sailings`} departed in ${monthWords(accruals.month)}${accruals.monthOpen ? ` up to ${formatDate(accruals.to)}` : ""}: ${
                    accruals.bookedInFull === 0 ? "none is" : accruals.bookedInFull === 1 ? "1 is" : `${accruals.bookedInFull} are`
                  } booked in full, ${accruals.rows.length === 0 ? "none needs" : accruals.rows.length === 1 ? "1 needs" : `${accruals.rows.length} need`} a look. To accrue: ${fmtMoney(accruals.toAccrueCzk, "CZK", true)}.`}
            </p>
            {accruals.monthOpen && <p className={`${HINT} m-0`}>The month is not over: sailings still to depart in it are not on the list yet.</p>}
            {GROUPS.map((group) => {
              const rows = accruals.rows.filter((r) => r.group === group);
              return rows.length === 0 ? null : <AccrualGroupTable key={group} group={group} rows={rows} />;
            })}
          </>
        )}
        <p className={`${HINT} m-0`}>
          The estimate is the sailing&apos;s box costs, at its departure day&apos;s ČNB rates. Booked is what its shipments&apos; Costs carry for the box: their own freight and local
          charges and the Master Job&apos;s shares. A sailing is booked in full once that is within a crown of the estimate.
        </p>
      </div>
    </AppModal>
  );
}

function AccrualGroupTable({ group, rows }: { group: AccrualGroup; rows: AccrualRow[] }) {
  return (
    <section aria-label={ACCRUAL_GROUP_LABEL[group]} className="flex flex-col gap-1">
      <h4 className="m-0 text-[13px] font-semibold text-slate-900">
        {ACCRUAL_GROUP_LABEL[group]} <span className="font-normal text-slate-500">· {rows.length}</span>
      </h4>
      <p className={`${HINT} m-0`}>{ACCRUAL_GROUP_HINT[group]}</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] border-collapse">
          <thead>
            <tr>
              <th className={TH}>Sailing</th>
              <th className={`${TH} w-[180px]`}>Service</th>
              <th className={`${TH} w-[110px]`}>Departure</th>
              <th className={`${TH} w-[80px] text-right`}>Boxes</th>
              <th className={`${TH} w-[140px] text-right`}>Estimate</th>
              <th className={`${TH} w-[140px] text-right`}>Booked</th>
              <th className={`${TH} w-[140px] text-right`}>To accrue</th>
              <th className={`${TH} w-[200px]`}>Remarks</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.sailingId}>
                <td className={TD}>
                  <Link href={`/co-loading/${r.serviceId}/sailings/${r.sailingId}?tab=earnings`} className={`${LINK} font-semibold`}>
                    {r.name || "—"}
                  </Link>
                </td>
                <td className={TD}>{r.serviceName || "—"}</td>
                <td className={`${TD} tabular-nums`}>{formatDate(r.departureDate)}</td>
                <td className={`${TD} text-right tabular-nums`}>{r.containers}</td>
                <td className={`${TD} text-right tabular-nums`}>{money(r.estimate)}</td>
                <td className={`${TD} text-right tabular-nums`}>{money(r.booked)}</td>
                <td className={`${TD} text-right tabular-nums font-semibold`}>{money(r.toAccrue)}</td>
                <td className={`${TD} text-[12px]`}>{accrualRemarks(r).join(" · ") || <span className="text-slate-400">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
