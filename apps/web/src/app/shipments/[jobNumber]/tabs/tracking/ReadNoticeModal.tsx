"use client";

import { useState } from "react";
import { Alert, Button, Checkbox, Input } from "antd";
import { AppModal } from "@/components/AppModal";
import type { ShipmentItem } from "@/hooks/useShipments";
import { noticeAsNow, readTrackingNotice, useTrackingActions, type ReadNotice, type TrackingReadFact } from "@/hooks/useShipmentTracking";
import { AI_PICTURE_TOO_LARGE, tooLargeForAi } from "@/lib/aiPicture";
import { apiErrorMessage, ErrCode, isAPIError } from "@/lib/api";
import { formatDate } from "@/lib/date";
import { fileToBase64, formatFileSize } from "@/lib/files";
import { BTN_GHOST, BTN_SM, EMPTY_STATE, HINT, LABEL_TEXT, LINK } from "@/styles/ui";
import { readFactWords } from "./trackingText";
import { atdWarning } from "./milestoneFollowUp";

const MAX_TEXT = 6000;
/** The server reads no shorter message (extractText: MinLen<10>). */
const MIN_TEXT = 10;
const ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp";

const dayKey = (change: { day: string; replaces: string }) => `${change.day} ${change.replaces}`;

const canKeep = (fact: TrackingReadFact) => !fact.alreadyKept && !fact.refusal;

/**
 * A carrier's or terminal's notice, pasted or uploaded: read, then looked over, and only what a person
 * ticks is kept. ATA and ATD stay proposals until someone confirms them under Events.
 */
