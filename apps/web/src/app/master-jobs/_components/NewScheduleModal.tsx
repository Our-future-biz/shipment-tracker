"use client";

import { useRef, useState } from "react";
import { Alert, Button, Checkbox, DatePicker, Input, TimePicker } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { AppModal } from "@/components/AppModal";
import { useAskToDiscard } from "@/hooks/useAskToDiscard";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { useMasterJobsOnVessel, useSaveSchedule } from "@/hooks/useMasterJobTelling";
import { ErrCode, apiErrorMessage, isAPIError } from "@/lib/api";
import { answerLost } from "@/lib/masterJobLink";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { masterJobFieldLabel } from "../_lib/fieldLabels";
import { masterJobNamesOf } from "../_lib/masterJobWords";
import { CLOSING_ROWS, PLANNED_ROWS, changesFor, changesWords, expectedOf, hourWithoutDay, looksRolled, scheduleChanges, scheduleOf, showsRow, type Schedule, type ScheduleKey } from "../_lib/newSchedule";

const REASON_MAX = 500;

interface NewScheduleModalProps {
  masterJob: MasterJobItem;
  /** Why the ship, the voyage's dates and the closings are closed to this user, and "Rolled"; "" when they are not. The warehouse's date is open to all. */
  lock: string;
  rolledLock: string;
  onClose: () => void;
  /** Saved: on to the customers to tell. */
  onSaved: () => void;
}

