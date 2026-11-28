"use client";

import { useState } from "react";
import { Button, Checkbox, Dropdown, Input, Radio, Tooltip } from "antd";
import { CheckOutlined, DownOutlined } from "@ant-design/icons";
import { AppModal } from "@/components/AppModal";
import { Pill } from "@/components/Pill";
import { useSailingDeparture, useSailingScreening, useSailingStage, useSailingUtilization, type SailingStageInput } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessToday, formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { BTN } from "@/styles/ui";
import {
  departureAsks,
  departureDayOf,
  departureIds,
  differingAtds,
  isLeaving,
  isSetBack,
  knownScreeningHits,
  loadStateOf,
  markCounts,
  notSailedWords,
  notSailingWith,
  notYoursWords,
  offSailingAnswerFor,
  offSailingGiven,
  replaceWords,
  stagePick,
  unmarkedCount,
  type OffSailingAnswer,
  type OffSailingGiven,
} from "../_lib/loadState";
import { SAILING_STAGE_LABEL, SAILING_STAGE_TONE, SAILING_STAGES, stageOf, type SailingStage } from "../_lib/sailings";

const HINTS: Record<SailingStage, string> = {
  open: "Cargo is still taken",
  closed: "Linking or removing a shipment asks for a reason",
  departed: "The sailing has left",
  arrived: "At the port of discharge",
  devanned: "The box is unpacked",
};

/** A sailing's stage as a pill, for lists: nothing for an open one, which is the usual. */
export function SailingStagePill({ sailing }: { sailing: { stage?: string | null } }) {
  const stage = stageOf(sailing);
  return stage === "open" ? null : <Pill tone={SAILING_STAGE_TONE[stage]}>{SAILING_STAGE_LABEL[stage]}</Pill>;
}

/** What the open dialog is for: the sailing leaves, a manager sets one that left back, or a manager closes it with a screening match aboard. */
type Asked = { stage: SailingStage; kind: "leave" | "back" | "reason" };

