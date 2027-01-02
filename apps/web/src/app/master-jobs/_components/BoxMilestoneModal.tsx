"use client";

import { useState } from "react";
import { Alert, Button, Checkbox, DatePicker, Input } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { AppModal } from "@/components/AppModal";
import { useMasterJobBoxActions, type MasterJobTrackedBox } from "@/hooks/useMasterJobBoxes";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { ErrCode, apiErrorMessage, isAPIError } from "@/lib/api";
import { addDays, businessToday, formatDate } from "@/lib/date";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { BOX_GONE, beforeVoyage, differsWords, recordable, replacedDays } from "../_lib/trackedBox";

interface BoxMilestoneModalProps {
  masterJob: MasterJobItem;
  containerNumber: string;
  kind: string;
  boxes: readonly MasterJobTrackedBox[];
  onClose: () => void;
}

/** The day something happened to a container, recorded once for every shipment in it; also corrected or taken back here. */
export function BoxMilestoneModal({ masterJob, containerNumber, kind, boxes, onClose }: BoxMilestoneModalProps) {
  const { setMilestone } = useMasterJobBoxActions(masterJob.id);
  // The containers as they were when the window opened; once a save is refused as changed meanwhile, as they are now.
  const [opened] = useState(boxes);
  const [refused, setRefused] = useState(false);
  const seen = recordable(refused ? boxes : opened);
  const box = seen.find((b) => b.containerNumber === containerNumber);
  const milestone = box?.milestones.find((m) => m.kind === kind);
  const name = opened.find((b) => b.containerNumber === containerNumber)?.milestones.find((m) => m.kind === kind)?.label;
  const [typed, setTyped] = useState<Dayjs | null | undefined>(undefined);
  const day = typed !== undefined ? (typed?.format("YYYY-MM-DD") ?? "") : (milestone?.day ?? "");
  const [all, setAll] = useState(false);
  const [takingBack, setTakingBack] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const chosen = all && !takingBack ? seen : box ? [box] : [];
  const replaced = takingBack ? [] : replacedDays(chosen, kind, day);
  // Only a day that is not recorded as it is already.
  const odd = takingBack || day === milestone?.day ? "" : beforeVoyage(day, masterJob);
  const save = () => {
    setError(null);
    setMilestone.mutate(
      {
        kind,
        day: takingBack ? "" : day,
        ...(takingBack ? { reason: reason.trim() } : {}),
        boxes: chosen.map((b) => ({ containerNumber: b.containerNumber, seen: b.milestones.find((m) => m.kind === kind)?.day ?? "" })),
      },
      {
        onSuccess: onClose,
        onError: (err) => {
          setError(apiErrorMessage(err));
          if (isAPIError(err) && err.code === ErrCode.Aborted) setRefused(true);
        },
      },
    );
  };

  return (
    <AppModal
      open
      onClose={onClose}
      closable={!setMilestone.isPending}
      title={name ?? "Milestone"}
      subtitle={containerNumber}
      footer={
        <div className="flex items-center gap-2">
          {milestone?.day && !takingBack && (
            <Button danger disabled={setMilestone.isPending} onClick={() => setTakingBack(true)}>
              Take back
            </Button>
          )}
          <span className="ml-auto flex gap-2">
            <Button disabled={setMilestone.isPending} onClick={takingBack ? () => setTakingBack(false) : onClose}>{takingBack ? "Back" : "Cancel"}</Button>
            <Button type="primary" danger={takingBack} loading={setMilestone.isPending} disabled={chosen.length === 0 || (takingBack ? !reason.trim() : !day)} onClick={save}>
              {takingBack ? "Take back" : odd ? "Save anyway" : "Save"}
            </Button>
          </span>
        </div>
      }
    >
      <div className="space-y-3">
        {error && <Alert type="error" showIcon message={error} />}
        {refused && !milestone && <Alert type="warning" showIcon message="The container is no longer here" description={BOX_GONE} />}
        {refused && milestone && replaced.length === 0 && <Alert type="warning" showIcon message={`Now: ${milestone.day ? formatDate(milestone.day) : "not recorded"}`} description="Saving puts the value below in its place." />}
        {takingBack ? (
          <div>
            <label htmlFor="milestone-reason" className={LABEL_TEXT}>Why is it taken back</label>
            <Input.TextArea id="milestone-reason" className="mt-1" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
            <p className={`${HINT} m-0 mt-1`}>It goes off every shipment in the container. The reason is kept in their history.</p>
          </div>
        ) : (
          <>
            <div>
              <label htmlFor="milestone-day" className={LABEL_TEXT}>Date</label>
              <DatePicker
                id="milestone-day"
                className="w-full mt-1"
                format="DD.MM.YYYY"
                value={day ? dayjs(day) : null}
                onChange={(v) => setTyped(v)}
                disabledDate={(d) => d.format("YYYY-MM-DD") > addDays(businessToday(), 1)}
              />
            </div>
            {odd && <Alert type="warning" showIcon message="Is this right?" description={`${odd}.`} />}
            {replaced.length > 0 && <Alert type="warning" showIcon message="Saving replaces the day there is now" description={replaced.map((r) => <div key={r}>{r}</div>)} />}
            {box && (
              <p className={`${HINT} m-0`}>
                Written on {box.shipments.map((s) => s.jobNumber).join(", ")}.
                {milestone && milestone.differs.length > 0 && replaced.length === 0 ? ` Other days now: ${differsWords(milestone)}.` : ""}
              </p>
            )}
            {seen.length > 1 && (
              <Checkbox checked={all} onChange={(e) => setAll(e.target.checked)}>
                The same for all {seen.length} containers
              </Checkbox>
            )}
          </>
        )}
      </div>
    </AppModal>
  );
}
