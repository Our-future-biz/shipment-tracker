"use client";

import type { ReactNode } from "react";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { CountChip, SectionCard } from "@/components/SectionCard";
import type { AgentBookingInput } from "@/hooks/useCoLoadingServices";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { REF, TD, TH } from "@/styles/ui";
import { BOOKING_KIND_LABEL, chargeWords, type BookingKind } from "../../_lib/agentBooking";
import { tableCbm, tableKg } from "../../_lib/boxUtilization";
import { PhoneCard, PhoneCards } from "../../_components/PhoneCards";

export interface BookingRow extends Pick<AgentBookingInput, "shipper" | "consignee" | "reference" | "cargoDescription" | "colli" | "weightKg" | "volumeCbm"> {
  id: string;
  kind: BookingKind;
  jobNumber?: string;
  /** Left out where the list shows no money. */
  charges?: AgentBookingInput["charges"];
}

interface BookingRowsProps<T extends BookingRow> {
  title: string;
  rows: readonly T[];
  statusTitle: string;
  status: (row: T) => ReactNode;
  /** Under the status: the reason of a refusal, where its shipment is now. */
  note?: (row: T) => ReactNode;
  /** The sailing it is on, where the list covers several. */
  sailing?: (row: T) => ReactNode;
  actions?: (row: T) => ReactNode;
  /** In place of the list when it has none; without it an empty card is not shown. */
  empty?: string;
  footer?: ReactNode;
}

// A list of the agent's bookings: those waiting, those answered, those asked for with no box picked. A table, and on a phone a card each.
export function BookingRows<T extends BookingRow>({ title, rows, statusTitle, status, note, sailing, actions, empty, footer }: BookingRowsProps<T>) {
  const narrow = useNarrowWindow();
  if (rows.length === 0 && !empty) return null;
  const numbers = (b: T) => [b.jobNumber, b.reference].filter(Boolean).join(" · ");
  const money = rows.some((b) => b.charges);
  const charges = (b: T) => (b.charges ?? []).map((c, i) => <span key={i} className="block">{chargeWords(c)}</span>);
  return (
    <SectionCard title={title} bodyClassName="p-0" extra={rows.length > 0 ? <CountChip count={rows.length} /> : undefined}>
      {rows.length === 0 ? (
        <p className="m-0 px-4 py-6 text-center text-[13px] text-slate-500">{empty}</p>
      ) : narrow ? (
        <PhoneCards>
          {rows.map((b) => (
            <PhoneCard
              key={b.id}
              title={<span className={REF}>{numbers(b) || BOOKING_KIND_LABEL[b.kind]}</span>}
              marks={status(b)}
              lines={[
                sailing?.(b),
                [b.shipper, b.consignee].filter(Boolean).join(" → "),
                [numbers(b) && BOOKING_KIND_LABEL[b.kind], `${b.colli.toLocaleString("en-US")} colli`, `${tableKg(b.weightKg)} kg`, `${tableCbm(b.volumeCbm)} cbm`].filter(Boolean).join(" · "),
                b.cargoDescription,
                (b.charges?.length ?? 0) > 0 && charges(b),
                note?.(b),
              ]}
              actions={actions?.(b)}
            />
          ))}
        </PhoneCards>
      ) : (
        <div className="relative max-h-[560px] overflow-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={`${TH} !pl-4`}>Booking</th>
                {sailing && <th className={TH}>Sailing</th>}
                <th className={TH}>Shipper</th>
                <th className={TH}>Consignee</th>
                <th className={`${TH} !text-right`}>Colli</th>
                <th className={`${TH} !text-right`}>Weight (kg)</th>
                <th className={`${TH} !text-right`}>Volume (cbm)</th>
                {money && <th className={TH}>Revenue and collectables</th>}
                <th className={`${TH} !pr-4`}>{statusTitle}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id}>
                  <td className={`${TD} !pl-4`}>
                    <span className="font-semibold">{BOOKING_KIND_LABEL[b.kind]}</span>
                    {numbers(b) && <span className={`block text-[11px] text-slate-500 ${REF}`}>{numbers(b)}</span>}
                    {b.cargoDescription && <span className="block max-w-[260px] truncate text-[11px] text-slate-500">{b.cargoDescription}</span>}
                  </td>
                  {sailing && <td className={TD}>{sailing(b)}</td>}
                  <td className={TD}>{b.shipper || EMPTY_CELL}</td>
                  <td className={TD}>{b.consignee || EMPTY_CELL}</td>
                  <td className={`${TD} text-right tabular-nums`}>{b.colli.toLocaleString("en-US")}</td>
                  <td className={`${TD} text-right tabular-nums`}>{tableKg(b.weightKg)}</td>
                  <td className={`${TD} text-right tabular-nums`}>{tableCbm(b.volumeCbm)}</td>
                  {money && <td className={`${TD} tabular-nums`}>{(b.charges?.length ?? 0) > 0 ? charges(b) : EMPTY_CELL}</td>}
                  <td className={`${TD} !pr-4`}>
                    <span className="flex flex-wrap items-center gap-1">
                      {status(b)}
                      {actions?.(b) && <span className="ml-auto flex gap-1">{actions(b)}</span>}
                    </span>
                    {note?.(b) && <span className="mt-0.5 block max-w-[320px] text-[12px] text-slate-700 [overflow-wrap:anywhere]">{note(b)}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {footer}
    </SectionCard>
  );
}
