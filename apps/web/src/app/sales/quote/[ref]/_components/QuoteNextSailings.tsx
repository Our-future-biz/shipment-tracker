"use client";

import Link from "next/link";
import { Button, Select } from "antd";
import { BoxFillChip } from "@/app/co-loading/_components/BoxFillChip";
import { SailingStagePill } from "@/app/co-loading/_components/SailingStageControl";
import { freeWords } from "@/app/co-loading/_lib/attention";
import { containersWords } from "@/app/co-loading/_lib/boxUtilization";
import { arrivalWords, CUTOFF_TONE, cutoffState, cutoffText, cutoffWords, linkNeedsReason, sailingHref, sailingTitle } from "@/app/co-loading/_lib/sailings";
import { useCoLoadingServices } from "@/hooks/useCoLoadingServices";
import type { interfaces } from "@/lib/api/client";
import { businessToday, formatDate } from "@/lib/date";
import { HINT, LABEL_TEXT, LINK, REF, TD, TH } from "@/styles/ui";
import { useSailingsForQuote } from "@/hooks/useSailingsToSell";
import { lclServicesFor, namedServiceLabel, nextSailingsEmpty, nextSailingsHidden, sailingsAnswer, servicesProblem } from "../../../_lib/nextSailings";
import { draftChangeWords, floorWords, pickSailing, quotedSailingChange, quotedSailingWords } from "../../../_lib/quotedSailing";
import type { QuotedSailing } from "../../../_lib/types";

interface QuoteNextSailingsProps {
  /** The Co-Loading service the quote names; undefined while it names none. */
  serviceId: string | undefined;
  /** The quote's direction ("Import" / "Export"): its services are offered first. */
  direction: string | undefined;
  /** The next sailings the quote was last read or saved with (SalesQuoteItem.nextSailings). */
  nextSailings: interfaces.QuoteNextSailings | null | undefined;
  onPick: (serviceId: string | undefined) => void;
  /** The sailing the quote is made for; null for none. */
  sailing: QuotedSailing | null;
  onPickSailing: (sailing: QuotedSailing | undefined) => void;
  /** What the quote earns per W/M after the shipment's own costs, in EUR; null while it cannot be told. */
  earnsPerWm: number | null;
  readOnly: boolean;
  /** The quote's Sales Reference: a sailing opened from here leads back to the quote. */
  quoteNumber?: string;
}

