"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Popconfirm, Select, Spin } from "antd";
import { AppModal } from "@/components/AppModal";
import { useCoLoadingAccruals, useSailingInvoicesIn } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { businessToday, formatDate } from "@/lib/date";
import { fmtMoney } from "@/lib/money";
import { useMessages } from "@/lib/toast";
import { BTN, HINT, LABEL_TEXT, LINK, TD, TH } from "@/styles/ui";
import {
  ACCRUALS_EXPLAINED,
  BOX_COST_WORDS,
  MONTH_OPEN_HINT,
  accrualBasisWords,
  accrualCells,
  accrualFileName,
  accrualRemarks,
  accrualsSummary,
  accrualTables,
  currencyWords,
  earlierNotes,
  extrasTotalWords,
  extrasWords,
  fromMonthWords,
  invoicesInConfirmWords,
  invoicesInCosts,
  invoicesInDoneWords,
  invoicesInRequest,
  invoicesInTickedWords,
  lastMonth,
  moneyCell,
  monthChoices,
  monthWords,
  notAllReadWords,
  type AccrualRow,
} from "../_lib/accruals";

/**
 * An amount as the list shows it: each currency as booked (Test Council S2-Q4), with CZK at the estimate's rates under it;
 * the CZK figure alone where no currency figure is given (Review money minor 2).
 */
const Money = ({ inCurrencies, value, strong = false }: { inCurrencies: string; value: { czk: number } | null; strong?: boolean }) => {
  const cell = moneyCell(inCurrencies, value);
  return !cell ? (
    <span className="text-slate-400">—</span>
  ) : (
    <>
      <div className={strong ? "font-semibold" : undefined}>{cell.main}</div>
      {cell.under && <div className="text-[11px] text-slate-500">{cell.under}</div>}
    </>
  );
};

// The month-end accrual list, for managers (Owl Council 2, F10): the list finance needs on the third
// day of a month. The sailings of every service whose box's tax date is in the month (Test Council
// S2-Q1) whose box costs are not invoiced in full yet - accrue the estimate, or the rest of it - and
// those with no box costs at all; each box cost judged by itself, a difference from the estimate only
// shown (S2-04). In each currency as booked, CZK beside (S2-Q4). Downloaded as CSV; the app books
// nothing.
export function AccrualsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const today = businessToday();
  const [month, setMonth] = useState(() => lastMonth(today));
  useEffect(() => {
    if (open) setMonth(lastMonth(businessToday()));
  }, [open]);
  const { accruals, isLoading, isError, error, refetch } = useCoLoadingAccruals(month, open);
  const extras = accruals ? extrasTotalWords(accruals) : "";

  return (
    <AppModal
      open={open}
      onClose={onClose}
      size="xlarge"
      title="Month-end accruals"
      subtitle="Co-Loading boxes of every service whose tax date is in the month - an import box by its arrival, an export box by its departure - and whose box costs are not invoiced in full yet, or whose shipments are not invoiced to their customers. The app books nothing: it lists."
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
            <p className="m-0 text-[13px] font-medium text-slate-800">{accrualsSummary(accruals)}</p>
            {notAllReadWords(accruals) && (
              <p className="m-0 text-[13px] font-medium text-amber-800" role="alert">
                {notAllReadWords(accruals)}
              </p>
            )}
            {earlierNotes(accruals).map((note) => (
              <p key={note} className="m-0 text-[13px] text-amber-800">
                {note}
              </p>
            ))}
            {/* Review money minor 3: the Master Job's extras with no invoice, which Accounts Payable's Expected accrues. */}
            {extras && <p className="m-0 text-[13px] text-amber-800">{extras}</p>}
            {accruals.monthOpen && <p className={`${HINT} m-0`}>{MONTH_OPEN_HINT}</p>}
            {/* The month's own boxes by group, then those of earlier months still open (Review money M3, the owner's "yes"). */}
            {accrualTables(accruals).map((t) => (
              <AccrualGroupTable key={t.group} label={t.label} hint={t.hint} rows={t.rows} />
            ))}
          </>
        )}
        <p className={`${HINT} m-0`}>{ACCRUALS_EXPLAINED}</p>
      </div>
    </AppModal>
  );
}

