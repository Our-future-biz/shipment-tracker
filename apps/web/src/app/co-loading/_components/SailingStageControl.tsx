"use client";

import { useState } from "react";
import { Button, Checkbox, Dropdown, Input, Radio, Select, Tooltip } from "antd";
import { CheckOutlined, DownOutlined } from "@ant-design/icons";
import { AppModal } from "@/components/AppModal";
import { Pill } from "@/components/Pill";
import { useAgentBookingsToDecide, useSailingDeparture, useSailingScreening, useSailingStage, useSailingUtilization, type SailingStageInput } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessToday, formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { BTN } from "@/styles/ui";
import {
  departureChecks,
  departureMarksWords,
  departurePlan,
  isLeaving,
  isSetBack,
  knownScreeningHits,
  takeOffWords,
  offSailingGiven,
  offSailingWords,
  goAheadHolds,
  replaceWords,
  setBackAtd,
  stagePick,
  unmarkedCount,
  type OffSailingAnswer,
  type OffSailingGiven,
} from "../_lib/loadState";
import { waitingBookingsWords } from "../_lib/attention";
import { isAboard } from "../_lib/boxUtilization";
import { NO_MRN_REASON_MAX, noMrnWords, restWithoutMrn } from "../_lib/customs";
import { statusWords } from "../_lib/shipmentFacts";
import { boxStatusOptions } from "../_lib/statuses";
import { atdDoneWords, closedByCutoff, datesBackWords, SAILING_STAGE_LABEL, SAILING_STAGE_TONE, SAILING_STAGES, stageOf, type SailingStage } from "../_lib/sailings";

const HINTS: Record<SailingStage, string> = {
  open: "Cargo is still taken",
  closed: "Linking or removing a shipment asks for a reason",
  departed: "The sailing has left",
  arrived: "At the port of discharge",
  devanned: "The box is unpacked",
};

/** "Closed by cut-off" (Council Outlay 19, K12): still Open, past its cut-off; a late link asks why. Nothing otherwise - its stage stays a person's to set. */
const CutoffPill = ({ sailing }: { sailing: { stage?: string | null; cutoffDate?: string | null; cutoffTime?: string } }) => (closedByCutoff(sailing) ? <Pill tone="amber">Closed by cut-off</Pill> : null);

/** A sailing's stage as a pill, for lists: nothing for an open one still taking cargo, which is the usual. */
export function SailingStagePill({ sailing }: { sailing: { stage?: string | null; cutoffDate?: string | null; cutoffTime?: string } }) {
  const stage = stageOf(sailing);
  return stage === "open" ? <CutoffPill sailing={sailing} /> : <Pill tone={SAILING_STAGE_TONE[stage]}>{SAILING_STAGE_LABEL[stage]}</Pill>;
}

