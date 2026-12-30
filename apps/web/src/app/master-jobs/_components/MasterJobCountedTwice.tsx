"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, Modal } from "antd";
import { WarningOutlined } from "@ant-design/icons";
import { WARNING_BANNER, WARNING_ICON, WARNING_TEXT } from "@/components/costFields";
import { useCostsCountedTwice } from "@/hooks/useCostsCountedTwice";
import { apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { useAuth } from "@/lib/auth/AuthContext";
import { chargeLabel } from "@/lib/chargeCodes";
import { isDetailsManager } from "@/lib/shipmentEditRule";
import { BTN, BTN_SM, LINK, REF, TD, TH } from "@/styles/ui";
import { amountWords, countedTwiceNotice } from "../_lib/countedTwice";

/** The amounts of one side, one under the other, each with what tells which cost it is. */
function Amounts({ of }: { of: interfaces.CountedTwiceAmount[] }) {
  return of.map((a, i) => {
    const { amount, note } = amountWords(a);
    return (
      <span key={i} className="block">
        <span className="block font-semibold text-slate-900 tabular-nums">{amount}</span>
        {note && <span className="block text-[11px] text-slate-500">{note}</span>}
      </span>
    );
  });
}

/**
 * Past jobs that may carry one cost twice (Council Outlay 17, D5), above the list of master jobs: for managers, and only
 * while there are any. The app changes none of them; each is put right by hand on the pages it opens.
 */
export function MasterJobCountedTwice() {
  const { user } = useAuth();
  const manager = isDetailsManager(user?.role ?? "");
  const [open, setOpen] = useState(false);
  const { data: items, error, refetch, isFetching } = useCostsCountedTwice({ enabled: manager });
  if (!manager) return null;
  if (error && !items) {
    return (
      <div role="status" className={`${WARNING_BANNER} mb-4 !items-center`}>
        <WarningOutlined className={WARNING_ICON} />
        <span className={`${WARNING_TEXT} flex-1`}>Could not check for costs counted twice: {apiErrorMessage(error)}</span>
        <Button className={`${BTN} ${BTN_SM}`} loading={isFetching} onClick={() => void refetch()}>Try again</Button>
      </div>
    );
  }
  if (!items?.length) return null;
  return (
    <>
      <div className={`${WARNING_BANNER} mb-4 !items-center`}>
        <WarningOutlined className={WARNING_ICON} />
        <span className={`${WARNING_TEXT} flex-1`}>{countedTwiceNotice(items)}</span>
        <Button className={`${BTN} ${BTN_SM}`} onClick={() => setOpen(true)}>Show them</Button>
      </div>
      <Modal open={open} title="Costs that may be counted twice" onCancel={() => setOpen(false)} footer={null} width={900} destroyOnHidden>
        <p className="m-0 mb-3 text-[13px] text-slate-700">
          Each shipment has its part of a master job&apos;s cost and also a real cost of its own for the same charge. If both are the same cost: put the
          supplier&apos;s invoice on the master job&apos;s line, process the split, and delete the shipment&apos;s own line. If they are two different costs, leave them.
          Nothing is changed by itself.
        </p>
        <div className="overflow-x-auto max-h-[60vh] overflow-y-auto">
          <table className="w-full min-w-[720px] border-separate border-spacing-0">
            <thead>
              <tr>
                <th className={TH}>Master job</th>
                <th className={TH}>Shipment</th>
                <th className={TH}>Charge</th>
                <th className={`${TH} !text-right`}>Part of the master job</th>
                <th className={`${TH} !text-right`}>Its own real cost</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={`${i.masterJobId}:${i.shipmentId}:${i.category}`}>
                  <td className={`${TD} align-top`}>
                    {i.mczNumber ? (
                      <Link href={`/master-jobs?open=${i.masterJobId}&tab=costs`} className={`${REF} font-semibold ${LINK}`}>{i.mczNumber}</Link>
                    ) : (
                      <span className="text-slate-500">Deleted</span>
                    )}
                  </td>
                  <td className={`${TD} align-top`}>
                    <Link href={`/shipments/${i.shipmentId}?tab=costs`} className={`${REF} font-semibold ${LINK}`}>{i.jobNumber}</Link>
                    {i.billed && <span className="block text-[11px] text-slate-500">Billed: its costs are locked until the invoice is credited</span>}
                  </td>
                  <td className={`${TD} align-top`}>{chargeLabel(i.category)}</td>
                  <td className={`${TD} align-top text-right`}><Amounts of={i.shares} /></td>
                  <td className={`${TD} align-top text-right`}><Amounts of={i.own} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Modal>
    </>
  );
}
