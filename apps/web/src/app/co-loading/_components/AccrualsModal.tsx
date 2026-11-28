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
  ACCRUAL_GROUP_HINT,
  ACCRUAL_GROUP_LABEL,
  ACCRUAL_GROUPS,
  BOX_COST_WORDS,
  EARLIER_HINT,
  EARLIER_LABEL,
  accrualBasisWords,
  accrualCells,
  accrualFileName,
  accrualRemarks,
  currencyWords,
  earlierNotes,
  earlierRows,
  extrasTotalWords,
  extrasWords,
  fromMonthWords,
  invoicesInConfirmWords,
  invoicesInOffer,
  invoicesInTickedWords,
  lastMonth,
  moneyCell,
  monthChoices,
  monthWords,
  needLookCount,
  ownRows,
  toAccrueHeadline,
  type AccrualGroup,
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
  const needLook = accruals ? needLookCount(accruals) : 0;
  const extras = accruals ? extrasTotalWords(accruals) : "";
  // Review money M3 (the owner's "yes"): the boxes of earlier months still open, in a group of their own after the month's.
  const earlier = accruals ? earlierRows(accruals) : [];

  return (
    <AppModal
      open={open}
      onClose={onClose}
      size="xlarge"
      title="Month-end accruals"
      subtitle="Co-Loading boxes of every service whose tax date is in the month - an import box by its arrival, an export box by its departure - and whose box costs are not invoiced in full yet. The app books nothing: it lists."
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
                ? `No box is in ${monthWords(accruals.month)}${accruals.monthOpen ? " so far" : ""}.`
                : `${accruals.sailings === 1 ? "1 box" : `${accruals.sailings} boxes`} in ${monthWords(accruals.month)}${accruals.monthOpen ? ` up to ${formatDate(accruals.to)}` : ""}: ${
                    accruals.bookedInFull === 0 ? "none is" : accruals.bookedInFull === 1 ? "1 is" : `${accruals.bookedInFull} are`
                  } invoiced in full, ${needLook === 0 ? "none needs" : needLook === 1 ? "1 needs" : `${needLook} need`} a look.`}{" "}
              {earlier.length > 0 && `${earlier.length === 1 ? "1 box" : `${earlier.length} boxes`} of earlier months ${earlier.length === 1 ? "is" : "are"} still open. `}
              {(accruals.sailings > 0 || earlier.length > 0) && toAccrueHeadline(accruals)}
            </p>
            {earlierNotes(accruals).map((note) => (
              <p key={note} className="m-0 text-[13px] text-amber-800">
                {note}
              </p>
            ))}
            {/* Review money minor 3: the Master Job's extras with no invoice are on no list that accrues. */}
            {extras && <p className="m-0 text-[13px] text-amber-800">{extras}</p>}
            {accruals.monthOpen && <p className={`${HINT} m-0`}>The month is not over: boxes whose day is still to come in it are not on the list yet.</p>}
            {ACCRUAL_GROUPS.map((group) => {
              const rows = ownRows(accruals).filter((r) => r.group === group);
              return rows.length === 0 ? null : <AccrualGroupTable key={group} group={group} rows={rows} />;
            })}
            {earlier.length > 0 && <AccrualGroupTable group="earlier" rows={earlier} />}
          </>
        )}
        <p className={`${HINT} m-0`}>
          A box is in the month of its tax date: an import box by its arrival (the actual one once its shipments carry it, else the estimated one), an export box by its departure.
          One that left with no departure date and no date on its shipments goes by the day it was set to Departed, else its cut-off date.
          Invoiced is what the carrier&apos;s and agents&apos; invoices come to: real costs on the sailing&apos;s Master Job, or on the shipments&apos; own Costs where the Master Job has no
          line of that cost - an estimate is not an invoice, and the Master Job&apos;s extras (demurrage, storage, …) are not box costs: they are shown apart and accrued nowhere in the
          app. Origin Costs, Ocean Freight and Destination Costs are each judged by themselves: once one is invoiced nothing of it is accrued, and a difference from its estimate is
          only shown - unless its invoices are far below the estimate (more than a quarter, or on a box of several containers most of one container&apos;s): then one invoice may
          still be to come, and what it is short by is accrued until it is in - or until a manager ticks &quot;All invoices are in&quot; on it, which holds while its invoices stay
          as they are. Estimates on the shipments&apos; own Costs are on Accounts Payable&apos;s Expected list, which accrues
          them: they are taken off here. CZK at the ČNB rates of the departure day, which value the estimate.
          A box stays on every later month&apos;s list until it is invoiced in full or its open costs are ticked &quot;All invoices are in&quot;, so a month&apos;s accruals can be
          reversed and booked again whole. The list is worked out as things stand today, not as they stood at that month&apos;s end, and looks back 24 months.
        </p>
      </div>
    </AppModal>
  );
}