/** The carrier's new schedule in one save: the ship, the dates, the closings and why; "Rolled" on every shipment. */
export function NewScheduleModal({ masterJob, lock, rolledLock, onClose, onSaved }: NewScheduleModalProps) {
  const message = useMessages();
  const names = masterJobNamesOf(masterJob);
  const label = (key: ScheduleKey) => masterJobFieldLabel(key, names);
  const saveSchedule = useSaveSchedule();
  const { data: onVessel = [], isError: othersFailed } = useMasterJobsOnVessel(masterJob.id);
  // As they were when it was sent: once the new vessel may be saved here, those still on the old one are no longer read.
  const [sentWith, setSentWith] = useState<typeof onVessel | null>(null);
  // As it was when the window opened; once a save is refused as changed meanwhile, as it is now.
  const [opened] = useState(() => scheduleOf(masterJob));
  const [refused, setRefused] = useState(false);
  const shown = refused ? scheduleOf(masterJob) : opened;
  const others = sentWith ?? onVessel;
  const [edits, setEdits] = useState<Partial<Schedule>>({});
  const form: Schedule = { ...shown, ...edits };
  const changes = scheduleChanges(shown, edits);
  const [reason, setReason] = useState("");
  const [pickedRolled, setRolled] = useState<boolean | null>(null);
  const left = !!masterJob.actualDeparture;
  const rolled = !left && !rolledLock && (pickedRolled ?? looksRolled(shown, changes));
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  // Saved here, and the others that were not: said before the window goes.
  const [notSaved, setNotSaved] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const sending = useRef(false);
  const ask = useAskToDiscard({ saving, unsaved: !notSaved && (Object.keys(changes).length > 0 || !!reason.trim()), onClose });

  const offered = others.map((other) => ({ other, fields: changesFor(other, masterJob, changes) })).filter(({ fields }) => Object.keys(fields).length > 0);
  const missingDay = hourWithoutDay(form);
  const why =
    Object.keys(changes).length === 0 ? "Change the vessel, a date or a closing first" : missingDay ? `${label(missingDay)}: give the day as well as the hour` : rolled && !reason.trim() ? "Rolled needs a reason" : null;

  const set = (values: Partial<Schedule>) => {
    setEdits((now) => ({ ...now, ...values }));
    setError(null);
    ask.stay();
  };

  const save = async () => {
    if (sending.current || why) return;
    sending.current = true;
    setSaving(true);
    setSentWith(others);
    setError(null);
    ask.stay();
    try {
      const rest = { reason: reason.trim() || undefined, rolled };
      const answer = await saveSchedule.mutateAsync({ masterJobId: masterJob.id, fields: changes, expected: expectedOf(shown, changes), ...rest });
      // Each by itself: one refused holds up neither this one nor the others.
      const failed: string[] = [];
      const saved: string[] = [];
      for (const { other, fields } of offered.filter((o) => !unticked.has(o.other.id))) {
        try {
          await saveSchedule.mutateAsync({ masterJobId: other.id, fields, expected: expectedOf(other.schedule, fields), ...rest });
          saved.push(other.mczNumber);
        } catch (err) {
          failed.push(`${other.mczNumber}: ${apiErrorMessage(err)}`);
        }
      }
      const done = [
        answer.rolled > 0 ? `New schedule saved, ${answer.rolled === 1 ? "1 shipment" : `${answer.rolled} shipments`} marked Rolled` : "New schedule saved",
        saved.length > 0 && `also on ${saved.join(", ")}: tell their customers there too`,
      ];
      message.success(done.filter(Boolean).join("; "));
      if (failed.length > 0) setNotSaved(failed);
      else onSaved();
    } catch (err) {
      setError(apiErrorMessage(err));
      if (!answerLost(err)) setSentWith(null);
      if (isAPIError(err) && err.code === ErrCode.Aborted) setRefused(true);
    } finally {
      sending.current = false;
      setSaving(false);
    }
  };

  const closed = (key: ScheduleKey) => !!lock && key !== "etaWarehouse";
  const day = (key: ScheduleKey) => (
    <DatePicker id={`schedule-${key}`} disabled={closed(key)} className="min-w-0 flex-1" format="DD.MM.YYYY" value={form[key] ? dayjs(form[key]) : null} onChange={(v: Dayjs | null) => set({ [key]: v?.format("YYYY-MM-DD") ?? "", ...(v ? {} : timeCleared(key)) })} />
  );

  return (
    <AppModal
      open
      onClose={ask.close}
      closable={!saving}
      maskClosable={false}
      title="New schedule"
      subtitle={masterJob.mczNumber}
      size="large"
      footer={
        notSaved ? (
          <div className="flex justify-end">
            <Button type="primary" onClick={onSaved}>
              Customers to tell
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {ask.leaving && (
              <span className="mr-auto text-[13px] text-amber-700" role="alert">
                The schedule is not saved. Close again to discard it.
              </span>
            )}
            <Button onClick={ask.close} disabled={saving}>
              {ask.leaving ? "Discard" : "Cancel"}
            </Button>
            <Button type="primary" loading={saving} disabled={!!why} title={why ?? undefined} onClick={save}>
              Save
            </Button>
          </div>
        )
      }
    >
      {notSaved ? (
        <Alert type="warning" showIcon message={`Saved on ${masterJob.mczNumber}, but not on every other one. Put these right on their own page:`} description={notSaved.map((words) => <div key={words}>{words}</div>)} />
      ) : (
        <div className="space-y-4">
          {error && <Alert type="error" showIcon message={error} description={refused ? "What the master job has now is filled in below, with your changes over it. Look it over and save again." : undefined} />}
          {lock && <Alert type="info" showIcon message={`Only ${label("etaWarehouse")} is open to you here`} description={lock} />}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3">
            {(["vessel", "voyage"] as const).filter((key) => showsRow(key, names.freightMode ?? "", shown)).map((key) => (
              <div key={key}>
                <label htmlFor={`schedule-${key}`} className={LABEL_TEXT}>{label(key)}</label>
                <Input id={`schedule-${key}`} disabled={closed(key)} className="mt-1" maxLength={100} value={form[key]} onChange={(e) => set({ [key]: e.target.value })} />
              </div>
            ))}
            {PLANNED_ROWS.map((key) => (
              <div key={key}>
                <label htmlFor={`schedule-${key}`} className={LABEL_TEXT}>{label(key)}</label>
                <div className="mt-1 flex">{day(key)}</div>
              </div>
            ))}
            {CLOSING_ROWS.filter((r) => showsRow(r.day, names.freightMode ?? "", shown)).map((r) => (
              <div key={r.day}>
                <label htmlFor={`schedule-${r.day}`} className={LABEL_TEXT}>{label(r.day)}</label>
                <div className="mt-1 flex gap-2">
                  {day(r.day)}
                  <TimePicker aria-label={`${label(r.day)}, time`} disabled={closed(r.time)} className="w-[100px]" format="HH:mm" needConfirm={false} value={form[r.time] ? dayjs(`2000-01-01T${form[r.time]}`) : null} onChange={(v: Dayjs | null) => set({ [r.time]: v?.format("HH:mm") ?? "" })} />
                </div>
              </div>
            ))}
          </div>
          <div>
            <Checkbox checked={rolled} disabled={left || !!rolledLock} onChange={(e) => setRolled(e.target.checked)}>
              Rolled: the cargo goes with a later sailing
            </Checkbox>
            <p className={`${HINT} m-0 ml-6`}>{left ? "It has an ATD already." : rolledLock || "Kept as Rolled on every shipment, with the reason."}</p>
          </div>
          <div>
            <label htmlFor="schedule-reason" className={LABEL_TEXT}>Reason{rolled ? "" : " (optional)"}</label>
            <Input id="schedule-reason" className="mt-1" maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          {othersFailed && <Alert type="warning" showIcon message="Whether other master jobs sail on the same vessel could not be read" />}
          {offered.length > 0 && (
            <fieldset className="mx-0 border-0 p-0">
              <legend className={`${LABEL_TEXT} p-0`}>Also on the same vessel</legend>
              {offered.map(({ other, fields }) => (
                <div key={other.id} className="mt-1.5">
                  <Checkbox
                    checked={!unticked.has(other.id)}
                    onChange={(e) =>
                      setUnticked((was) => {
                        const next = new Set(was);
                        if (e.target.checked) next.delete(other.id);
                        else next.add(other.id);
                        return next;
                      })
                    }
                  >
                    <span className="font-medium">{other.mczNumber}</span> · {[other.pol, other.pod].filter(Boolean).join(" → ")} · {other.shipments === 1 ? "1 shipment" : `${other.shipments} shipments`}
                  </Checkbox>
                  <p className={`${HINT} m-0 ml-6`}>{changesWords(other.schedule, fields, label)}</p>
                </div>
              ))}
            </fieldset>
          )}
          <p className={`${HINT} m-0`}>Goes on every shipment of the master job, as a date typed on its page does. Then you see which customers to tell.</p>
        </div>
      )}
    </AppModal>
  );
}

/** A closing taken away takes its hour with it. */
const timeCleared = (key: ScheduleKey): Partial<Schedule> => {
  const row = CLOSING_ROWS.find((r) => r.day === key);
  return row ? { [row.time]: "" } : {};
};
