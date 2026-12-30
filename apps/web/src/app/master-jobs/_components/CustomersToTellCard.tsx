"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Button, Checkbox, Input, Select, Spin } from "antd";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useMasterJobCustomers, useRecordCustomersTold } from "@/hooks/useMasterJobTelling";
import { noticeNotLoggedWords } from "@/hooks/useShipmentTracking";
import { apiErrorMessage } from "@/lib/api";
import { NOTICE_KIND_OPTIONS } from "@/lib/customerDraft";
import { useMessages } from "@/lib/toast";
import { BTN_BAR, EMPTY_STATE, HINT, LINK, REF, TD, TH } from "@/styles/ui";
import { isToTell, kindToTell, lastToldWords, nowWords, offersParty, tickOf, tickRefusal, tickStands, toldInput, usualParty, type CustomerToTell, type Party, type Tick } from "../_lib/customersToTell";
import { HouseNoticeModal } from "./HouseNoticeModal";

const CHANNELS = [
  { value: "email", label: "By e-mail" },
  { value: "phone", label: "By phone" },
  { value: "other", label: "Another way" },
];
const KIND_LABEL = new Map<string, string>(NOTICE_KIND_OPTIONS.map((o) => [o.value, o.label]));

/**
 * The customers of the master job's shipments in one list (Council Outlay 17, H3): what each was last told and what it is
 * now. Each is written to in a message of their own; the ones told are ticked and recorded together.
 */
