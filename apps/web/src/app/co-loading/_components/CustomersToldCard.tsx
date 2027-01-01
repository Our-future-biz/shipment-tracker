"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button, Checkbox, Input, Select } from "antd";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useSailingNotices, type SailingNoticeKind } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { businessDateTime, formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { EMPTY_STATE, HINT, LINK, REF, TD, TH } from "@/styles/ui";
import { CustomerMessagesModal, type MessagesAsked } from "./CustomerMessagesModal";
import { bookingsToConfirm, notLoggedWords, notToldOf, recordedWords, seenOf, toldAgainWords, toTell, whereNow } from "../_lib/sailingLog";

type Row = interfaces.SailingNoticeRow;
const CHANNELS = [
  { value: "email", label: "By e-mail" },
  { value: "phone", label: "By phone" },
  { value: "other", label: "Another way" },
];
const CHANNEL_WORD: Record<string, string> = { email: "e-mail", phone: "phone", other: "another way" };

function NoticeList({ kind, rows, sailingId, intro, empty }: { kind: SailingNoticeKind; rows: Row[]; sailingId: string; intro: string; empty: string }) {
  const { record } = useSailingNotices(sailingId);
  const message = useMessages();
  const [ticked, setTicked] = useState<string[]>([]);
  const [channel, setChannel] = useState("email");
  const [note, setNote] = useState("");
  // A row that left the list takes its tick with it.
  useEffect(() => setTicked((now) => now.filter((id) => rows.some((r) => r.shipmentId === id))), [rows]);
  // A booking linked before confirmations were kept, or moved here, can be confirmed too, but is not waited for.
  const open = kind === "booking_confirmed" ? rows.filter((r) => r.due) : toTell(rows);
  const [asking, setAsking] = useState<MessagesAsked | null>(null);
  const allOpenTicked = open.length > 0 && open.every((r) => ticked.includes(r.shipmentId));

  // One recording at a time: a double click is one, said once (COL-1952). A ref, as `isPending` only follows a render later.
  const sending = useRef(false);
  // A customer told it sailed already is told again only on a second click, once who told them and when is said. Any other told already is not recorded again.
  const [asked, setAsked] = useState(false);
  const toldAgain = kind === "sailed" ? toldAgainWords(rows, ticked) : null;
  const tick = (next: (now: string[]) => string[]) => {
    setTicked(next);
    setAsked(false);
  };
  const save = async () => {
    if (sending.current) return;
    if (toldAgain && !asked) return setAsked(true);
    sending.current = true;
    try {
      const answer = await record.mutateAsync({ kind, shipmentIds: ticked, channel, note: note.trim() || undefined, seen: seenOf(rows, ticked) });
      // What the server wrote, not what was ticked: a customer told already gets no second notice.
      const { done, already } = recordedWords(ticked.length, answer.recorded ?? ticked.length);
      if (done) message.success(done);
      if (already) message.warning(already);
      // Recorded, but not in the customer's Communication log: said, never passed off as done (COL-2785).
      const notLogged = notLoggedWords(answer.notLogged);
      if (notLogged) message.warning(notLogged);
      tick(() => []);
      // A note that was written nowhere stays in its box.
      if (done) setNote("");
    } catch (err) {
      message.error(apiErrorMessage(err));
      // Told by somebody meanwhile: the list is read again and says who below, so the next click is the second one.
      setAsked(true);
    } finally {
      sending.current = false;
    }
  };

  if (rows.length === 0) return <p className={`${EMPTY_STATE} m-0`}>{empty}</p>;
  return (
    <div>
      <CustomerMessagesModal sailingId={sailingId} asked={asking} onClose={() => setAsking(null)} onRecorded={() => tick(() => [])} />
      <p className={`${HINT} m-0 px-4 pt-3`}>{intro}</p>
      <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
        <span className="text-[13px] text-slate-700">{ticked.length === 0 ? "Tick the shipments whose customers you told" : ticked.length === 1 ? "1 ticked: told" : `${ticked.length} ticked: told`}</span>
        <Select aria-label="How the customers were told" className="w-[140px]" value={channel} onChange={setChannel} options={CHANNELS} />
        <Input aria-label="Note for the record" className="!w-[260px]" maxLength={500} placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <Button type="primary" disabled={ticked.length === 0} loading={record.isPending} onClick={save}>
          {asked && toldAgain ? "Record again" : "Record as told"}
        </Button>
        <Button disabled={ticked.length === 0} onClick={() => setAsking({ kind, shipmentIds: ticked, at: Date.now() })}>
          Write the messages
        </Button>
      </div>
      {asked && toldAgain && (
        <p className="m-0 px-4 pb-2.5 text-[13px] text-amber-700" role="alert">
          {toldAgain}
        </p>
      )}
      <div className="overflow-x-auto px-4 pb-3">
        <table className="w-full min-w-[760px] border-collapse">
          <thead>
            <tr>
              <th className={`${TH} w-10`}>
                <Checkbox
                  aria-label={kind === "booking_confirmed" ? "Tick all not confirmed yet" : "Tick all not told yet"}
                  checked={allOpenTicked}
                  indeterminate={ticked.length > 0 && !allOpenTicked}
                  disabled={open.length === 0}
                  onChange={(e) => tick(() => (e.target.checked ? open.map((r) => r.shipmentId) : []))}
                />
              </th>
              <th className={`${TH} w-[180px]`}>Internal Reference</th>
              <th className={TH}>Customer</th>
              {kind === "rolled" && <th className={TH}>Where it is now</th>}
              {kind === "left_behind" && <th className={TH}>Why</th>}
              {kind === "dates_changed" && <th className={TH}>Told, and now</th>}
              <th className={`${TH} w-[300px]`}>Customer told</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const isTicked = ticked.includes(r.shipmentId);
              return (
                <tr key={r.shipmentId} className={isTicked ? "bg-indigo-50/60" : ""}>
                  <td className={TD}>
                    <Checkbox aria-label={`Tick ${r.jobNumber}`} checked={isTicked} onChange={(e) => tick((now) => (e.target.checked ? [...now, r.shipmentId] : now.filter((id) => id !== r.shipmentId)))} />
                  </td>
                  <td className={TD}>
                    <Link href={`/shipments/${r.shipmentId}`} className={`${REF} ${LINK} font-semibold`}>
                      {r.jobNumber || "(no number yet)"}
                    </Link>
                  </td>
                  <td className={TD}>{r.customer || <span className="text-amber-700">No customer on the shipment</span>}</td>
                  {kind === "rolled" && (
                    <td className={TD}>
                      {whereNow(r)}
                      {r.movedAt && <span className="text-slate-500"> · {businessDateTime(r.movedAt)}</span>}
                      {r.reason && <span className="block text-[12px] text-slate-500">{r.reason}</span>}
                    </td>
                  )}
                  {kind === "left_behind" && <td className={TD}>{r.reason || <span className="text-slate-500">No reason given</span>}</td>}
                  {kind === "dates_changed" && (
                    <td className={TD}>
                      {(r.moved ?? []).map((m) => (
                        <span key={m.what} className="block">
                          {m.what} {formatDate(m.told)} → <b>{formatDate(m.now)}</b>
                        </span>
                      ))}
                      {!r.moved?.length && <span className="text-slate-500">{r.toldWhat}</span>}
                    </td>
                  )}
                  <td className={TD}>
                    {r.told ? (
                      <span className="text-emerald-700">
                        Told by {CHANNEL_WORD[r.told.channel] ?? r.told.channel}
                        <span className="text-slate-500">
                          {" "}
                          · {r.told.byName || "somebody"} · {businessDateTime(r.told.at)}
                        </span>
                      </span>
                    ) : kind !== "booking_confirmed" ? (
                      <span className="font-medium text-amber-700">Not told yet</span>
                    ) : r.due ? (
                      <span className="font-medium text-amber-700">Not confirmed yet</span>
                    ) : (
                      <span className="text-slate-500">Not confirmed</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// "Customers to tell" on a sailing (Council Outlay 14, C6; Outlay 19, S1, S2): after a departure, after
// shipments were moved on, taken off or left behind, and after its dates moved by 3 days or more, one list per case says which customers were told and records
// the rest together. Each record is the shipment's own customer notice - it stands on the shipment's
// Tracking tab too. The app sends no e-mail: it keeps your word that the customer was told.
// `cancelled`: a cancelled sailing has only those who were to sail on it.
export function CustomersToldCard({ sailingId, cancelled = false }: { sailingId: string; cancelled?: boolean }) {
  const { notices, isLoading, isError } = useSailingNotices(sailingId);
  if (isLoading) return null;
  if (isError || !notices)
    return (
      <SectionCard title="Customers to tell">
        <p className="m-0 text-[13px] text-slate-700" role="alert">
          The customer notices could not be read.
        </p>
      </SectionCard>
    );
  const open = notToldOf(notices);
  if (cancelled)
    return (
      <SectionCard title="Customers to tell" bodyClassName="p-0" extra={open > 0 ? <CountChip count={open} /> : undefined}>
        <NoticeList kind="rolled" rows={notices.rolled} sailingId={sailingId} intro="These shipments were to sail on it: record which customers were told that it was cancelled, and where their cargo goes." empty="No shipment was on this sailing when it was cancelled." />
        <p className={`${HINT} m-0 border-t border-slate-100 px-4 py-2.5`}>The app sends nothing: it records your word that the customer was told. Write the messages prepares one text per customer, for the ticked shipments.</p>
      </SectionCard>
    );
  const toConfirm = bookingsToConfirm(notices);
  return (
    <SectionCard title="Customers to tell" bodyClassName="p-0" extra={open > 0 ? <CountChip count={open} /> : undefined}>
      {!notices.hasSailed && notices.booked && (
        <>
          <h3 className="m-0 border-b border-slate-100 bg-slate-50 px-4 py-2 text-[12px] font-semibold uppercase tracking-wide text-slate-600">
            Booking confirmations{toConfirm > 0 && <span className="ml-2 normal-case tracking-normal text-amber-700">{toConfirm} to confirm</span>}
          </h3>
          <NoticeList kind="booking_confirmed" rows={notices.booked} sailingId={sailingId} intro="The shipments booked on this sailing: confirm to their customers the sailing, the cut-off and where to deliver. “Not confirmed yet” is asked for until the cut-off; shipments moved here, or linked before confirmations were kept, are not asked for." empty="No shipment is booked on this sailing." />
        </>
      )}
      <h3 className="m-0 border-y border-slate-100 bg-slate-50 px-4 py-2 text-[12px] font-semibold uppercase tracking-wide text-slate-600">Sailed</h3>
      {notices.hasSailed ? (
        <NoticeList kind="sailed" rows={notices.sailed} sailingId={sailingId} intro="The sailing has left: record which customers were told their cargo sailed. Listed are the shipments marked Loaded on Linked shipments." empty="No shipment on this sailing is marked Loaded." />
      ) : (
        <p className={`${EMPTY_STATE} m-0`}>Once the sailing&apos;s stage is set to Departed, its customers are listed here to be told.</p>
      )}
      <h3 className="m-0 border-y border-slate-100 bg-slate-50 px-4 py-2 text-[12px] font-semibold uppercase tracking-wide text-slate-600">Rolled to another sailing, or taken off</h3>
      <NoticeList kind="rolled" rows={notices.rolled} sailingId={sailingId} intro="These shipments were moved on from this sailing, or taken off it by hand after their customers were told of it: record which customers were told." empty="No shipment was moved on from this sailing, and none was taken off whose customer was told of it." />
      <h3 className="m-0 border-y border-slate-100 bg-slate-50 px-4 py-2 text-[12px] font-semibold uppercase tracking-wide text-slate-600">Left behind</h3>
      <NoticeList kind="left_behind" rows={notices.leftBehind ?? []} sailingId={sailingId} intro="These shipments are marked Short-shipped and still on this sailing: record which customers were told. It goes to the customer's Communication log too." empty="No shipment on this sailing is marked Short-shipped." />
      <h3 className="m-0 border-y border-slate-100 bg-slate-50 px-4 py-2 text-[12px] font-semibold uppercase tracking-wide text-slate-600">Dates changed</h3>
      <NoticeList kind="dates_changed" rows={notices.datesChanged ?? []} sailingId={sailingId} intro="These customers were told another departure or ETA, 3 days or more away from the one now: record which were told the new one. It goes to the customer's Communication log too." empty="No customer was told a date that has moved by 3 days or more since." />
      <p className={`${HINT} m-0 border-t border-slate-100 px-4 py-2.5`}>
        The app sends nothing: it records your word that the customer was told, on each shipment&apos;s own Tracking tab. Write the messages prepares one text per customer, for the ticked shipments.
      </p>
    </SectionCard>
  );
}
