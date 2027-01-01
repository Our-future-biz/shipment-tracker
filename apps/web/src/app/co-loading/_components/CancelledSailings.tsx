"use client";

import Link from "next/link";
import { Button } from "antd";
import { useCancelledSailings } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { businessDateTime, formatDate } from "@/lib/date";
import { CARD, LINK, REF, TD, TH } from "@/styles/ui";
import { sailingHref } from "../_lib/sailings";
import { cancelledToDo } from "../_lib/today";

/** Cancelled sailings in a table: when, by whom and why, and what is still to do on each. `serviceOf`: names each one's service, on the board. */
export function CancelledTable({ rows, serviceOf }: { rows: readonly interfaces.CancelledSailing[]; serviceOf?: (serviceId: string) => string }) {
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[600px] border-collapse">
        <thead>
          <tr>
            {serviceOf && <th className={TH}>Service</th>}
            <th className={TH}>Sailing</th>
            <th className={TH}>Departure</th>
            <th className={TH}>Cancelled</th>
            <th className={TH}>Why</th>
            <th className={TH}>Still to do</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.id}>
              {serviceOf && <td className={TD}>{serviceOf(s.serviceId)}</td>}
              <td className={TD}>
                <Link href={sailingHref(s)} className={`${LINK} ${REF} font-semibold`}>
                  {s.name}
                </Link>
              </td>
              <td className={`${TD} whitespace-nowrap tabular-nums`}>{formatDate(s.departureDate) || "—"}</td>
              <td className={`${TD} whitespace-nowrap tabular-nums`}>
                {businessDateTime(s.cancelledAt)}
                {s.byName && <span className="block text-[11px] text-slate-500">{s.byName}</span>}
              </td>
              <td className={`${TD} [overflow-wrap:anywhere]`}>{s.reason}</td>
              <td className={TD}>{cancelledToDo(s) ? <span className="font-medium text-amber-700">{cancelledToDo(s)}</span> : <span className="text-slate-500">Nothing</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A service's cancelled sailings (Council Outlay 19, K14), folded under its sailings: they stay in the record. Nothing while there is none. */
export function CancelledSailings({ serviceId }: { serviceId: string }) {
  const { cancelled, isError, error, refetch } = useCancelledSailings(serviceId);
  if (isError)
    return (
      <p className="m-0 text-[13px] text-red-600" role="alert">
        The cancelled sailings could not be read - {apiErrorMessage(error)}.{" "}
        <Button size="small" onClick={() => void refetch()}>
          Try again
        </Button>
      </p>
    );
  if (cancelled.length === 0) return null;
  return (
    <details className={`${CARD} px-4 py-3`}>
      <summary className="cursor-pointer text-[13px] font-medium text-slate-700">Cancelled sailings ({cancelled.length})</summary>
      <div className="mt-2">
        <CancelledTable rows={cancelled} />
      </div>
    </details>
  );
}
