"use client";

import { useEffect, useState } from "react";
import { Button, Checkbox } from "antd";
import { AppModal } from "@/components/AppModal";
import { SailingFactsTable } from "@/components/coLoading/SailingFactsTable";
import { useSailingMoved, useSailingShipmentFacts, type useSailingMasterJob } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT, REF } from "@/styles/ui";
import { changeWords, closingHourCleared, movedWords, toCopyOf } from "../_lib/shipmentFacts";
import { MasterJobChanges } from "./SailingMasterJobFactsModal";

/**
 * "The sailing moved" (Council Outlay 19, K1): after an edit of its vessel or dates, one question for everything that carries
 * them - its Master Job, each shipment of none with the ETA worked out, and a line in the chat of each one changed. All
 * ticked at first; nothing is written until it is confirmed. What refuses is named and stays to be read, the rest is done.
 */
export function SailingMovedModal({ open, onClose, sailingId, sailingName, sailingMasterJob }: { open: boolean; onClose: () => void; sailingId: string; sailingName: string; sailingMasterJob: ReturnType<typeof useSailingMasterJob> }) {
  // Read when it opens; the page has read them again just before.
  const { facts } = useSailingShipmentFacts(sailingId, open);
  const moved = useSailingMoved(sailingId);
  const message = useMessages();
  const [withMasterJob, setWithMasterJob] = useState(true);
  const [unticked, setUnticked] = useState<string[]>([]);
  const [chat, setChat] = useState(true);
  const [left, setLeft] = useState<string[]>([]);
  useEffect(() => {
    if (!open) return;
    setWithMasterJob(true);
    setUnticked([]);
    setChat(true);
    setLeft([]);
  }, [open]);

  const masterJob = sailingMasterJob.data?.masterJob;
  const changes = masterJob?.changes ?? [];
  const hourCleared = closingHourCleared(changes, masterJob?.closingTime);
  const rows = toCopyOf(facts);
  const ticked = rows.map((f) => f.shipmentId).filter((id) => !unticked.includes(id));
  // In a Master Job the facts come from there; one in another sailing's, or gone already, is left alone and named.
  const inMasterJob = new Set((sailingMasterJob.data?.shipments ?? []).filter((s) => s.place === "on").map((s) => s.shipmentId));
  const alone = facts.filter((f) => f.skipped && f.changes.length > 0 && !(changes.length > 0 && inMasterJob.has(f.shipmentId)));
  const changesMasterJob = withMasterJob && changes.length > 0;
  const nothing = ticked.length === 0 && !changesMasterJob;

  const carry = async () => {
    try {
      const result = await moved.mutateAsync({ shipmentIds: ticked, masterJob: changesMasterJob ? changes : undefined, chat });
      const words = movedWords(result, masterJob?.mczNumber ?? "The Master Job");
      if (words.done) message.success(`${sailingName}: ${words.done}`);
      if (words.left.length > 0) return setLeft(words.left);
      // Nothing written and nothing refused, as when a colleague did it first.
      if (!words.done) message.warning("Nothing was changed: they have what the sailing gives by now.");
      onClose();
    } catch (err) {
      setLeft([apiErrorMessage(err)]);
    }
  };

  return (
    <AppModal
      open={open}
      onClose={onClose}
      closable={!moved.isPending}
      size="large"
      title="The sailing moved"
      subtitle={`${sailingName} is saved. What carries its old vessel or dates is listed here: untick what is to stay.`}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Checkbox checked={chat} disabled={nothing || moved.isPending} onChange={(e) => setChat(e.target.checked)}>
            Put a line in the chat of each changed shipment
          </Checkbox>
          <span className="ml-auto flex gap-2">
            <Button onClick={onClose} disabled={moved.isPending}>
              {left.length > 0 ? "Close" : "Leave them as they are"}
            </Button>
            <Button type="primary" loading={moved.isPending} disabled={nothing} onClick={() => void carry()}>
              Change the ticked
            </Button>
          </span>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {changes.length > 0 && (
          <div className="flex flex-col gap-2">
            <Checkbox checked={withMasterJob} onChange={(e) => setWithMasterJob(e.target.checked)}>
              <b>{masterJob!.mczNumber}</b>, its Master Job, and the shipments in it
            </Checkbox>
            <MasterJobChanges changes={changes} />
            {hourCleared && <p className="m-0 text-[13px] text-amber-800">{hourCleared}</p>}
            {changes.some((c) => c.field === "estimatedDeparture") && <p className={`${HINT} m-0`}>Its ETA stays as it is: correct it on the Master Job once the carrier gives a new one. A Short-shipped one keeps its own vessel, voyage and ETD.</p>}
          </div>
        )}
        {rows.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className={LABEL_TEXT}>{changes.length > 0 || inMasterJob.size > 0 ? "Shipments in no Master Job" : "Shipments"}</span>
            <SailingFactsTable facts={rows} ticked={ticked} onTick={(ids) => setUnticked(rows.map((f) => f.shipmentId).filter((id) => !ids.includes(id)))} />
            <p className={`${HINT} m-0`}>A value in amber is on the shipment now and would be replaced. The ETA is worked out from the service&apos;s days at sea.</p>
          </div>
        )}
        {changes.length === 0 && rows.length === 0 && (
          <p className="m-0 text-[13px] text-slate-700" role="status">
            The Master Job and the shipments have what this sailing gives.
          </p>
        )}
        {alone.length > 0 && (
          <div className={HINT}>
            Left alone though they differ:
            <ul className="m-0 list-none p-0">
              {alone.map((f) => (
                <li key={f.shipmentId}>
                  <span className={REF}>{f.jobNumber}</span> ({f.skipped!.replace(/\.$/, "").toLowerCase()}) — {changeWords(f.changes).join(" · ")}
                </li>
              ))}
            </ul>
          </div>
        )}
        {left.length > 0 && (
          <ul className="m-0 list-none p-0 text-[13px] text-red-600" role="alert">
            {left.map((words) => (
              <li key={words}>{words}</li>
            ))}
          </ul>
        )}
        <p className={`${HINT} m-0`}>Customers told another departure or ETA, 3 days or more away, are listed under Checklist and history, Customers to tell.</p>
      </div>
    </AppModal>
  );
}
