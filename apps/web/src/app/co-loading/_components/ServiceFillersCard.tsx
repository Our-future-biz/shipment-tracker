"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Button, Input } from "antd";
import { AppModal } from "@/components/AppModal";
import { LoadFailed } from "@/components/LoadFailed";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { Pill } from "@/components/Pill";
import { useServiceFillers } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessDayOf, formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { EMPTY_STATE, HINT, LABEL_TEXT, LINK, TD, TH } from "@/styles/ui";
import { calledWords, callListText, noFillersWords } from "../_lib/fillers";
import { RefreshFailed } from "./ReadFailed";

// Who fills the box, and who is missing (Owl Council 2, S12): the service's customers by W/M over its
// last eight sailings that left, and those not seen for four weeks - a call list to copy. The names lead to the Customer
// Database, who looks after each is said, and a call made is kept beside the name until they book again (Council Outlay 19, S9). No money.
const momentDay = (at: string) => formatDate(businessDayOf(at));

export function ServiceFillersCard({ serviceId, serviceName }: { serviceId: string; serviceName: string }) {
  const message = useMessages();
  const { fillers, isLoading, refreshFailed, error, refetch, called } = useServiceFillers(serviceId);
  const [calling, setCalling] = useState<{ customerId: string; customer: string } | null>(null);
  if (isLoading) return null;
  if (!fillers)
    return (
      <SectionCard title="Who fills the box">
        <LoadFailed what="the customers" error={apiErrorMessage(error)} onRetry={() => void refetch()} />
      </SectionCard>
    );
  const missing = fillers.customers.filter((c) => c.notSeen).length;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(callListText(serviceName, fillers.customers, formatDate, momentDay));
      message.success("Call list copied");
    } catch {
      message.error("Could not copy the call list");
    }
  };
  return (
    <SectionCard
      title="Who fills the box"
      bodyClassName="p-0"
      extra={
        <>
          {fillers.customers.length > 0 && <CountChip count={fillers.customers.length} />}
          {missing > 0 && (
            <Button size="small" onClick={() => void copy()}>
              Copy call list ({missing})
            </Button>
          )}
        </>
      }
    >
      {refreshFailed && <RefreshFailed what="list of customers" onRetry={refetch} />}
      {fillers.sailings === 0 ? (
        <p className={`${EMPTY_STATE} m-0`}>No sailing of the service has left yet: the list starts with the first.</p>
      ) : fillers.customers.length === 0 ? (
        // Sailings left with nothing counted in them: said, not a table of headings alone.
        <p className={`${EMPTY_STATE} m-0`}>{noFillersWords(fillers.sailings)}</p>
      ) : (
        <>
          <p className="m-0 border-b border-slate-100 px-4 py-2.5 text-[13px] text-slate-700">
            Over the last {fillers.sailings} sailing{fillers.sailings === 1 ? "" : "s"} that left{fillers.from && ` (${formatDate(fillers.from)} – ${formatDate(fillers.to)})`}:{" "}
            {fillers.totalWm.toLocaleString("en-US", { maximumFractionDigits: 2 })} W/M. <span className={HINT}>Short-shipped cargo is not counted. Not seen: their last sailing left more than four weeks ago, nothing of theirs is on a sailing to come and none was left behind since.</span>
          </p>
          <div className="overflow-x-auto px-4 py-3">
            <table className="w-full min-w-[860px] border-collapse">
              <thead>
                <tr>
                  <th className={TH}>Customer</th>
                  <th className={TH}>Looked after by</th>
                  <th className={`${TH} text-right`}>W/M</th>
                  <th className={`${TH} text-right`}>Share</th>
                  <th className={`${TH} text-right`}>Shipments</th>
                  <th className={`${TH} text-right`}>Sailings</th>
                  <th className={TH}>Last sailing</th>
                  <th className={TH}>Call</th>
                </tr>
              </thead>
              <tbody>
                {fillers.customers.map((c) => (
                  <tr key={c.customerId ?? `typed:${c.customer}`}>
                    <td className={TD}>
                      {c.customerId ? (
                        <Link href={`/customers/${c.customerId}`} className={LINK}>
                          {c.customer}
                        </Link>
                      ) : (
                        c.customer
                      )}
                      {c.notSeen && (
                        <Pill tone="amber" className="ml-1.5">
                          not seen for 4 weeks
                        </Pill>
                      )}
                    </td>
                    <td className={TD}>{c.owner || <span className="text-slate-500">{c.customerId ? "Nobody" : "Not in the Customer Database"}</span>}</td>
                    <td className={`${TD} text-right tabular-nums`}>{c.wm.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td>
                    <td className={`${TD} text-right tabular-nums`}>{c.sharePct.toFixed(1)} %</td>
                    <td className={`${TD} text-right tabular-nums`}>{c.shipments}</td>
                    <td className={`${TD} text-right tabular-nums`}>{c.sailings}</td>
                    <td className={`${TD} tabular-nums`}>{formatDate(c.lastDeparture) || "—"}</td>
                    <td className={TD}>
                      {c.called && <span className="block text-[12px] text-emerald-700 [overflow-wrap:anywhere]">{calledWords(c.called, momentDay)}</span>}
                      {c.notSeen && c.customerId && (
                        <Button size="small" onClick={() => setCalling({ customerId: c.customerId!, customer: c.customer })}>
                          {c.called ? "Called again" : "Called"}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {calling && (
        <CalledModal
          key={calling.customerId}
          customer={calling.customer}
          onClose={() => setCalling(null)}
          onSave={async (note) => {
            const answer = await called.mutateAsync({ customerId: calling.customerId, note: note || undefined });
            if (answer.logged) message.success(`Call to ${calling.customer} recorded`);
            else message.warning(`The call to ${calling.customer} is recorded here, but not in its Communication log. Write it there yourself.`);
          }}
        />
      )}
    </SectionCard>
  );
}

/** A call to a customer not seen: what was said, kept here and in the customer's Communication log. */
function CalledModal({ customer, onClose, onSave }: { customer: string; onClose: () => void; onSave: (note: string) => Promise<void> }) {
  const message = useMessages();
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  // A double click is one call: the state only follows a render later.
  const sending = useRef(false);
  const save = async () => {
    if (sending.current) return;
    sending.current = true;
    setSaving(true);
    try {
      await onSave(note.trim());
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err));
      setSaving(false);
    } finally {
      sending.current = false;
    }
  };
  return (
    <AppModal
      open
      onClose={onClose}
      closable={!saving}
      maskClosable={false}
      title={`Called ${customer}`}
      subtitle="Kept beside the name until they book again, and in their Communication log."
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="primary" loading={saving} onClick={() => void save()}>
            Record the call
          </Button>
        </div>
      }
    >
      <label className="flex flex-col gap-1.5">
        <span className={LABEL_TEXT}>What they said (optional)</span>
        <Input.TextArea aria-label="What they said" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
    </AppModal>
  );
}
