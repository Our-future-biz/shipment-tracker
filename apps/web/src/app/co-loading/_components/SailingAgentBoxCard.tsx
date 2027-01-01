"use client";

import { useEffect, useState } from "react";
import { Button, Input } from "antd";
import { AppModal } from "@/components/AppModal";
import { SectionCard } from "@/components/SectionCard";
import { useSailingAgentBox, type AgentBoxCorrection } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessDayOf, businessTime, formatDate } from "@/lib/date";
import { duplicateMasterBol } from "@/lib/duplicateMasterBol";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT, REF, TD, TH } from "@/styles/ui";
import { containerLine, CORRECTION_KINDS, CORRECTION_MAX } from "../_lib/agentBoxDetails";
import { BoxCorrections } from "./BoxCorrections";
import { RefreshFailed } from "./ReadFailed";

type AgentBoxOf = ReturnType<typeof useSailingAgentBox>;
const time = (iso: string) => `${formatDate(businessDayOf(iso))} ${businessTime(iso)}`;

// The handling agent's word on an import box (Council Outlay 18, B1, B8) on our own sailing page: what it gave, what the box
// still needs to depart, the copy to the Master Job - always by a person who saw what changes - and its corrections to answer.
export function SailingAgentBoxCard({ sailingId, closed }: { sailingId: string; closed: boolean }) {
  const agentBox = useSailingAgentBox(sailingId);
  const { data, isError, refetch } = agentBox;
  const [copying, setCopying] = useState(false);
  const [answering, setAnswering] = useState<AgentBoxCorrection | null>(null);
  if (!data) return isError ? <RefreshFailed boxed what="agent's box details" onRetry={refetch} /> : null;
  if (!data.shown) return null;
  const { details, lacking, mczNumber, changes, corrections } = data;
  return (
    <SectionCard
      title="From the handling agent"
      bodyClassName="p-0"
      extra={
        details &&
        mczNumber &&
        changes.length > 0 &&
        !closed && (
          <Button size="small" type="primary" onClick={() => setCopying(true)}>
            Copy to {mczNumber}
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-2 px-4 py-3 text-[13px] text-slate-800">
        {isError && <RefreshFailed boxed what="agent's box details" onRetry={refetch} />}
        {lacking && (
          <p className="m-0 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800" role="status">
            Needed before Departed: {lacking}. From the agent, or on the Master Job.
          </p>
        )}
        {details ? (
          <>
            {details.containers.map((c, i) => (
              <span key={i} className={`${REF} font-medium [overflow-wrap:anywhere]`}>
                {containerLine(c)}
              </span>
            ))}
            {(details.stuffingDate || details.masterBolNumber || details.bookingNumber) && (
              <span className="[overflow-wrap:anywhere]">
                {[details.stuffingDate && `Stuffed ${formatDate(details.stuffingDate)}`, details.masterBolNumber && `Master B/L ${details.masterBolNumber}`, details.bookingNumber && `Booking ${details.bookingNumber}`].filter(Boolean).join(" · ")}
              </span>
            )}
            <span className={HINT}>
              Given{data.byName && ` by ${data.byName}`}
              {data.at && `, ${time(data.at)}`}. {!mczNumber ? "Make or link a Master Job to copy them to it." : corrections.length > 0 ? `The agent corrected this box since: a copy only fills what ${mczNumber} has empty.` : changes.length === 0 ? `${mczNumber} has all of it.` : `${mczNumber} differs: nothing changes there until you copy it.`}
            </span>
          </>
        ) : (
          <span className={HINT}>The agent gave no box details yet. It is asked for them when it closes the box.</span>
        )}
      </div>
      {corrections.length > 0 && (
        <BoxCorrections
          corrections={corrections}
          time={time}
          action={(c) => (
            <Button size="small" onClick={() => setAnswering(c)}>
              Mark done
            </Button>
          )}
        />
      )}
      <CopyModal open={copying} onClose={() => setCopying(false)} agentBox={agentBox} />
      <AnswerModal correction={answering} onClose={() => setAnswering(null)} answer={agentBox.answer} />
    </SectionCard>
  );
}

/** What the Master Job holds beside what the agent gave: nothing is written until it is confirmed. */
function CopyModal({ open, onClose, agentBox }: { open: boolean; onClose: () => void; agentBox: AgentBoxOf }) {
  const { data, copy } = agentBox;
  const message = useMessages();
  const [error, setError] = useState<string | null>(null);
  // Another Master Job has the agent's Master B/L: the copy goes on once the person says so.
  const [onBoth, setOnBoth] = useState(false);
  useEffect(() => {
    setError(null);
    setOnBoth(false);
  }, [open]);
  const changes = data?.changes ?? [];
  const handleCopy = async () => {
    try {
      await copy.mutateAsync({ changes, confirmDuplicateMasterBol: onBoth });
      message.success(`Copied to ${data?.mczNumber}`);
      onClose();
    } catch (err) {
      // In the server's words; the hook reads the differences again.
      setError(apiErrorMessage(err));
      setOnBoth(duplicateMasterBol(err) !== null);
    }
  };
  return (
    <AppModal
      open={open}
      onClose={onClose}
      closable={!copy.isPending}
      title={`Copy the agent's details to ${data?.mczNumber ?? "the Master Job"}?`}
      subtitle="Check them first: the Master Job writes them onto its shipments."
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={copy.isPending}>
            Cancel
          </Button>
          <Button type="primary" loading={copy.isPending} disabled={changes.length === 0} onClick={() => void handleCopy()}>
            {onBoth ? "Copy anyway" : "Copy"}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {changes.length === 0 ? (
          <p className="m-0 text-[13px] text-slate-700" role="status">
            The Master Job has what the agent gave.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={TH}>Field</th>
                  <th className={TH}>Now on the Master Job</th>
                  <th className={TH}>From the agent</th>
                </tr>
              </thead>
              <tbody>
                {changes.map((c) => (
                  <tr key={c.field}>
                    <td className={TD}>{c.label}</td>
                    <td className={`${TD} ${c.old ? "font-medium !text-amber-700" : "!text-slate-400"}`}>{c.old || "empty"}</td>
                    <td className={`${TD} font-medium`}>{c.next}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className={`${HINT} m-0`}>What the agent left empty changes nothing.</p>
        {!!data?.corrections.length && (
          <p className="m-0 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
            The agent corrected this box after it left: compare these with its corrections.
          </p>
        )}
        {error && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}

function AnswerModal({ correction, onClose, answer }: { correction: AgentBoxCorrection | null; onClose: () => void; answer: AgentBoxOf["answer"] }) {
  const message = useMessages();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!correction) return;
    setText("");
    setError(null);
  }, [correction]);
  const save = async () => {
    try {
      await answer.mutateAsync({ correctionId: correction!.id, answer: text.trim() });
      message.success("Correction marked done");
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  };
  return (
    <AppModal
      open={correction !== null}
      onClose={onClose}
      closable={!answer.isPending}
      title="Mark this correction done"
      subtitle={correction ? CORRECTION_KINDS[correction.kind] : ""}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={answer.isPending}>
            Cancel
          </Button>
          <Button type="primary" loading={answer.isPending} disabled={!text.trim()} onClick={() => void save()}>
            Mark done
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="m-0 whitespace-pre-line text-[13px] text-slate-800 [overflow-wrap:anywhere]">{correction?.text}</p>
        <div className="flex flex-col gap-1">
          <label htmlFor="correction-answer" className={LABEL_TEXT}>
            Our answer
          </label>
          <Input.TextArea
            id="correction-answer"
            rows={3}
            maxLength={CORRECTION_MAX}
            placeholder="e.g. Changed on the Master Job and told the carrier"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
          />
          <span className={HINT}>The agent reads it. Nothing is changed by itself: make the change on the Master Job or the shipment first.</span>
        </div>
        {error && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}
