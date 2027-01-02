"use client";

import Link from "next/link";
import { Button, Spin } from "antd";
import { WarningOutlined } from "@ant-design/icons";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { Pill } from "@/components/Pill";
import { ProfitVsEstimate } from "@/components/ProfitVsEstimate";
import { SectionCard } from "@/components/SectionCard";
import { WARNING_BANNER, WARNING_ICON, WARNING_TEXT } from "@/components/costFields";
import { useMasterJobResult } from "@/hooks/useMasterJobMoney";
import { apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { useAuth } from "@/lib/auth/AuthContext";
import { chargeLabel } from "@/lib/chargeCodes";
import { LEFT_OVER_WHY } from "@/lib/masterJobLeftOver";
import { fmtMoney, money, roundCents } from "@/lib/money";
import { isDetailsManager } from "@/lib/shipmentEditRule";
import { BTN, BTN_SM, HINT, LINK, REF, TD, TD_TOTAL, TH } from "@/styles/ui";

const NUM = `${TD} text-right tabular-nums whitespace-nowrap`;
const TOTAL = `${TD_TOTAL} text-right tabular-nums whitespace-nowrap`;

const Czk = ({ value }: { value: number | null }) => (value === null ? EMPTY_CELL : fmtMoney(value, "CZK", true));

const Profit = ({ value }: { value: number | null }) =>
  value === null ? EMPTY_CELL : <span className={value >= 0 ? "text-emerald-600" : "text-red-600"}>{fmtMoney(value, "CZK", true)}</span>;

/** The sum, or null when one of them is not known. */
const sumOf = (values: (number | null)[]): number | null => (values.includes(null) ? null : roundCents(values.reduce<number>((sum, v) => sum + (v ?? 0), 0)));

interface MasterJobResultCardProps {
  masterJobId: string;
  /** The real costs come so far against their estimates (the Costs view's totalVsEstimate); null while none has both */
  vsEstimate: interfaces.MasterJobVsEstimateItem | null;
}

/** What the master job earned (Council Outlay 17, M2): for managers, each shipment, then what no shipment carries. */
export function MasterJobResultCard({ masterJobId, vsEstimate }: MasterJobResultCardProps) {
  const { user } = useAuth();
  const manager = isDetailsManager(user?.role ?? "");
  const { data, error, isFetching, refetch } = useMasterJobResult(masterJobId, { enabled: manager });
  if (!manager) return null;
  const missing = [...new Set((data?.houses ?? []).flatMap((h) => h.missingCurrencies))];
  return (
    <SectionCard title="Result" extra={<Pill tone="slate">Managers only</Pill>} bodyClassName="rounded-b-xl overflow-hidden">
      {error && (
        <div role="status" className={`${WARNING_BANNER} m-4 !items-center`}>
          <WarningOutlined className={WARNING_ICON} />
          <span className={`${WARNING_TEXT} flex-1`}>Could not work out the result: {apiErrorMessage(error)}</span>
          <Button className={`${BTN} ${BTN_SM}`} loading={isFetching} onClick={() => void refetch()}>Try again</Button>
        </div>
      )}
      {!data && !error && (
        <div className="p-8 flex justify-center">
          <Spin />
        </div>
      )}
      {data && (
        <>
          <p className={`m-0 px-4 pt-3 pb-2 ${HINT}`}>
            In CZK. Each shipment at its own ČNB rates, a real cost before its estimate; the costs on no shipment at today&apos;s rate. A cancelled shipment counts only what is invoiced
            and its real costs.
            {missing.length > 0 && ` No ČNB rate for ${missing.join(", ")}: the shipments with it have no figures.`}
          </p>
          <p className="m-0 px-4 pb-2 text-[13px] text-slate-700">
            Real costs against their estimates:{" "}
            {vsEstimate ? <ProfitVsEstimate delta={vsEstimate.delta} currency={vsEstimate.currency} /> : "no cost has both yet"}
          </p>
          <div className="overflow-x-auto print:overflow-visible">
            <table className="w-full min-w-[720px] border-separate border-spacing-0">
              <thead>
                <tr>
                  <th scope="col" className={TH}>Shipment</th>
                  <th scope="col" className={`${TH} !text-right`}>Selling</th>
                  <th scope="col" className={`${TH} !text-right`}>Own costs</th>
                  <th scope="col" className={`${TH} !text-right`}>Share of the Master Job</th>
                  <th scope="col" className={`${TH} !text-right`}>Profit</th>
                </tr>
              </thead>
              <tbody>
                {data.houses.length === 0 && (
                  <tr>
                    <td colSpan={5} className={TD}>No shipments are linked yet.</td>
                  </tr>
                )}
                {data.houses.map((h) => (
                  <tr key={h.shipmentId}>
                    <td className={TD}>
                      <Link href={`/shipments/${h.shipmentId}?tab=costs`} className={`${REF} font-semibold ${LINK}`}>{h.jobNumber}</Link>
                      {h.cancelled && <Pill tone="slate" className="ml-2">Cancelled</Pill>}
                      {h.leftBehind && !h.cancelled && <Pill tone="amber" className="ml-2">Short-shipped</Pill>}
                      {h.billed && <Pill tone="green" className="ml-2">Billed</Pill>}
                    </td>
                    <td className={NUM}><Czk value={h.sellingCzk} /></td>
                    <td className={NUM}><Czk value={h.ownCostsCzk} /></td>
                    <td className={NUM}><Czk value={h.shareCzk} /></td>
                    <td className={NUM}><Profit value={h.profitCzk} /></td>
                  </tr>
                ))}
                {data.leftOver.map((l, i) => (
                  <tr key={`${l.lineId} ${i}`} className="bg-amber-50/40">
                    <td className={TD} colSpan={3}>
                      On no shipment: {l.category ? chargeLabel(l.category) : "a cost"}
                      {l.description && ` (${l.description})`}, {money(Number(l.amount))} {l.currency}
                      {l.estimate && " estimated"}
                      <span className="block text-[11px] text-slate-500">{LEFT_OVER_WHY[l.why]}</span>
                    </td>
                    <td className={NUM}><Czk value={l.czk} /></td>
                    <td className={NUM}><Profit value={l.czk === null ? null : roundCents(-l.czk)} /></td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50">
                  <td className={TD_TOTAL}>Master Job</td>
                  <td className={TOTAL}><Czk value={sumOf(data.houses.map((h) => h.sellingCzk))} /></td>
                  <td className={TOTAL}><Czk value={sumOf(data.houses.map((h) => h.ownCostsCzk))} /></td>
                  <td className={TOTAL}><Czk value={sumOf([...data.houses.map((h) => h.shareCzk), ...data.leftOver.map((l) => l.czk)])} /></td>
                  <td className={TOTAL}><Profit value={data.profitCzk} /></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </SectionCard>
  );
}
