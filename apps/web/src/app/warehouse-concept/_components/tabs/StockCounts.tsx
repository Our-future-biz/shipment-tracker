"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { Pill } from "@/components/Pill";
import { useStockCounts } from "@/hooks/useWarehouseRecords";
import { formatDateTime } from "@/lib/date";
import { EMPTY_STATE, HINT, LINK, REF, TD, TH } from "@/styles/ui";
import { finishedWords, progressWords, SCAN_TONE, scanWords } from "../../floor/_lib/stockCount";
import { Card } from "./shared";

// The stock counts done on the floor (Owl Council 2, W13), for the office: each zone counted, by whom
// and when, what is missing and what was found away from its place. Counting is done on the phone
// (floor mode → Stock count); finishing a count writes the places found onto the stock lines.
export function StockCounts() {
  const { counts, isLoading, isError } = useStockCounts();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Card
      title="Stock counts"
      extra={
        <Link href="/warehouse-concept/floor/count" className={LINK}>
          Count on the phone
        </Link>
      }
      bodyClassName="p-0"
    >
      {isLoading ? (
        <p className={`${EMPTY_STATE} m-0`}>Loading…</p>
      ) : isError ? (
        <p className="m-0 px-4 py-3 text-[13px] text-red-600" role="alert">
          The counts could not be read.
        </p>
      ) : counts.length === 0 ? (
        <p className={`${EMPTY_STATE} m-0`}>No zone has been counted yet. Counts are made on the phone: floor mode → Stock count.</p>
      ) : (
        <div className="overflow-x-auto px-4 py-3">
          <table className="w-full min-w-[760px] border-collapse">
            <thead>
              <tr>
                <th className={`${TH} w-[120px]`}>Zone</th>
                <th className={`${TH} w-[170px]`}>Started</th>
                <th className={TH}>Where it stands</th>
                <th className={`${TH} w-[100px] text-right`}>Missing</th>
                <th className={`${TH} w-[90px]`} />
              </tr>
            </thead>
            <tbody>
              {counts.map((c) => (
                <Fragment key={c.id}>
                  <tr>
                    <td className={`${TD} font-semibold text-slate-900`}>{c.zone || "Every location"}</td>
                    <td className={TD}>
                      {formatDateTime(c.startedAt)}
                      <div className={HINT}>{c.startedBy || "—"}</div>
                    </td>
                    <td className={TD}>
                      {c.finishedAt ? (
                        <>
                          <Pill tone="green">Finished</Pill> <span className="ml-1">{finishedWords(c)}</span>
                        </>
                      ) : (
                        <>
                          <Pill tone="amber">Under way</Pill> <span className="ml-1">{progressWords(c.summary)}</span>
                        </>
                      )}
                    </td>
                    <td className={`${TD} text-right tabular-nums ${c.finishedAt && c.summary.missing.length > 0 ? "font-semibold !text-red-600" : ""}`}>{c.finishedAt ? c.summary.missing.length : "—"}</td>
                    <td className={TD}>
                      <button type="button" className={`cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold ${LINK}`} onClick={() => setOpen((id) => (id === c.id ? null : c.id))}>
                        {open === c.id ? "Hide" : "Details"}
                      </button>
                    </td>
                  </tr>
                  {open === c.id && (
                    <tr>
                      <td colSpan={5} className="border-b border-slate-100 bg-slate-50 px-3 py-3 text-[13px]">
                        <div className="grid gap-4 md:grid-cols-2">
                          <div>
                            <div className="mb-1 font-semibold text-slate-900">{c.finishedAt ? "Missing" : "Not found yet"}</div>
                            {c.summary.missing.length === 0 ? (
                              <span className={HINT}>None.</span>
                            ) : (
                              <ul className="m-0 list-none p-0">
                                {c.summary.missing.map((e) => (
                                  <li key={e.lineId}>
                                    <span className={`${REF} font-semibold`}>{e.job}</span> · {e.customer || "—"} · {e.pieces} colli · recorded at {e.location}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                          <div>
                            <div className="mb-1 font-semibold text-slate-900">Scanned</div>
                            {c.lines.length === 0 ? (
                              <span className={HINT}>Nothing yet.</span>
                            ) : (
                              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                                {c.lines.map((l) => (
                                  <li key={l.lineId ?? l.code} className="flex items-start gap-2">
                                    <Pill tone={SCAN_TONE[l.state]}>{l.state}</Pill>
                                    <span>{scanWords(l)}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