// A group of the list's rows; "earlier": the boxes of earlier months still open, each saying its month and how it stands (Review money M3).
function AccrualGroupTable({ group, rows }: { group: AccrualGroup | "earlier"; rows: AccrualRow[] }) {
  const label = group === "earlier" ? EARLIER_LABEL : ACCRUAL_GROUP_LABEL[group];
  return (
    <section aria-label={label} className="flex flex-col gap-1">
      <h4 className="m-0 text-[13px] font-semibold text-slate-900">
        {label} <span className="font-normal text-slate-500">· {rows.length}</span>
      </h4>
      <p className={`${HINT} m-0`}>{group === "earlier" ? EARLIER_HINT : ACCRUAL_GROUP_HINT[group]}</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1220px] border-collapse">
          <thead>
            <tr>
              <th className={TH}>Sailing</th>
              <th className={`${TH} w-[160px]`}>Service</th>
              <th className={`${TH} w-[130px]`}>Accrued by</th>
              <th className={`${TH} w-[60px] text-right`}>Boxes</th>
              <th className={`${TH} w-[140px] text-right`}>Estimate</th>
              <th className={`${TH} w-[140px] text-right`}>Invoiced</th>
              <th className={`${TH} w-[130px] text-right`}>On AP&apos;s Expected</th>
              <th className={`${TH} w-[140px] text-right`}>To accrue</th>
              <th className={`${TH} w-[120px] text-right`} title="Demurrage, storage and the like on the Master Job with no invoice yet: no box costs, outside the box's total, and accrued nowhere in the app.">
                Master Job extras
              </th>
              <th className={`${TH} w-[110px] text-right`}>Difference</th>
              <th className={`${TH} w-[220px]`}>Remarks</th>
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
                {/* Review money minor 3: outside the box's total, and accrued nowhere in the app. */}
                <td className={`${TD} text-right tabular-nums`}>{extrasWords(r) ? <span className="text-amber-800">{extrasWords(r)}</span> : <span className="text-slate-400">—</span>}</td>
                <td className={`${TD} text-right tabular-nums ${r.variance && r.variance.czk < 0 ? "text-emerald-700" : r.variance ? "text-red-600" : ""}`}>
                  {r.variance ? fmtMoney(r.variance.czk, "CZK", true) : <span className="text-slate-400">—</span>}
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
  const costs = (row.costs ?? []).filter((c) => invoicesInOffer(c).tick || invoicesInOffer(c).undo);
  if (costs.length === 0) return null;
  const run = async (cost: AccrualRow["costs"][number], confirmed: boolean) => {
    const label = BOX_COST_WORDS[cost.kind];
    try {
      await invoicesIn.mutateAsync({ sailingId: row.sailingId, kind: cost.kind, confirmed, invoiced: cost.booked ?? [] });
      message.success(confirmed ? `All invoices of ${label} are in: nothing more of it is accrued` : `"All invoices are in" of ${label} taken back`);
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };
  return (
    <div className="mt-1.5 flex flex-col gap-1">
      {costs.map((cost) => {
        const offer = invoicesInOffer(cost);
        const holds = !!cost.invoicesIn && !cost.invoicesIn.lapsed;
        return (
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
        );
      })}
    </div>
  );
}