export function ReadNoticeModal({ shipment, onClose }: { shipment: ShipmentItem; onClose: () => void }) {
  const { keepReading } = useTrackingActions(shipment.id);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [reading, setReading] = useState(false);
  const [read, setRead] = useState<ReadNotice | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [keepVessel, setKeepVessel] = useState(false);
  const [keepLastFree, setKeepLastFree] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  // What is read next is changed: what was said about the one before no longer holds.
  const changeFile = (next: File | null) => {
    setFile(next);
    setError(null);
  };
  const changeText = (next: string) => {
    setText(next);
    setError(null);
  };

  const show = (preview: ReadNotice) => {
    setRead(preview);
    // The notice of another job is looked at first, not kept by a click.
    setTicked(preview.otherShipment ? new Set() : new Set(preview.facts.flatMap((f, i) => (canKeep(f) ? [i] : []))));
    setKeepVessel(!preview.otherShipment && !!preview.vesselChange);
    setKeepLastFree(new Set(preview.otherShipment ? [] : preview.lastFreeDayChanges.map(dayKey)));
  };

  const startReading = async () => {
    setError(null);
    setReading(true);
    try {
      const source = file ? { fileBase64: await fileToBase64(file), fileName: file.name } : { text: text.trim() };
      show(await readTrackingNotice(shipment.id, source));
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setReading(false);
    }
  };

  const keep = async () => {
    if (!read) return;
    setError(null);
    try {
      await keepReading.mutateAsync({
        facts: read.facts.filter((_, i) => ticked.has(i)),
        file: file ? { fileName: file.name, fileType: file.type, contentBase64: await fileToBase64(file) } : undefined,
        vesselChange: keepVessel && read.vesselChange ? read.vesselChange : undefined,
        lastFreeDays: read.lastFreeDayChanges.filter((c) => keepLastFree.has(dayKey(c))).map(({ day, containerIds, replaces }) => ({ day, containerIds, replaces })),
      });
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
      // A colleague changed the job meanwhile: what the notice would replace is shown as it is now.
      if (isAPIError(err) && err.code === ErrCode.Aborted) await noticeAsNow(shipment.id, read).then(show, () => {});
    }
  };

  const toggle = (i: number, on: boolean) =>
    setTicked((was) => {
      const next = new Set(was);
      if (on) next.add(i);
      else next.delete(i);
      return next;
    });

  const kept = ticked.size + (keepVessel ? 1 : 0) + keepLastFree.size;
  const footer = read ? (
    <div className="flex justify-between gap-2">
      <Button onClick={() => setRead(null)}>Read another</Button>
      <div className="flex gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="primary" loading={keepReading.isPending} disabled={kept === 0} onClick={keep}>
          Keep {kept === 1 ? "1 fact" : `${kept} facts`}
        </Button>
      </div>
    </div>
  ) : (
    <div className="flex justify-end gap-2">
      <Button onClick={onClose}>Cancel</Button>
      <Button type="primary" loading={reading} disabled={!file && text.trim().length < MIN_TEXT} onClick={startReading}>
        Read
      </Button>
    </div>
  );

  return (
    <AppModal open onClose={onClose} title="Read a notice" subtitle={shipment.jobNumber ?? undefined} footer={footer}>
      <div className="space-y-3">
        {error && <Alert type="error" showIcon message={error} />}
        {read?.warnings.map((text) => <Alert key={text} type="warning" showIcon message={text} />)}
        {!read ? (
          <>
            <p className={`${HINT} m-0`}>An arrival notice, a delay or schedule change, a terminal&apos;s or airline&apos;s message. Nothing is kept until you have looked it over.</p>
            <div>
              <label htmlFor="notice-text" className={LABEL_TEXT}>Paste the message</label>
              <Input.TextArea id="notice-text" className="mt-1" rows={7} maxLength={MAX_TEXT} disabled={!!file} value={text} onChange={(e) => changeText(e.target.value)} />
              {!file && text.trim() && text.trim().length < MIN_TEXT && <p className={`${HINT} m-0 mt-1`}>Paste the whole message: at least {MIN_TEXT} characters.</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className={`${BTN_GHOST} ${BTN_SM} cursor-pointer focus-within:ring-2 focus-within:ring-indigo-500 focus-within:ring-offset-1`}>
                {file ? "Choose another file" : "Or upload a file"}
                <input
                  type="file"
                  accept={ACCEPT}
                  className="sr-only"
                  onChange={(e) => {
                    const chosen = e.target.files?.[0] ?? null;
                    // A picture larger than the AI reads is said here, not uploaded and read for nothing.
                    if (chosen && tooLargeForAi(chosen)) setError(AI_PICTURE_TOO_LARGE);
                    else changeFile(chosen);
                    e.target.value = "";
                  }}
                />
              </label>
              {file && (
                <span className={HINT}>
                  {file.name} · {formatFileSize(file.size)} ·{" "}
                  <button type="button" onClick={() => changeFile(null)} className={`${LINK} cursor-pointer bg-transparent border-none p-0 text-[12px]`}>
                    Remove
                  </button>
                </span>
              )}
            </div>
          </>
        ) : read.facts.length === 0 && !read.vesselChange && read.lastFreeDayChanges.length === 0 ? (
          <p className={EMPTY_STATE}>No dated facts found in this notice.</p>
        ) : (
          <>
            {read.otherShipment && (
              <Alert
                type="warning"
                showIcon
                message={`This notice names ${read.containersFound.join(", ")}, and none of these is on ${shipment.jobNumber}. Is it the right job? Nothing is ticked.`}
              />
            )}
            <ul className="m-0 p-0 list-none divide-y divide-slate-100">
              {read.vesselChange && (
                <li className="py-2">
                  <Checkbox checked={keepVessel} onChange={(e) => setKeepVessel(e.target.checked)}>
                    <span className="font-medium text-slate-900">{[read.vesselChange.vessel, read.vesselChange.voyage].filter(Boolean).join(" ")}</span>
                  </Checkbox>
                  <div className={`${HINT} ml-6`}>
                    {read.vesselChange.replaces?.vessel ? `Replaces ${[read.vesselChange.replaces.vessel, read.vesselChange.replaces.voyage].filter(Boolean).join(" ")}` : "Sets the vessel and voyage"}
                  </div>
                </li>
              )}
              {read.lastFreeDayChanges.map((change) => (
                <li key={dayKey(change)} className="py-2">
                  <Checkbox checked={keepLastFree.has(dayKey(change))} onChange={(e) => setKeepLastFree((was) => new Set(e.target.checked ? [...was, dayKey(change)] : [...was].filter((d) => d !== dayKey(change))))}>
                    <span className="font-medium text-slate-900">Last free day</span>
                    <span className="ml-2 tabular-nums text-slate-700">{formatDate(change.day)}</span>
                  </Checkbox>
                  <div className={`${HINT} ml-6`}>{change.containerNumbers.join(", ")}</div>
                  <div className={`${HINT} ml-6`}>Sets the free time clock{change.replaces && `, replacing ${formatDate(change.replaces)}`}</div>
                </li>
              ))}
              {read.facts.map((fact, i) => (
                // The facts are the server's list as read, in order: two of them may say the same.
                <li key={i} className="py-2">
                  <Checkbox checked={ticked.has(i)} disabled={!canKeep(fact)} onChange={(e) => toggle(i, e.target.checked)}>
                    <span className="font-medium text-slate-900">{fact.label}</span>
                    <span className="ml-2 tabular-nums text-slate-700">{formatDate(fact.occurredOn)}</span>
                  </Checkbox>
                  <div className={`${HINT} ml-6`}>{[fact.containerNumber, fact.place, fact.vessel, fact.note].filter(Boolean).join(" · ")}</div>
                  <div className={`${HINT} ml-6 ${fact.refusal ? "!text-amber-700" : ""}`}>{readFactWords(fact)}</div>
                  {/* A read ATD is checked as one recorded by hand (mock council S7-4). */}
                  {fact.kind === "departed" && atdWarning(fact.occurredOn.slice(0, 10), shipment) && (
                    <div className={`${HINT} ml-6 !text-amber-700`}>{atdWarning(fact.occurredOn.slice(0, 10), shipment)}</div>
                  )}
                </li>
              ))}
            </ul>
            {file && <p className={`${HINT} m-0`}>{file.name} goes into Documents as a Carrier notice.</p>}
          </>
        )}
      </div>
    </AppModal>
  );
}
