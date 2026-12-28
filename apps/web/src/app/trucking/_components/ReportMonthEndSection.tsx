"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Alert, Button, Select, Spin } from "antd";
import { FileExcelOutlined, LockOutlined } from "@ant-design/icons";
import { ConfirmModal } from "@/components/ConfirmModal";
import { fetchTruckingMonthEndExport, useTruckingMonthEnd } from "@/hooks/useTruckingReports";
import { apiErrorMessage } from "@/lib/api";
import { businessToday, formatDate } from "@/lib/date";
import { downloadDataUrl } from "@/lib/files";
import { useToast } from "@/lib/toast";
import { EMPTY, HINT, LINK, REF, TD, TH } from "@/styles/ui";
import { formatMoney } from "../_lib/tariffs";
import { fileDataUrl } from "../_lib/tariffUpload";
import { accrualCarriedText, accrualInvoiceText, accrualNowText, accrualScopeText, closedText, monthOptions, percentText, stateTotals, weekLabel } from "../_lib/monthEnd";
import { ReportCard } from "./ReportCard";

const czk = (n: number) => formatMoney(n, "CZK");

// Trucking's month-end (Owl Council 3, F1 · M6): what to accrue for the hauliers - full trucks, LTL runs (D6)
// and partner deliveries done by the month's last day and not in the books yet: no haulier invoice in, or one not approved or not exported to Pohoda
// (Test Council S11-03) - the PODs still out that keep jobs from being billed, and the trend of the last 13
// weeks. This is the one haulier accrual: Accounts Payable → Expected lists the same costs marked Trucking
// and leaves them out of its total. Once the month is over a manager closes it, or the app does on the 3rd working
// day: the list is stored as it was and never changes (Owl Council 4, F8).
export const ReportMonthEndSection = () => {
  // Trucking → Managers → Money opens the month it counted. Keyed on it: another link while Reports is open shows
  // that month, and the month picked by hand stays until then.
  const asked = useSearchParams().get("month");
  return <MonthEnd key={asked ?? ""} asked={asked} />;
};