// A sailing's stage in its header, set by hand (Council Outlay 14, C3): Open, Closed for cargo,
// Departed, Arrived, Devanned; every change is kept in the sailing's record. Read-only while the
// service is closed. The rules of Owl Council 2 and Test Council S1/S2, which the server judges again:
// - It leaves only once every counted shipment is marked Loaded or Short-shipped. While some are
//   not, whoever sets it says the rest was loaded - for as many as the dialog shows (L1, S1-12).
// - Once it has left, only a manager or an admin sets it back (C11), and is offered to clear the
//   actual departure it wrote (S1-08).
// - Leaving is one step (L13), from any stage it leaves by (S1-12): the day it left becomes the
//   sailing's departure date (S1-Q2) and is written, as the Actual Departure, to its Master Job and
//   its loaded shipments in none - never over an ATD already recorded unasked (S1-02), never through
//   the Master Job onto a house that did not sail (S1-01), and only where the person may change the
//   house (S1-04). Only the houses the person agreed to are taken off the Master Job, and whether a
//   house on it but on no sailing sailed in this box is asked (Review R1-M2). A shipment's status is
//   not changed here: its own page offers it.
// - With a screening match aboard, closing for cargo and leaving are a manager's, with the reason (S2-Q2).
export function SailingStageControl({ sailing, readOnly, isManager }: { sailing: { id: string; stage?: string | null; departureDate?: string | null }; readOnly: boolean; isManager: boolean }) {
  const stage = stageOf(sailing);
  const set = useSailingStage(sailing.id);
  const message = useMessages();
  // The box's rows carry each shipment's mark; while they are not read, the server still judges.
  const { box } = useSailingUtilization(sailing.id);
  const rows = box?.rows ?? [];
  // The screening marks as the sailing's card reads them: a match known counts whatever `read` says (Review R1-m4). The server judges again.
  const { screening } = useSailingScreening(sailing.id);
  const screeningHits = knownScreeningHits(screening);
  const context = { unmarked: unmarkedCount(rows), isManager, screeningHits };
  const [asked, setAsked] = useState<Asked | null>(null);
  const [error, setError] = useState<string | null>(null);
  // On leaving: the day it left, and what goes with it.
  const [atd, setAtd] = useState("");
  const [writeAtd, setWriteAtd] = useState(true);
  const [replace, setReplace] = useState(false);
  // The short-shipped houses and those on another sailing: off the Master Job first, ticked by default (Review R1-M2).
  const [leaveMasterJob, setLeaveMasterJob] = useState(true);
  // The houses on the Master Job but on no sailing: whether they sailed in this box, asked with no answer given for the person -
  // kept with the houses it was given for (second review, Minor 3).
  const [answerGiven, setAnswerGiven] = useState<OffSailingGiven | null>(null);
  // On a manager's set-back: clear the ATD it wrote.
  const [clearAtd, setClearAtd] = useState(true);
  const [reason, setReason] = useState("");
  // What the dialog shows: the Master Job's ATD, its houses that did not sail, the ATDs recorded.
  const { departure, isLoading: departureLoading, isFetching: departureReading } = useSailingDeparture(sailing.id, !!asked && asked.kind !== "reason");
  const leaving = asked?.kind === "leave";
  const today = businessToday();
  const restLoaded = context.unmarked > 0;
  // The day it left: what is recorded already, else the planned day, else today - and what the person typed.
  const loaded = rows.filter((r) => r.counted && loadStateOf(r) === "loaded").map((r) => r.shipmentId);
  const day = atd || departureDayOf(sailing, departure, today, loaded);
  const notSailing = notSailingWith(departure?.notSailed ?? [], restLoaded);
  const asks = departureAsks(notSailing);
  // The answer holds only for the houses it was given for: once the list is another (read again after a refused Set), it is asked again.
  const offSailingAnswer = offSailingAnswerFor(answerGiven, asks.offSailing);
  // Exactly the houses the dialog shows (Review R1-M2): one put on the Master Job since stays on it.
  const ids = departureIds(asks, { writeAtd, takeOff: leaveMasterJob, offSailing: offSailingAnswer });
  // What the step would really change for this day and these ticks and answers, as the server weighs it (Review R1-m10).
  const weighed = useSailingDeparture(sailing.id, leaving && writeAtd && !!departure && /^\d{4}-\d{2}-\d{2}$/.test(day), { actualDeparture: day, markLoaded: restLoaded, replaceAtd: replace, ...ids });
  const pill = <Pill tone={SAILING_STAGE_TONE[stage]}>{SAILING_STAGE_LABEL[stage]}</Pill>;
  if (readOnly) return pill;

  const send = async (input: SailingStageInput) => {
    const answer = await set.mutateAsync(input);
    const done = answer.atd ? (answer.atd.cleared !== undefined ? ` · actual departure cleared on ${answer.atd.cleared === 1 ? "1 shipment" : `${answer.atd.cleared} shipments`}` : ` · actual departure written to ${answer.atd.written === 1 ? "1 shipment" : `${answer.atd.written} shipments`}`) : "";
    message.success(`Stage set to ${SAILING_STAGE_LABEL[stageOf({ stage: input.stage })]}${done}`);
    // What was not written stays to be read: it is put right by hand.
    for (const note of answer.atd?.notes ?? []) message.warning(note);
  };
  const open = (next: SailingStage, kind: Asked["kind"]) => {
    setError(null);
    setAtd("");
    setWriteAtd(true);
    setReplace(false);
    setLeaveMasterJob(true);
    setAnswerGiven(null);
    setClearAtd(true);
    setReason("");
    setAsked({ stage: next, kind });
  };
  const pick = async (next: SailingStage) => {
    if (next === stage) return;
    const picked = stagePick(sailing, next, context);
    if (picked.kind === "denied") return void message.error(picked.why);
    // Every pick it leaves by asks for the day it left; a manager's set-back asks about the ATD it wrote.
    if (isLeaving(sailing, next)) return open(next, "leave");
    if (isSetBack(sailing, next) && isManager) return open(next, "back");
    if (picked.kind === "reason") return open(next, "reason");
    try {
      await send({ stage: next });
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };

  // The ATDs that differ and the houses the person may not change, as the server weighs the dialog's day and choices (Review R1-m1, R1-m10).
  const differing = weighed.departure?.differing ?? differingAtds(departure, day);
  const notYours = isManager ? [] : (weighed.departure?.notYours ?? []);
  // The red warning names a cancelled house still on the Master Job as such, and a house it would take off can be left on (second review, Minors 2 and 4).
  const takenOff = [...asks.toTakeOff, ...asks.offSailing].filter((h) => ids.leaveMasterJobIds.includes(h.shipmentId)).map((h) => h.jobNumber);
  const notYoursLine = notYoursWords(notYours, { cancelled: weighed.departure?.cancelledOnMasterJob ?? departure?.cancelledOnMasterJob ?? [], takenOff });
  // While the ATD is to be written, the houses on no sailing are answered for first (Review R1-M2).
  const unanswered = asks.offSailing.length > 0 && !!departure?.masterJob && offSailingAnswer === null;
  // Set waits for what is read: the box's houses, and what the step would change (Review R1-m10).
  const reading = departureLoading || departureReading || weighed.isFetching;
  const needsReason = screeningHits > 0 && isManager && asked?.kind !== "back";
  // On a set-back: what still carries the sailing's departure date as its ATD.
  const toClear = sailing.departureDate ? [...(departure?.masterJob?.actualDeparture === sailing.departureDate ? [`Master Job ${departure.masterJob.mczNumber}`] : []), ...(departure?.recorded ?? []).filter((r) => r.actualDeparture === sailing.departureDate).map((r) => r.jobNumber)] : [];

  const confirm = async () => {
    if (!asked) return;
    if (needsReason && !reason.trim()) return setError("Say why it goes ahead with a screening match aboard.");
    try {
      if (asked.kind === "leave") {
        if (!day) return setError("Give the day the sailing left.");
        if (day > today) return setError("The day it left cannot be after today.");
        if (writeAtd && unanswered) return setError(`Say whether ${asks.offSailing.length === 1 ? "it" : "they"} sailed in this box.`);
        await send({
          stage: asked.stage,
          markLoaded: restLoaded,
          unmarked: context.unmarked,
          actualDeparture: day,
          writeAtd,
          replaceAtd: writeAtd && replace,
          ...ids,
          screeningReason: needsReason ? reason.trim() : undefined,
        });
      } else if (asked.kind === "back") {
        await send({ stage: asked.stage, clearAtd: clearAtd && toClear.length > 0 });
      } else {
        await send({ stage: asked.stage, screeningReason: reason.trim() });
      }
      setAsked(null);
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  };
  const counts = markCounts(rows);

  return (
    <>
      <Dropdown
        trigger={["click"]}
        placement="bottomRight"
        menu={{
          items: SAILING_STAGES.map((s) => {
            const denied = stagePick(sailing, s, context);
            return {
              key: s,
              disabled: s !== stage && denied.kind === "denied",
              icon: s === stage ? <CheckOutlined /> : <span className="inline-block w-[14px]" />,
              label: (
                <Tooltip title={s !== stage && denied.kind === "denied" ? denied.why : ""} placement="left">
                  <span>
                    {SAILING_STAGE_LABEL[s]} <span className="text-[12px] text-slate-500">· {HINTS[s]}</span>
                  </span>
                </Tooltip>
              ),
            };
          }),
          onClick: ({ key }) => void pick(key as SailingStage),
        }}
      >
        <button type="button" className={BTN} aria-label={`Stage: ${SAILING_STAGE_LABEL[stage]}. Change stage`} disabled={set.isPending}>
          <span className="text-slate-500">Stage</span>
          {pill}
          <DownOutlined className="text-[10px]" />
        </button>
      </Dropdown>

      <AppModal
        open={!!asked}
        onClose={set.isPending ? () => undefined : () => setAsked(null)}
        title={asked ? (asked.kind === "back" ? `Set the sailing back to ${SAILING_STAGE_LABEL[asked.stage]}?` : `Set the sailing to ${SAILING_STAGE_LABEL[asked.stage]}?`) : ""}
        subtitle={
          leaving
            ? context.unmarked > 0
              ? `${context.unmarked === 1 ? "1 shipment is" : `${context.unmarked} shipments are`} not marked Loaded or Short-shipped yet.`
              : "Every shipment is marked Loaded or Short-shipped."
            : asked?.kind === "back"
              ? "What customers were told rests on it having left: set it back only to put a mistake right."
              : "A party on this sailing matched in sanctions screening."
        }
        footer={
          <div className="flex justify-end gap-2">
            <Button onClick={() => setAsked(null)} disabled={set.isPending}>
              Not yet
            </Button>
            <Button type="primary" loading={set.isPending} disabled={leaving && writeAtd && (reading || unanswered)} onClick={confirm}>
              {leaving && context.unmarked > 0 ? (context.unmarked === 1 ? "It was loaded: set" : `All ${context.unmarked} were loaded: set`) : "Set"} {asked ? SAILING_STAGE_LABEL[asked.stage] : ""}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-2 text-[13px] text-slate-700">
          {leaving && (
            <>
              <p className="m-0">
                The customers of the shipments marked <b>Loaded</b> are the ones to tell that their cargo sailed. Was anything left behind? Then choose <b>Not yet</b>, mark it <b>Short-shipped</b> on Linked shipments - with it off the Master Job - and set the stage again.
              </p>
              <p className="m-0 text-slate-500">
                Now: {counts.loaded} loaded · {counts.short_shipped} short-shipped · {context.unmarked} not marked.
              </p>
              <div className="flex flex-col gap-1.5 border-t border-slate-100 pt-2">
                <label className="flex flex-wrap items-center gap-2">
                  <span>The day it left</span>
                  <Input type="date" aria-label="The day the sailing left (ATD)" className="!w-[170px]" max={today} value={day} onChange={(e) => setAtd(e.target.value)} />
                </label>
                <span className="text-[12px] text-slate-500">The sailing&apos;s departure date becomes this day: its box costs are valued at that day&apos;s rates, and its arrival is worked out from it.</span>
                <Checkbox checked={writeAtd} onChange={(e) => setWriteAtd(e.target.checked)}>
                  Write it as the actual departure (ATD) to the Master Job and the loaded shipments
                </Checkbox>
                {writeAtd && departure && (
                  <>
                    {(departure.masterJob?.actualDeparture || departure.recorded.length > 0) && (
                      <span className="text-[12px] text-slate-600">
                        Already recorded:{" "}
                        {[
                          ...(departure.masterJob?.actualDeparture ? [`Master Job ${departure.masterJob.mczNumber} ${formatDate(departure.masterJob.actualDeparture)}`] : []),
                          ...departure.recorded.map((r) => `${r.jobNumber} ${formatDate(r.actualDeparture)}`),
                        ].join(" · ")}
                      </span>
                    )}
                    {differing.length > 0 && (
                      <Checkbox checked={replace} onChange={(e) => setReplace(e.target.checked)}>
                        {replaceWords(differing, day, formatDate)}
                      </Checkbox>
                    )}
                    {asks.toTakeOff.length > 0 && departure.masterJob && (
                      <div className="flex flex-col gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-1.5" role="status">
                        <span className="text-[12px] text-amber-800">
                          On Master Job {departure.masterJob.mczNumber}, not sailing in this box: {asks.toTakeOff.map((h) => `${h.jobNumber} (${notSailedWords(h)})`).join(", ")}. Through the Master Job they would get its ATD.
                        </span>
                        <Checkbox checked={leaveMasterJob} onChange={(e) => setLeaveMasterJob(e.target.checked)}>
                          Take {asks.toTakeOff.length === 1 ? "it" : "them"} off the Master Job first - unticked, the Master Job&apos;s ATD is not written
                        </Checkbox>
                      </div>
                    )}
                    {asks.offSailing.length > 0 && departure.masterJob && (
                      <div className="flex flex-col gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-1.5">
                        <span className="text-[12px] font-medium text-amber-800">
                          On Master Job {departure.masterJob.mczNumber} but on no sailing: {asks.offSailing.map((h) => h.jobNumber).join(", ")}. Did {asks.offSailing.length === 1 ? "it" : "they"} sail in this box?
                        </span>
                        <Radio.Group value={offSailingAnswer} onChange={(e) => setAnswerGiven(offSailingGiven(e.target.value as OffSailingAnswer, asks.offSailing))} aria-label={`Did ${asks.offSailing.length === 1 ? "it" : "they"} sail in this box`}>
                          <Radio value="sailed">Yes, in this box</Radio>
                          <Radio value="take_off">No — take {asks.offSailing.length === 1 ? "it" : "them"} off the Master Job first</Radio>
                          <Radio value="leave_on">Leave {asks.offSailing.length === 1 ? "it" : "them"} on the Master Job</Radio>
                        </Radio.Group>
                        {offSailingAnswer === "leave_on" && (
                          <span className="text-[12px] text-amber-800">The Master Job&apos;s ATD is then not written: none of its houses gets it. The loaded shipments in no Master Job still do.</span>
                        )}
                        {asks.offSailing.length > 1 && <span className="text-[12px] text-amber-800">If only some did, choose Not yet and take the others off on the Master Job&apos;s page.</span>}
                      </div>
                    )}
                    {notYoursLine && (
                      <span className="text-[12px] text-red-600" role="alert">
                        {notYoursLine}
                      </span>
                    )}
                  </>
                )}
                {writeAtd && reading && <span className="text-[12px] text-slate-500">Reading what the Master Job and the shipments carry…</span>}
                <span className="text-[12px] text-slate-500">A shipment left behind gets none. The shipments&apos; statuses are not changed: set them on each shipment.</span>
              </div>
            </>
          )}
          {asked?.kind === "back" && (
            <div className="flex flex-col gap-1.5">
              {toClear.length > 0 ? (
                <Checkbox checked={clearAtd} onChange={(e) => setClearAtd(e.target.checked)}>
                  Clear the actual departure {formatDate(sailing.departureDate ?? "")} where it is still that day: {toClear.join(", ")}
                </Checkbox>
              ) : (
                !departureLoading && <span className="text-[12px] text-slate-500">No shipment carries the sailing&apos;s departure date as its actual departure.</span>
              )}
            </div>
          )}
          {needsReason && (
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-red-700">A party on this sailing matched in sanctions screening: say why it goes ahead. The sailing&apos;s history keeps it.</span>
              <Input.TextArea aria-label="Why the sailing goes ahead with a screening match aboard" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
          )}
          {error && (
            <p className="m-0 text-red-600" role="alert">
              {error}
            </p>
          )}
        </div>
      </AppModal>
    </>
  );
}
