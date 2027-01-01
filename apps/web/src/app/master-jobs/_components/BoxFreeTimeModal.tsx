"use client";

import { useState } from "react";
import { Alert, Button, Checkbox, DatePicker, InputNumber, Select } from "antd";
import { moneyInputParser } from "@/lib/money";
import dayjs, { type Dayjs } from "dayjs";
import { AppModal } from "@/components/AppModal";
import { useMasterJobBoxActions, type MasterJobTrackedBox } from "@/hooks/useMasterJobBoxes";
import { ErrCode, apiErrorMessage, isAPIError } from "@/lib/api";
import { FREE_TIME_FROM_OPTIONS, freeTimeNow } from "@/lib/freeTime";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { BOX_GONE, recordable, replacedFreeTimes } from "../_lib/trackedBox";

interface BoxFreeTimeModalProps {
  masterJobId: string;
  containerNumber: string;
  boxes: readonly MasterJobTrackedBox[];
  onClose: () => void;
}

/** A container's free time at the carrier, one for all the shipments in it. */
export function BoxFreeTimeModal({ masterJobId, containerNumber, boxes, onClose }: BoxFreeTimeModalProps) {
  const { setFreeTime } = useMasterJobBoxActions(masterJobId);
  // As in BoxMilestoneModal: what was shown when it opened, and after a refusal what there is now.
  const [opened] = useState(boxes);
  const [refused, setRefused] = useState(false);
  const seen = recordable(refused ? boxes : opened);
  const box = seen.find((b) => b.containerNumber === containerNumber);
  const now = box?.freeTime;
  const [typed, setTyped] = useState<{ days?: number | null; from?: string; stated?: Dayjs | null }>({});
  const days = typed.days !== undefined ? typed.days : (now?.freeTimeDays ?? null);
  const from = typed.from ?? (now?.freeTimeFrom || "discharge");
  const stated = typed.stated !== undefined ? typed.stated : now?.lastFreeDayStated ? dayjs(now.lastFreeDayStated) : null;
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chosen = all ? seen : box ? [box] : [];
  const free = { freeTimeDays: days, freeTimeFrom: from, lastFreeDayStated: stated ? stated.format("YYYY-MM-DD") : "" };
  // The other containers' own: this one's is in the fields. After a refusal what each has now is said above.
  const replaced = refused ? [] : replacedFreeTimes(chosen.filter((b) => b !== box), free);
  const save = () => {
    setError(null);
    setFreeTime.mutate(
      {
        ...free,
        boxes: chosen.map((b) => ({ containerNumber: b.containerNumber, seen: b.freeTime })),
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
      closable={!setFreeTime.isPending}
      title="Free time"
      subtitle={containerNumber}
      footer={
        <div className="flex justify-end gap-2">
          <Button disabled={setFreeTime.isPending} onClick={onClose}>Cancel</Button>
          <Button type="primary" loading={setFreeTime.isPending} disabled={chosen.length === 0} onClick={save}>
            Save
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {error && <Alert type="error" showIcon message={error} />}
        {refused && (
          <Alert
            type="warning"
            showIcon
            message={now ? `Now: ${chosen.map((b) => `${b.containerNumber}: ${freeTimeNow(b.freeTime)}`).join("; ")}` : "The container is no longer here"}
            description={now ? "Saving puts the values below in its place." : BOX_GONE}
          />
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="box-free-days" className={LABEL_TEXT}>Free days</label>
            <InputNumber id="box-free-days" className="!w-full mt-1" min={0} max={365} precision={0} parser={moneyInputParser} value={days} onChange={(v) => setTyped((t) => ({ ...t, days: v }))} />
          </div>
          <div>
            <label htmlFor="box-free-from" className={LABEL_TEXT}>Counted from</label>
            <Select id="box-free-from" className="w-full mt-1" value={from} onChange={(v: string) => setTyped((t) => ({ ...t, from: v }))} options={FREE_TIME_FROM_OPTIONS} />
          </div>
        </div>
        <div>
          <label htmlFor="box-free-stated" className={LABEL_TEXT}>Last free day the carrier stated</label>
          <DatePicker id="box-free-stated" className="w-full mt-1" format="DD.MM.YYYY" value={stated} onChange={(v) => setTyped((t) => ({ ...t, stated: v }))} />
        </div>
        <p className={`${HINT} m-0`}>The day after the start is the first free day. A date the carrier stated wins over counting. The clock stops when the empty&apos;s return is recorded.</p>
        {box && box.freeTimeDiffers.length > 0 && <Alert type="warning" showIcon message={`Another free time now: ${box.freeTimeDiffers.join(", ")}. Saving gives all of them this one.`} />}
        {seen.length > 1 && (
          <Checkbox checked={all} onChange={(e) => setAll(e.target.checked)}>
            The same for all {seen.length} containers
          </Checkbox>
        )}
        {replaced.length > 0 && <Alert type="warning" showIcon message="Saving replaces the free time there is now" description={replaced.map((r) => <div key={r}>{r}</div>)} />}
      </div>
    </AppModal>
  );
}
