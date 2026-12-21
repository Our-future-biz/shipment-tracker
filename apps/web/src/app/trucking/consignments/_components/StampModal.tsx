"use client";

import { useState } from "react";
import dayjs from "dayjs";
import { Alert, DatePicker, Input, Modal, Radio } from "antd";
import type { PodCheckInput, StampKind } from "@/hooks/useTruckingConsignments";
import { addDays, businessDayOf, businessToday } from "@/lib/date";
import { actionReasonOk } from "@/lib/managerActions";
import { STAMP_LABELS, stampTimeProblem } from "../../_lib/consignments";
import { podCheckDraft, podCheckProblem, podCheckToSend, podReasonAsked } from "../../_lib/podCheck";
import { PodCheckFields } from "./PodCheckFields";

const MEANING: Record<StampKind, string> = {
  confirmed: "The haulier confirmed the transport order.",
  pickedUp: "The goods were loaded at the pick-up site.",
  delivered: "The goods were handed over at the delivery site. The job's actual delivery date is written to Shipments.",
  podReceived:
    "The signed proof of delivery is in, and you say how it came back. When every consignment of the job has its POD checked and no exception is open, the job's Shipment Status moves to Billing.",
};

interface StampModalProps {
  /** When the consignment was booked: no stamp is dated before it (Council Outlay 16, D32). */
  bookedAt: string;
  kind: StampKind;
  /** A manager stamping POD received without a POD document: said in the dialog. */
  note?: string;
  /** POD received with no POD file on record: the manager says why (Test Council S6-Q2 (b)). */
  noPodFile?: boolean;
  /** POD received: the haulier's own word on the POD it uploaded (haulierPodWord) - "Clean" over its remarks asks why. */
  haulierPod?: { haulierCondition: PodCheckInput["condition"] | null; haulierRemarks: string } | null;
  /** POD received: our warehouse noted damaged or missing pieces of the job, so "Clean" is not offered. */
  hubDamage?: boolean;
  /** Picked up: the haulier's sanctions hit as Needs attention says it - then a manager's stamp, with the reason (Test Council S10-Q1). */
  haulierHit?: string | null;
  manager?: boolean;
  onClose: () => void;
  /** null = now; POD received comes with its check. Rejects to keep the dialog open (the caller reports the error). */
  onSubmit: (at: string | null, podCheck?: PodCheckInput, overrideReason?: string) => Promise<unknown>;
}

// Stamps a step of a consignment, now or at an earlier time (up to 7 days back, not before the booking). Stamps are final:
// a manager may void one, with a reason, and the history keeps both. POD received also says how the
// POD came back - clean, or with remarks, which open an exception (Owl Council 3, R9 · C2).
export const StampModal = ({ bookedAt, kind, note, noPodFile = false, haulierPod = null, hubDamage = false, haulierHit = null, manager = false, onClose, onSubmit }: StampModalProps) => {
  const [when, setWhen] = useState<"now" | "earlier">("now");
  const [at, setAt] = useState<string | null>(null);
  const [check, setCheck] = useState(() => podCheckDraft(haulierPod));
  const [busy, setBusy] = useState(false);
  const pod = kind === "podReceived";
  const chosen = when === "now" ? null : at;
  const timeProblem = when === "earlier" ? (at ? stampTimeProblem(at, bookedAt) : "Pick the time") : null;
  const reasonAsked = pod ? podReasonAsked(check, { noFile: noPodFile, haulierCondition: haulierPod?.haulierCondition ?? null }) : null;
  const checkProblem = pod ? podCheckProblem(check, hubDamage, !!reasonAsked) : null;
  const label = STAMP_LABELS[kind];
  const weekBack = addDays(businessToday(), -7);
  const bookedDay = businessDayOf(bookedAt);
  const firstDay = bookedDay > weekBack ? bookedDay : weekBack;
  const outOfReach = (d: dayjs.Dayjs) => d.format("YYYY-MM-DD") > businessToday() || d.format("YYYY-MM-DD") < firstDay;
  const [override, setOverride] = useState("");
  const hit = kind === "pickedUp" ? haulierHit : null;
  const hitProblem = hit && (!manager || !actionReasonOk(override));

  const handleOk = async () => {
    setBusy(true);
    try {
      await onSubmit(chosen, pod ? podCheckToSend(check, { reasonAsked: !!reasonAsked }) : undefined, hit ? override.trim() : undefined);
      onClose();
    } catch {
      // Reported by the caller.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={`Stamp ${label}`}
      okText={`Stamp ${label}`}
      okButtonProps={{ disabled: !!timeProblem || !!checkProblem || !!hitProblem }}
      confirmLoading={busy}
      onOk={handleOk}
      onCancel={onClose}
      destroyOnHidden
    >
      <p className="mt-0 text-[13px] text-slate-600">{MEANING[kind]} Stamps are final; a manager can void one with a reason (any user the haulier&apos;s confirmation, before the pick-up), and the history keeps both.</p>
      {note && <Alert className="mb-3" type="info" showIcon message={note} />}
      {hit && (
        <div className="mb-3">
          <Alert
            type="error"
            showIcon
            message={`${hit}.`}
            description={manager ? "The goods are not loaded with this haulier unless a manager says so: give the reason, it is kept in the history." : "Only a manager stamps Picked up now, with the reason."}
          />
          {manager && <Input.TextArea className="mt-2" aria-label="Reason for stamping it all the same" rows={2} maxLength={500} placeholder="Why the goods are loaded all the same" value={override} onChange={(e) => setOverride(e.target.value)} />}
        </div>
      )}
      {pod && (
        <div className="mb-4">
          <div className="mb-2 text-[13px] font-medium text-slate-700">How did the POD come back?</div>
          {hubDamage && <Alert className="mb-2" type="warning" showIcon message="Our warehouse noted damaged or missing pieces on this job: the POD is checked with remarks." />}
          <PodCheckFields value={check} onChange={setCheck} cleanRefused={hubDamage} reasonAsked={reasonAsked} />
          {checkProblem && check.condition && <div className="mt-1 text-[12px] text-red-600">{checkProblem}</div>}
        </div>
      )}
      <Radio.Group
        aria-label="When"
        value={when}
        onChange={(e) => setWhen(e.target.value)}
        options={[
          { value: "now", label: "Now" },
          { value: "earlier", label: "Earlier (up to 7 days back)" },
        ]}
      />
      {when === "earlier" && (
        <div className="mt-3">
          <DatePicker
            aria-label={`${label} time`}
            showTime={{ format: "HH:mm" }}
            format="DD.MM.YYYY HH:mm"
            className="w-full"
            value={at ? dayjs(at) : null}
            // The warehouse's calendar (Prague), not the browser's: today and up to 7 days back, from the day it was booked.
            disabledDate={outOfReach}
            onChange={(d) => setAt(d ? d.toISOString() : null)}
            // A day typed that is out of reach never comes through onChange: the time chosen before stayed, and would
            // have been stamped. Such a day is taken as typed, and refused with the reason (stampTimeProblem). A day in
            // reach still counts only once confirmed (OK, Enter or leaving the box), through onChange.
            onCalendarChange={(d) => {
              const typed = Array.isArray(d) ? d[0] : d;
              if (typed && outOfReach(typed)) setAt(typed.toISOString());
            }}
          />
          {timeProblem && at && <div className="mt-1 text-[12px] text-red-600">{timeProblem}</div>}
        </div>
      )}
    </Modal>
  );
};