// A group of the list's rows; the boxes of earlier months still open each say their month and how they stand (Review money M3).
function AccrualGroupTable({ label, hint, rows }: { label: string; hint: string; rows: AccrualRow[] }) {
  return (
    <section aria-label={label} className="flex flex-col gap-1">
      <h4 className="m-0 text-[13px] font-semibold text-slate-900">
        {label} <span className="font-normal text-slate-500">· {rows.length}</span>
      </h4>
      <p className={`${HINT} m-0`}>{hint}</p>
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[1500px] border-collapse">
          <thead>
            <tr>
              {/* Kept in view while the table is moved sideways. */}
              <th className={`${TH} sticky left-0 z-10 bg-white`}>Sailing</th>
              <th className={`${TH} w-[160px]`}>Service</th>
              <th className={`${TH} w-[130px]`}>Accrued by</th>
              <th className={`${TH} w-[60px] text-right`}>Boxes</th>
              <th className={`${TH} w-[140px] text-right`}>Estimate</th>
              <th className={`${TH} w-[140px] text-right`}>Invoiced</th>
              <th className={`${TH} w-[130px] text-right`} title="Estimates typed on the Master Job and on the shipments' own Costs, with no invoice yet: Accounts Payable's Expected list accrues them, so they are taken off To accrue.">
                On AP&apos;s Expected
              </th>
              <th className={`${TH} w-[140px] text-right`}>To accrue</th>
              <th className={`${TH} w-[120px] text-right`} title="Demurrage, storage and the like on the Master Job with no invoice yet: no box costs, outside the box's total. Accounts Payable's Expected list accrues them.">
                Master Job extras
              </th>
              <th className={`${TH} w-[110px] text-right`}>Difference</th>
              <th className={`${TH} w-[120px] text-right`} title="What the customers of the shipments in the box are to be invoiced, in CZK at each shipment's own rate.">
                Revenue
              </th>
              <th className={`${TH} w-[120px] text-right`}>Revenue invoiced</th>
              <th className={`${TH} w-[120px] text-right`} title="No open invoice has it yet. Below 0, a credit note is owed.">
                To invoice
              </th>
              <th className={`${TH} w-[190px]`}>Remarks</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.sailingId}>
                <td className={`${TD} sticky left-0 z-10 bg-white`}>
                  <Link href={`/co-loading/${r.serviceId}/sailings/${r.sailingId}?tab=earnings`} className={`${LINK} font-semibold`}>
                    {r.name || "—"}
                  </Link>
                </td>
                <td className={TD}>{r.serviceName || "—"}</td>
                <td className={`${TD} tabular-nums`}>
                  {/* A box with no date at all is in the running month (Review money minor 8): no day to show. */}
                  {r.accrualBasis === "none" ? <span className="text-slate-400">—</span> : formatDate(r.accrualDate ?? r.departureDate)}
                  <div className="text-[11px] text-slate-500">{accrualBasisWords(r)}</div>
                  {r.fromMonth && <div className="text-[11px] font-medium text-amber-800">{fromMonthWords(r)}</div>}
                </td>
                <td className={`${TD} text-right tabular-nums`}>{r.containers}</td>
                <td className={`${TD} text-right tabular-nums`}>
                  <Money inCurrencies={currencyWords(r, "estimate")} value={r.estimate} />
                </td>
                <td className={`${TD} text-right tabular-nums`}>
                  <Money inCurrencies={currencyWords(r, "booked")} value={r.booked} />
                </td>
                <td className={`${TD} text-right tabular-nums`}>
                  <Money inCurrencies={currencyWords(r, "onExpected")} value={r.onExpected ?? null} />
                </td>
                <td className={`${TD} text-right tabular-nums`}>
                  <Money inCurrencies={r.toAccrue === null ? "" : currencyWords(r, "toAccrue")} value={r.toAccrue} strong />
                </td>
                {/* Review money minor 3: outside the box's total; Accounts Payable's Expected accrues them. */}
                <td className={`${TD} text-right tabular-nums`}>{extrasWords(r) ? <span className="text-amber-800">{extrasWords(r)}</span> : <span className="text-slate-400">—</span>}</td>
                <td className={`${TD} text-right tabular-nums ${r.variance && r.variance.czk < 0 ? "!text-emerald-700" : r.variance ? "!text-red-600" : ""}`}>
                  {r.variance ? fmtMoney(r.variance.czk, "CZK", true) : <span className="text-slate-400">—</span>}
                </td>
                {/* Both sides of the month (Council Outlay 19, F3): the box's revenue beside its costs. */}
                <td className={`${TD} text-right tabular-nums`}>
                  <Money inCurrencies="" value={r.revenue?.total ?? null} />
                </td>
                <td className={`${TD} text-right tabular-nums`}>
                  <Money inCurrencies="" value={r.revenue?.invoiced ?? null} />
                </td>
                <td className={`${TD} text-right tabular-nums ${r.revenue && r.revenue.openShipments > 0 ? "!text-amber-800" : ""}`}>
                  <Money inCurrencies="" value={r.revenue?.toInvoice ?? null} strong={(r.revenue?.openShipments ?? 0) > 0} />
                </td>
                <td className={`${TD} text-[12px]`}>
                  {accrualRemarks(r).join(" · ") || <span className="text-slate-400">—</span>}
                  <InvoicesInActions row={r} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// A manager's "All invoices are in" of a box cost (Review 2 money M2, the owner's answer "Yes, add the tick"): offered on
// a cost with an invoice and something still to accrue, and taken back with Undo. The list is managers' only. Whatever
// the answer, the list is read again (the hook), so a tick refused over invoices changed meanwhile shows them as they are.
function InvoicesInActions({ row }: { row: AccrualRow }) {
  const invoicesIn = useSailingInvoicesIn();
  const message = useMessages();
  const costs = invoicesInCosts(row);
  if (costs.length === 0) return null;
  const run = async (cost: AccrualRow["costs"][number], confirmed: boolean) => {
    try {
      await invoicesIn.mutateAsync(invoicesInRequest(row, cost, confirmed));
      message.success(invoicesInDoneWords(cost.kind, confirmed));
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };
  return (
    <div className="mt-1.5 flex flex-col gap-1">
      {costs.map(({ cost, offer, holds }) => (
        <div key={cost.kind} className="flex flex-wrap items-center gap-2">
          <span className="text-slate-600">{BOX_COST_WORDS[cost.kind]}:</span>
          {holds && <span className="text-emerald-700">{invoicesInTickedWords(cost.invoicesIn!)}</span>}
          {offer.tick && (
            <Popconfirm
              title={`All invoices of ${BOX_COST_WORDS[cost.kind]} are in?`}
              description={invoicesInConfirmWords(cost.kind, row.name)}
              okText="All invoices are in"
              cancelText="Not yet"
              onConfirm={() => void run(cost, true)}
            >
              <button type="button" className={BTN} disabled={invoicesIn.isPending}>
                All invoices are in
              </button>
            </Popconfirm>
          )}
          {offer.undo && (
            <button type="button" className={LINK} disabled={invoicesIn.isPending} onClick={() => void run(cost, false)}>
              Undo
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