export function CustomersToTellCard({ masterJobId }: { masterJobId: string }) {
  const { data, isPending, isError, error, refetch } = useMasterJobCustomers(masterJobId);
  const record = useRecordCustomersTold(masterJobId);
  const message = useMessages();
  const [ticked, setTicked] = useState<ReadonlyMap<string, Tick>>(new Map());
  const [parties, setParties] = useState<Readonly<Record<string, Party>>>({});
  const [channel, setChannel] = useState("email");
  const [note, setNote] = useState("");
  // Not recorded, by shipment: why, and the notice that tells the same already ("" for another reason).
  const [refused, setRefused] = useState<ReadonlyMap<string, { why: string; alreadyTold: string }>>(new Map());
  const [writing, setWriting] = useState<CustomerToTell | null>(null);
  const sending = useRef(false);

  if (isPending) {
    return (
      <SectionCard title="Customers to tell">
        <div className="flex justify-center py-4">
          <Spin />
        </div>
      </SectionCard>
    );
  }
  if (!data) {
    return (
      <SectionCard title="Customers to tell">
        <p className="m-0 text-[13px] text-slate-700" role="alert">
          The customers could not be read - {apiErrorMessage(error)}.{" "}
          <Button size="small" onClick={() => void refetch()}>
            Retry
          </Button>
        </p>
      </SectionCard>
    );
  }

  const { customers } = data;
  const partyOf = (c: CustomerToTell): Party => (offersParty(c) ? (parties[c.shipmentId] ?? usualParty(c)) : "customer");
  const mayTick = (c: CustomerToTell) => !tickRefusal(c, partyOf(c));
  // A row that left the list, can no longer be ticked, was told meanwhile or has other dates now takes its tick with it.
  const isTicked = (c: CustomerToTell) => mayTick(c) && tickStands(c, ticked.get(c.shipmentId), !!refused.get(c.shipmentId)?.alreadyTold);
  const chosen = customers.filter(isTicked);
  const toTell = customers.filter(isToTell);
  const tickable = toTell.filter(mayTick);
  const allTicked = tickable.length > 0 && tickable.every(isTicked);
  const again = chosen.length > 0 && chosen.every((c) => refused.get(c.shipmentId)?.alreadyTold);

  const tick = (rows: readonly CustomerToTell[], on: boolean) =>
    setTicked((was) => {
      const next = new Map(was);
      for (const c of rows) {
        if (on) next.set(c.shipmentId, tickOf(c));
        else next.delete(c.shipmentId);
      }
      return next;
    });

  const save = async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      const { recorded, notRecorded, notLogged } = await record.mutateAsync({
        channel,
        note: note.trim() || undefined,
        told: chosen.map((c) => toldInput(c, partyOf(c), refused.get(c.shipmentId)?.alreadyTold, ticked.get(c.shipmentId)?.kind)),
      });
      if (recorded > 0) {
        message.success(recorded === 1 ? "1 customer recorded as told" : `${recorded} customers recorded as told`);
        setNote("");
      }
      for (const jobNumber of notLogged) message.warning(noticeNotLoggedWords(jobNumber));
      setRefused(new Map(notRecorded.map(({ shipmentId, why, alreadyTold }) => [shipmentId, { why, alreadyTold }])));
      setTicked((was) => new Map([...was].filter(([id]) => notRecorded.some((r) => r.shipmentId === id))));
    } catch (err) {
      message.error(apiErrorMessage(err));
    } finally {
      sending.current = false;
    }
  };

  return (
    <SectionCard title="Customers to tell" extra={toTell.length > 0 ? <CountChip count={toTell.length} /> : undefined} bodyClassName="p-0">
      {customers.length === 0 ? (
        <p className={`m-0 ${EMPTY_STATE}`}>No shipments on this master job yet.</p>
      ) : (
        <>
          {isError && <p className="m-0 px-4 pt-3 text-[13px] text-amber-700" role="alert">This list could not be read again: {apiErrorMessage(error)}</p>}
          {!data.partiesRead && <p className="m-0 px-4 pt-3 text-[13px] text-amber-700">The Customer Database could not be asked which customers are agents, so every notice is shown for the customer.</p>}
          <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
            <span className="text-[13px] text-slate-700">{chosen.length === 0 ? "Tick the customers you told" : `${chosen.length} ticked: told`}</span>
            <Select aria-label="How the customers were told" className="w-[140px]" value={channel} onChange={setChannel} options={CHANNELS} />
            <Input aria-label="Note for the record" className="!w-[260px]" maxLength={1000} placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button type="primary" disabled={chosen.length === 0} loading={record.isPending} onClick={save}>
              {again ? "Record again" : "Record as told"}
            </Button>
          </div>
          <div className="relative overflow-x-auto px-4 pb-3">
            <table className="w-full min-w-[960px] table-fixed border-separate border-spacing-0">
              <thead>
                <tr>
                  <th scope="col" className={`${TH} w-10`}>
                    <Checkbox
                      aria-label="Tick all still to tell"
                      checked={allTicked}
                      indeterminate={chosen.length > 0 && !allTicked}
                      disabled={tickable.length === 0}
                      onChange={(e) => tick(e.target.checked ? tickable : customers, e.target.checked)}
                    />
                  </th>
                  <th scope="col" className={`${TH} w-[150px]`}>Shipment</th>
                  <th scope="col" className={`${TH} w-[230px]`}>Who is told</th>
                  <th scope="col" className={TH}>Last told</th>
                  <th scope="col" className={TH}>Now</th>
                  <th scope="col" className={`${TH} w-[190px]`}>Message</th>
                </tr>
              </thead>
              <tbody className="[&>tr:last-child>td]:border-b-0">
                {customers.map((c) => {
                  const party = partyOf(c);
                  const why = tickRefusal(c, party);
                  const problem = refused.get(c.shipmentId)?.why;
                  return (
                    <tr key={c.shipmentId} className={`align-top ${isTicked(c) ? "bg-indigo-50/60" : ""}`}>
                      <td className={TD}>
                        <Checkbox aria-label={`Tick ${c.jobNumber}`} title={why ?? undefined} disabled={!!why} checked={isTicked(c)} onChange={(e) => tick([c], e.target.checked)} />
                      </td>
                      <td className={TD}>
                        <Link href={`/shipments/${c.shipmentId}?tab=tracking`} className={`${REF} ${LINK} font-medium`}>
                          {c.jobNumber}
                        </Link>
                        {c.leftBehind && <span className={`${HINT} block`}>Short-shipped</span>}
                      </td>
                      <td className={TD}>
                        {offersParty(c) ? (
                          <Select
                            aria-label={`Who is told about ${c.jobNumber}`}
                            className="w-full"
                            size="small"
                            value={party}
                            onChange={(next: Party) => setParties((was) => ({ ...was, [c.shipmentId]: next }))}
                            options={[
                              { value: "consignee", label: `Consignee: ${c.consignee}` },
                              { value: "customer", label: `Agent: ${c.customer}` },
                            ]}
                          />
                        ) : (
                          <span className="break-words">{c.customer || <span className="text-amber-700">No customer on the shipment</span>}</span>
                        )}
                      </td>
                      <td className={`${TD} break-words`}>{c.told ? lastToldWords(c) : <span className={c.delivered ? "text-slate-500" : "font-medium text-amber-700"}>Never told</span>}</td>
                      <td className={`${TD} break-words tabular-nums`}>
                        <span className={isToTell(c) && c.told ? "font-medium text-amber-700" : ""}>{nowWords(c)}</span>
                        {problem && <span className="block text-[12px] font-normal text-amber-700" role="alert">{problem}</span>}
                      </td>
                      <td className={TD}>
                        <button type="button" onClick={() => setWriting(c)} className={BTN_BAR} aria-label={`Write the message for ${c.jobNumber}`}>
                          Write
                        </button>
                        {isToTell(c) && <span className={`${HINT} block mt-0.5`}>{KIND_LABEL.get(kindToTell(c))}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className={`${HINT} m-0 border-t border-slate-100 px-4 py-2.5`}>The app sends nothing. Write prepares one message per customer for your own mail program; a tick keeps that they were told the dates shown here.</p>
        </>
      )}
      {writing && <HouseNoticeModal shipmentId={writing.shipmentId} kind={kindToTell(writing)} party={partyOf(writing)} onClose={() => setWriting(null)} />}
    </SectionCard>
  );
}