/** What the open dialog is for: the sailing leaves, a manager sets one that left back, or a manager closes it past what holds it (a screening match, parties nobody screened). */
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
//   house on it but on no sailing sailed in this box is asked (Review R1-M2). The loaded shipments'
//   status is set with it only when the person picks one (Council Outlay 19, K2, D3).
// - It does not leave while bookings of its handling agent wait: nobody could accept them any more.
// - With a screening match aboard, closing for cargo and leaving are a manager's, with the reason (S2-Q2).
export function SailingStageControl({ sailing, readOnly, isManager, direction }: { sailing: { id: string; stage?: string | null; departureDate?: string | null; cutoffDate?: string | null; cutoffTime?: string }; readOnly: boolean; isManager: boolean; /** Its service's, import | export: which statuses fit. */ direction: string }) {
  const stage = stageOf(sailing);
  const set = useSailingStage(sailing.id);
  const message = useMessages();
  // The box's rows carry each shipment's mark; while they are not read, the server still judges.
  const { box, isLoading: boxLoading, isError: boxFailed } = useSailingUtilization(sailing.id);
  const rows = box?.rows ?? [];
  // The screening marks as the sailing's card reads them: a match known counts whatever `read` says (Review R1-m4). The server judges again.
  const { screening } = useSailingScreening(sailing.id);
  const screeningHits = knownScreeningHits(screening);
  // Parties nobody screened hold it too (Council Outlay 19, C1): counted only where the screening was read.
  const unscreened = screening?.read ? screening.unscreened : 0;
  // So do dangerous goods with no UN number and class (C4).
  const dangerousUnnamed = rows.filter((r) => isAboard(r) && r.dangerousUnnamed).length;
  const context = { unmarked: unmarkedCount(rows), isManager, screeningHits, unscreened, dangerousUnnamed };
  const { bookings: waiting } = useAgentBookingsToDecide(sailing.id);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [error, setError] = useState<string | null>(null);
  // On leaving: the day it left, and what goes with it.
  // Null until the day is typed, and the dialog offers one; "" once the field is emptied, and none is put back.
  const [atd, setAtd] = useState<string | null>(null);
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
  // Why those "the rest was loaded" marks with no export MRN are loaded all the same (C5).
  const [noMrnReason, setNoMrnReason] = useState("");
  // The status the loaded shipments get as it leaves; none unless picked.
  const [shipmentStatus, setShipmentStatus] = useState<string | undefined>(undefined);
  // What the dialog shows: the Master Job's ATD, its houses that did not sail, the ATDs recorded.
  const { departure, isFetching: departureReading, failed: departureFailed, refetch: readDeparture } = useSailingDeparture(sailing.id, !!asked && asked.kind !== "reason");
  const leaving = asked?.kind === "leave";
  const today = businessToday();
  // The day it left (what is recorded already, else the planned day, else today - or what the person typed), the houses
  // asked about and the answer that still holds for them, and what Set sends: exactly the houses the dialog shows.
  const plan = departurePlan({ sailing, rows, departure, today }, { atd, writeAtd, replace, takeOff: leaveMasterJob, answerGiven });
  const { day, asks, offSailing: offSailingAnswer, unanswered } = plan;
  // What the step would really change for this day and these ticks and answers, as the server weighs it (Review R1-m10).
  const weighed = useSailingDeparture(sailing.id, leaving && !!departure && plan.preview !== null, plan.preview ?? {});
  const pill = (
    <>
      <Pill tone={SAILING_STAGE_TONE[stage]}>{SAILING_STAGE_LABEL[stage]}</Pill>
      <CutoffPill sailing={sailing} />
    </>
  );
  if (readOnly) return pill;

  const send = async (input: SailingStageInput) => {
    const answer = await set.mutateAsync(input);
    const next = stageOf({ stage: input.stage });
    const statuses = answer.statuses && input.shipmentStatus ? statusWords(answer.statuses, boxStatusOptions(direction).find((o) => o.value === input.shipmentStatus)?.label ?? input.shipmentStatus) : null;
    message.success(`Stage set to ${SAILING_STAGE_LABEL[next]}${isSetBack(sailing, next) ? datesBackWords(sailing, answer, formatDate) : ""}${atdDoneWords(answer.atd)}${statuses ? ` · ${statuses.done}` : ""}`);
    // What was not written stays to be read, and on the sailing under "To put right by hand".
    for (const note of [...(answer.atd?.notes ?? []), ...(statuses?.refused ?? [])]) message.warning(note);
  };
  const open = (next: SailingStage, kind: Asked["kind"]) => {
    setError(null);
    setAtd(null);
    setWriteAtd(true);
    setReplace(false);
    setLeaveMasterJob(true);
    setAnswerGiven(null);
    setClearAtd(true);
    setReason("");
    setNoMrnReason("");
    setShipmentStatus(undefined);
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
      // Refused in the server's words - e.g. a colleague set the sailing to Departed meanwhile, and setting it back
      // asks about its ATD (stale-set-back). useSailingStage reads the sailing again on a refusal, so the next pick is
      // judged on its stage as it is now and a manager's set-back opens its question.
      message.error(apiErrorMessage(err));
    }
  };

  // Set waits for what is read: the box's marks and houses, and what the step would change (Review R1-m10).
  const reading = departureReading || weighed.isFetching;
  // The ATDs that differ, and the red warning of the houses the person may not change, as the server weighs the day and choices.
  const { differing, notYoursLine, setWaits } = departureChecks(plan, { departure, weighed: weighed.departure, isManager, marksReading: !box && boxLoading, reading });
  // What the box's marks are, said only once they are read.
  const marks = departureMarksWords(box ? rows : null, boxFailed);
  const offSailingAsk = departure?.masterJob ? offSailingWords(asks.offSailing, departure.masterJob.mczNumber) : null;
  // What holds it until a manager says why: a match, parties nobody screened, and - as it leaves - what the box has no record of (Council Outlay 19, C1, C3).
  const holds = asked && asked.kind !== "back" ? goAheadHolds(sailing, asked.stage, { screeningHits, unscreened, dangerousUnnamed, boxLacking: leaving ? (departure?.boxLacking ?? "") : "" }) : [];
  const needsReason = holds.length > 0 && isManager;
  const noMrn = leaving && plan.restLoaded ? restWithoutMrn(rows) : [];
  // On a set-back: what still carries the sailing's departure date as its ATD. Set waits until that is read.
  const back = setBackAtd({ departureDate: sailing.departureDate, departure, reading: departureReading, failed: departureFailed });
  const unreadLine = (
    <span className="flex flex-wrap items-center gap-2 text-[12px] text-red-600" role="alert">
      What the Master Job and the shipments carry could not be read.
      <Button size="small" onClick={() => void readDeparture()}>
        Try again
      </Button>
    </span>
  );

  const confirm = async () => {
    if (!asked) return;
    if (needsReason && !reason.trim()) return setError("Say why it goes ahead all the same.");
    try {
      if (asked.kind === "leave") {
        if (!day) return setError("Give the day the sailing left.");
        if (day > today) return setError("The day it left cannot be after today.");
        if (unanswered) return setError(`Say whether ${asks.offSailing.length === 1 ? "it" : "they"} sailed in this box.`);
        if (noMrn.length > 0 && !noMrnReason.trim()) return setError(`${noMrnWords(noMrn)} Say why ${noMrn.length === 1 ? "it is" : "they are"} loaded all the same.`);
        await send({ stage: asked.stage, ...plan.send, screeningReason: needsReason ? reason.trim() : undefined, noMrnReason: noMrn.length > 0 ? noMrnReason.trim() : undefined, shipmentStatus });
      } else if (asked.kind === "back") {
        // Always true or false from a page that knows the sailing has left: the server refuses a set-back that does not say (stale-set-back).
        await send({ stage: asked.stage, clearAtd: clearAtd && back.toClear.length > 0 });
      } else {
        await send({ stage: asked.stage, screeningReason: reason.trim() });
      }
      setAsked(null);
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  };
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
            ? marks.subtitle
            : asked?.kind === "back"
              ? "What customers were told rests on it having left: set it back only to put a mistake right."
              : `${holds.join("; ")}.`
        }
        footer={
          <div className="flex justify-end gap-2">
            <Button onClick={() => setAsked(null)} disabled={set.isPending}>
              Not yet
            </Button>
            <Button type="primary" loading={set.isPending} disabled={leaving ? setWaits : asked?.kind === "back" && back.setWaits} onClick={confirm}>
              {leaving && plan.unmarked > 0 ? (plan.unmarked === 1 ? "It was loaded: set" : `All ${plan.unmarked} were loaded: set`) : "Set"} {asked ? SAILING_STAGE_LABEL[asked.stage] : ""}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-2 text-[13px] text-slate-700">
          {leaving && (
            <>
              <p className="m-0">
                The customers of the shipments marked <b>Loaded</b> are the ones to tell that their cargo sailed. Was anything left behind? Then choose <b>Not yet</b>, mark it <b>Short-shipped</b> on Linked shipments and set the stage again.
              </p>
              {marks.now && <p className="m-0 text-slate-500">{marks.now}</p>}
              {waiting.length > 0 && (
                <p className="m-0 text-red-600" role="alert">
                  {waitingBookingsWords(waiting.length)} on Box utilization before the sailing leaves.
                </p>
              )}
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
                          {takeOffWords(asks.toTakeOff, departure.masterJob.mczNumber).line}
                        </span>
                        <Checkbox checked={leaveMasterJob} onChange={(e) => setLeaveMasterJob(e.target.checked)}>
                          {takeOffWords(asks.toTakeOff, departure.masterJob.mczNumber).tick}
                        </Checkbox>
                      </div>
                    )}
                    {asks.offSailing.length > 0 && offSailingAsk && (
                      <div className="flex flex-col gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-1.5">
                        <span className="text-[12px] font-medium text-amber-800">{offSailingAsk.question}</span>
                        <Radio.Group value={offSailingAnswer} onChange={(e) => setAnswerGiven(offSailingGiven(e.target.value as OffSailingAnswer, asks.offSailing))} aria-label={`Did ${asks.offSailing.length === 1 ? "it" : "they"} sail in this box`}>
                          {offSailingAsk.choices.map((c) => (
                            <Radio key={c.value} value={c.value}>
                              {c.label}
                            </Radio>
                          ))}
                        </Radio.Group>
                        {offSailingAnswer === "leave_on" && <span className="text-[12px] text-amber-800">{offSailingAsk.leaveOnNote}</span>}
                        {offSailingAsk.someOnly && <span className="text-[12px] text-amber-800">{offSailingAsk.someOnly}</span>}
                      </div>
                    )}
                    {notYoursLine && (
                      <span className="text-[12px] text-red-600" role="alert">
                        {notYoursLine}
                      </span>
                    )}
                  </>
                )}
                {departureFailed && unreadLine}
                {reading && (writeAtd || !departure) && <span className="text-[12px] text-slate-500">Reading what the Master Job and the shipments carry…</span>}
                <span className="text-[12px] text-slate-500">A shipment left behind gets none.</span>
                <label className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
                  <span>Set the status of the loaded shipments to</span>
                  <Select aria-label="Set the status of the loaded shipments to" className="w-[320px] max-w-full" allowClear placeholder="Leave as it is" value={shipmentStatus} onChange={setShipmentStatus} options={boxStatusOptions(direction)} />
                </label>
              </div>
            </>
          )}
          {asked?.kind === "back" && (
            <div className="flex flex-col gap-1.5">
              {back.toClear.length > 0 && (
                <Checkbox checked={clearAtd} onChange={(e) => setClearAtd(e.target.checked)}>
                  Clear the actual departure {formatDate(sailing.departureDate ?? "")} where it is still that day: {back.toClear.join(", ")}
                </Checkbox>
              )}
              <span className="text-[12px] text-slate-500">The planned departure date and cut-off that leaving wrote over come back, unless they were changed since. The shipments&apos; own Status stays as it is: change it on them where it no longer fits.</span>
              {back.kept && <span className="text-[12px] text-amber-800">{back.kept}</span>}
              {back.line && <span className="text-[12px] text-slate-500">{back.line}</span>}
              {back.failed && unreadLine}
            </div>
          )}
          {holds.length > 0 && !isManager && (
            <p className="m-0 text-red-600" role="alert">
              {holds.join("; ")}: only a manager sets it to {asked ? SAILING_STAGE_LABEL[asked.stage] : ""}, with the reason.
            </p>
          )}
          {needsReason && (
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-red-700">{holds.join("; ")}: say why it goes ahead. The sailing&apos;s history keeps it.</span>
              <Input.TextArea aria-label="Why the sailing goes ahead all the same" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
          )}
          {noMrn.length > 0 && (
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-amber-800">{noMrnWords(noMrn)} Say why {noMrn.length === 1 ? "it is" : "they are"} loaded all the same. The sailing&apos;s history keeps it.</span>
              <Input.TextArea aria-label="Why they are loaded without an export MRN" rows={2} maxLength={NO_MRN_REASON_MAX} value={noMrnReason} onChange={(e) => setNoMrnReason(e.target.value)} />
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