const MonthEnd = ({ asked }: { asked: string | null }) => {
  const today = businessToday();
  const options = monthOptions(today);
  const [month, setMonth] = useState((options.find((o) => o.value === asked) ?? options[0]!).value);
  const { monthEnd: m, isLoading, isOther, error, closeMonth, isClosing } = useTruckingMonthEnd(month);
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const [exporting, setExporting] = useState(false);
  const monthLabel = options.find((o) => o.value === month)?.label ?? month;

  const handleClose = async () => {
    try {
      await closeMonth();
      toast.success(`${monthLabel} closed`);
    } catch (e) {
      toast.error(`Could not close the month: ${apiErrorMessage(e)}`);
    } finally {
      setConfirming(false);
    }
  };
  const handleExport = async () => {
    setExporting(true);
    try {
      const file = await fetchTruckingMonthEndExport(month);
      downloadDataUrl(fileDataUrl(file), file.fileName);
    } catch (e) {
      toast.error(`Could not export the month-end: ${apiErrorMessage(e)}`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <ConfirmModal
        open={confirming}
        title={`Close ${monthLabel}?`}
        description="The haulier costs to accrue, their sums, who closed it and when are stored as they are now. A closed month cannot be opened or changed again."
        confirmLabel="Close month"
        loading={isClosing}
        onClose={() => setConfirming(false)}
        onConfirm={handleClose}
      />
      <ReportCard
        title="Month-end: haulier costs to accrue"
        extra={
          <>
            <Select aria-label="Month" size="small" value={month} options={options} onChange={setMonth} className="w-[160px]" />
            <Button size="small" icon={<FileExcelOutlined />} loading={exporting} disabled={!m || isOther} onClick={handleExport}>
              Export to Excel
            </Button>
            {m?.canClose && (
              <Button size="small" type="primary" icon={<LockOutlined />} disabled={isOther} onClick={() => setConfirming(true)}>
                Close month
              </Button>
            )}
          </>
        }
      >
        {error && <Alert type="error" showIcon message="The month-end could not be worked out" description={apiErrorMessage(error)} />}
        {!error && isLoading && <Spin className="block my-6" />}
        {m && (
          <div className="flex flex-col gap-3">
            {m.closed && <Alert type="info" showIcon icon={<LockOutlined />} message={closedText(m.closed)} />}
            {m.canClose && <p className="m-0 text-[13px] text-amber-700">Not closed yet. If nobody closes it, the app does on the evening of the 3rd working day.</p>}
            <p className={`m-0 ${HINT}`}>
              {accrualScopeText(formatDate(m.monthEnd))}. Their haulier invoice is not in the books yet: none is in, or it waits for its approval or for the export
              to Pohoda. At the invoice&apos;s net amount once it is in, until then at what the haulier should invoice. An LTL run is one row with the consignments and jobs it carried. This is the haulier accrual: Accounts
              Payable → Expected lists the same costs marked Trucking and leaves them out of its total.
            </p>
            {m.accruals.length === 0 ? (
              <p className={`m-0 text-[13px] ${EMPTY}`}>Nothing to accrue.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse">
                  <thead>
                    <tr>
                      <th className={TH}>Trip</th>
                      <th className={TH}>Haulier</th>
                      <th className={TH}>Done</th>
                      <th className={TH}>Consignments · jobs</th>
                      <th className={TH}>Haulier invoice</th>
                      {m.closed && <th className={TH}>Now</th>}
                      <th className={`${TH} !text-right`}>To accrue</th>
                      <th className={`${TH} !text-right`}>CZK</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.accruals.map((a) => (
                      <tr key={`${a.kind}:${a.id}`}>
                        <td className={`${TD} ${REF} font-semibold whitespace-nowrap`}>
                          {a.kind === "TRIP" ? (
                            <Link href={`/trucking/trips/${a.id}`} className={LINK}>
                              {a.ref}
                            </Link>
                          ) : (
                            a.ref
                          )}
                          {a.cancelled && <span className="ml-1 font-normal text-amber-700">cancelled</span>}
                        </td>
                        <td className={TD}>{a.haulierName || "—"}</td>
                        <td className={`${TD} tabular-nums whitespace-nowrap`}>{formatDate(a.doneOn)}</td>
                        <td className={TD}>
                          <span className={REF}>{accrualCarriedText(a)}</span>
                          {a.internal && <span className={`ml-1 ${HINT}`}>(internal)</span>}
                        </td>
                        <td className={`${TD} whitespace-nowrap ${a.invoice ? "!text-amber-700" : "!text-slate-500"}`}>{accrualInvoiceText(a.invoice)}</td>
                        {m.closed && <td className={`${TD} whitespace-nowrap ${a.now === "SETTLED" ? "!text-emerald-700" : ""}`}>{accrualNowText(a.now)}</td>}
                        <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{formatMoney(a.amount, a.currency)}</td>
                        <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{czk(a.amountCzk)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {m.accruals.length > 0 && (
              <p className="m-0 text-[13px] text-slate-700">
                In all: <b>{m.accrualTotals.byCurrency.map((t) => formatMoney(t.amount, t.currency)).join(" + ")}</b>
                {m.accrualTotals.byCurrency.some((t) => t.currency !== "CZK") && <> · {czk(m.accrualTotals.czk)} at the rates of pricing</>}
              </p>
            )}
            {/* The total in three (Review 3 R3A-3): what is approved and not in Pohoda yet may be booked there already. */}
            {m.accruals.length > 0 && (
              <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-[13px] text-slate-700">
                {stateTotals(m.accrualTotals.byState).map((s) => (
                  <li key={s.state}>
                    {s.label}: <b className="tabular-nums">{czk(s.czk)}</b> <span className={HINT}>({s.rows})</span>
                    {s.state === "APPROVED" && (
                      <span className={`ml-1 ${HINT}`}>— if the accountant entered one in Pohoda by hand, a manager marks it so on the invoice and it leaves this list</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {m.unpriced.length > 0 && (
              <div className="flex flex-col gap-1">
                <p className="m-0 text-[13px] text-amber-700">
                  Done without a price, so not in the sums: <b>{m.unpriced.length}</b>{m.canClose ? ". Put their price in before the month is closed." : "."}
                </p>
                <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px]">
                  {m.unpriced.map((u) => (
                    <li key={`${u.kind}:${u.id}`}>
                      {u.kind === "TRIP" ? (
                        <Link href={`/trucking/trips/${u.id}`} className={`${LINK} ${REF} font-semibold`}>
                          {u.ref}
                        </Link>
                      ) : (
                        <span className={`${REF} font-semibold`}>{u.ref}</span>
                      )}{" "}
                      · {u.haulierName || "no haulier"} · done {formatDate(u.doneOn)}
                      {accrualCarriedText(u) && ` · ${accrualCarriedText(u)}`}
                      {u.internal && <span className={`ml-1 ${HINT}`}>(internal)</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </ReportCard>

      {m && (
        <ReportCard title={`PODs still out by ${formatDate(m.monthEnd)}`}>
          {m.podsOut.length === 0 ? (
            <p className={`m-0 text-[13px] ${EMPTY}`}>Every delivered consignment has its POD, checked by our team.</p>
          ) : (
            <div className="flex flex-col gap-2">
              <p className={`m-0 ${HINT}`}>
                Delivered, and the POD is not in or not checked by our team yet: the job cannot be billed{m.podsOut.some((p) => p.internal) ? ", and an internal one keeps the internal month open" : ""}.
                {m.podsOutCut ? ` Only the first ${m.podsOut.length} are listed: there are more.` : ""}
              </p>
              <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px]">
                {m.podsOut.map((p) => (
                  <li key={p.id}>
                    <Link href={`/trucking/consignments/${p.id}`} className={`${LINK} ${REF} font-semibold`}>
                      {p.ref}
                    </Link>{" "}
                    · {p.jobNumber} · {p.customerName} · delivered {formatDate(p.deliveredOn)}
                    {p.podIn && <span className="ml-1 text-amber-700">· POD in, not checked</span>}
                    {p.internal && <span className={`ml-1 ${HINT}`}>(internal)</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </ReportCard>
      )}

      {m && (
        <ReportCard title="Last 13 weeks">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={TH}>Week of</th>
                  <th className={`${TH} !text-right`}>Delivered</th>
                  <th className={`${TH} !text-right`}>On time</th>
                  <th className={`${TH} !text-right`}>Sell</th>
                  <th className={`${TH} !text-right`}>Cost</th>
                  <th className={`${TH} !text-right`}>Margin</th>
                  <th className={`${TH} !text-right`}>Margin %</th>
                </tr>
              </thead>
              <tbody>
                {m.trend.map((w) => (
                  <tr key={w.week}>
                    <td className={`${TD} tabular-nums`}>{weekLabel(w.week)}</td>
                    <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{w.delivered}</td>
                    <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{percentText(w.onTimePercent)}</td>
                    <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{w.sellCzk ? czk(w.sellCzk) : "—"}</td>
                    <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{w.costCzk ? czk(w.costCzk) : "—"}</td>
                    <td className={`${TD} text-right tabular-nums ${w.marginCzk < 0 ? "!text-red-600" : ""}`}>{w.sellCzk || w.costCzk ? czk(w.marginCzk) : "—"}</td>
                    <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{percentText(w.marginPercent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className={`mb-0 mt-2 ${HINT}`}>By delivery week (Monday, Prague). Sell and cost of consignments with both; on time against the first promise, customer-caused failures left out.</p>
        </ReportCard>
      )}
    </>
  );
};