// "Next sailings" in a Sea LCL quote's Routing (Council Outlay 14, C7): the quote names one of the
// company's Co-Loading services and shows its next three sailings - cut-off, departure and
// the room left in the box - so sales answers "when is the next departure?" from the quote. They are read again while the
// quote is open. One of them may be the sailing it is quoted for (Council Outlay 19, S6): printed on the quotation with its
// dates, and the shipment made from the quote goes on it. The service's least earning per W/M is said (S7); no costs of the
// box and no profit.
export function QuoteNextSailings({ serviceId, direction, nextSailings, onPick, sailing, onPickSailing, earnsPerWm, readOnly, quoteNumber }: QuoteNextSailingsProps) {
  const { services, isLoading: servicesLoading, isError: servicesFailed } = useCoLoadingServices();
  const live = useSailingsForQuote(serviceId, sailing?.id);
  const answer = sailingsAnswer(serviceId, live.answer, live.isError, nextSailings);
  const today = businessToday();
  const options = lclServicesFor(services, direction, serviceId);
  // Nothing to offer and nothing named: the company runs no sea-LCL service, and the quote says nothing about it.
  if (nextSailingsHidden(serviceId, options.length, servicesLoading, servicesFailed)) return null;
  const empty = nextSailingsEmpty(serviceId, answer, servicesFailed);
  const sailings = empty ? [] : (answer?.sailings ?? []);
  const pickProblem = servicesProblem(serviceId, servicesFailed);
  // Judged only once Co-Loading has answered for this very sailing, and only while the quote can still be changed: a sent one says it over its steps (QuotedSailingNotice).
  const change = sailing && !readOnly && live.namedKnown && live.answer?.open ? quotedSailingChange(sailing, live.answer.named, today, !!live.answer.namedCancelled) : null;
  const floor = floorWords(live.answer?.minEarningPerWm ?? null, earnsPerWm);

  return (
    <div className="mt-4 rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-100 px-4 py-2.5">
        <span className={LABEL_TEXT}>Next sailings</span>
        <Select
          aria-label="Co-Loading service of this quote"
          size="small"
          className="min-w-[min(260px,100%)] max-w-full"
          allowClear
          placeholder="Pick the Co-Loading service"
          loading={servicesLoading}
          disabled={readOnly}
          value={serviceId}
          onChange={(value) => onPick(value || undefined)}
          // A service named earlier that this person can no longer see (closed, or removed) still reads as words.
          options={[
            ...options.map((s) => ({ value: s.id, label: s.closedAt ? `${s.name} (closed)` : s.name })),
            ...(serviceId && !servicesLoading && !options.some((s) => s.id === serviceId) ? [{ value: serviceId, label: namedServiceLabel(serviceId, answer, servicesFailed) }] : []),
          ]}
        />
        {pickProblem && (
          <span className="text-[12px] text-red-600" role="alert">
            {pickProblem}
          </span>
        )}
      </div>
      {sailing && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-2.5 text-[13px]">
          <span className="text-slate-900">{quotedSailingWords(sailing)}</span>
          {!readOnly && (
            <Button size="small" type="link" className="!px-0" onClick={() => onPickSailing(undefined)}>
              Take it off the quote
            </Button>
          )}
          {change && (
            <span className="flex basis-full flex-wrap items-center gap-x-3 gap-y-1 text-amber-700" role="status">
              {draftChangeWords(change)}
              {change.moved && live.answer?.named && (
                <Button size="small" onClick={() => onPickSailing(pickSailing(live.answer!.named!))}>
                  Use the new dates
                </Button>
              )}
            </span>
          )}
        </div>
      )}
      {floor && (
        <p className={`m-0 border-b border-slate-100 px-4 py-2.5 text-[13px] ${floor.below ? "font-medium text-amber-700" : "text-slate-700"}`} role="status">
          {floor.text}
        </p>
      )}
      {empty ? (
        empty.alert ? (
          <p className="m-0 px-4 py-3 text-[13px] text-red-600" role="alert">
            {empty.text}
          </p>
        ) : (
          <p className={`${HINT} m-0 px-4 py-3`} role="status">
            {empty.text}
          </p>
        )
      ) : (
        <div className="overflow-x-auto px-4 py-3">
          <table className="w-full min-w-[760px] border-collapse">
            <thead>
              <tr>
                <th className={TH}>Sailing</th>
                <th className={`${TH} w-[150px]`}>Cut-off</th>
                <th className={`${TH} w-[120px]`}>Departure</th>
                <th className={`${TH} w-[150px]`}>Box</th>
                <th className={`${TH} w-[190px]`}>Room left</th>
                <th className={`${TH} w-[130px]`}>This quote</th>
              </tr>
            </thead>
            <tbody>
              {sailings.map((s) => {
                const near = cutoffWords(s.cutoffDate, today);
                const over = (s.free.cbm ?? 0) < 0 || (s.free.kg ?? 0) < 0;
                return (
                  <tr key={s.id}>
                    <td className={TD}>
                      <Link href={sailingHref(s, quoteNumber)} className={`${REF} ${LINK} font-semibold`}>
                        {sailingTitle(s)}
                      </Link>{" "}
                      <SailingStagePill sailing={s} />
                      <span className="block text-[11px] text-slate-500">{containersWords(s)}</span>
                    </td>
                    <td className={`${TD} tabular-nums`}>
                      {cutoffText(s.cutoffDate, s.cutoffTime, formatDate) || "—"}
                      {near && <span className={`block text-[11px] font-medium ${CUTOFF_TONE[cutoffState(s.cutoffDate, today, s.cutoffTime)]}`}>{near}</span>}
                      {s.docsCutoffDate && <span className="block text-[11px] text-slate-500">documents {cutoffText(s.docsCutoffDate, s.docsCutoffTime, formatDate)}</span>}
                    </td>
                    <td className={`${TD} tabular-nums`}>
                      {formatDate(s.departureDate) || "—"}
                      {arrivalWords(s, formatDate) && <span className="block text-[11px] text-slate-500">{arrivalWords(s, formatDate)}</span>}
                    </td>
                    <td className={TD}>{s.fill ? <BoxFillChip fill={s.fill} /> : "—"}</td>
                    {/* The red on a span of its own: on the cell it met TD's text-slate-700, and the slate won (SAL-0615). */}
                    <td className={`${TD} tabular-nums`}>{over ? <span className="font-semibold text-red-600">{freeWords(s.free)}</span> : freeWords(s.free)}</td>
                    <td className={TD}>
                      {sailing?.id === s.id ? (
                        <span className="text-[12px] font-semibold text-emerald-700">Quoted for it</span>
                      ) : readOnly ? (
                        "—"
                      ) : (
                        <Button size="small" aria-label={`Quote for ${sailingTitle(s)}`} disabled={linkNeedsReason(s, today)} onClick={() => onPickSailing(pickSailing(s))}>
                          Quote for it
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className={`${HINT} m-0 border-t border-slate-100 px-4 py-2.5`}>
        {live.refreshFailed && <span className="text-amber-700">The sailings could not be read again just now: this is how they last stood. </span>}
        The next three sailings of the service still to come. The room left is against what the box is planned to take; it promises no space until the shipment is on the sailing. Made from this
        quote, a shipment goes on the sailing it is quoted for while that is open and the cargo fits; otherwise it waits and the service&apos;s coordinators are told.
      </p>
    </div>
  );
}
