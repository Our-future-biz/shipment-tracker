"use client";

import { useState } from "react";
import { Button, Dropdown, Tooltip } from "antd";
import { CheckOutlined, DownOutlined } from "@ant-design/icons";
import { AppModal } from "@/components/AppModal";
import { Pill } from "@/components/Pill";
import { useSailingStage, useSailingUtilization } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { BTN } from "@/styles/ui";
import { markCounts, stagePick, unmarkedCount } from "../_lib/loadState";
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

// A sailing's stage in its header, set by hand (Council Outlay 14, C3): Open, Closed for cargo,
// Departed, Arrived, Devanned; every change is kept in the sailing's record. Read-only while the
// service is closed. Two rules of Owl Council 2, which the server judges again:
// - It leaves only once every counted shipment is marked Loaded or Short-shipped. While some are
//   not, setting it to Departed asks first: whoever sets it says the rest was loaded (L1).
// - Once it has left, only a manager or an admin sets it back (C11): the earlier stages are greyed
//   for everybody else.
export function SailingStageControl({ sailing, readOnly, isManager }: { sailing: { id: string; stage?: string | null }; readOnly: boolean; isManager: boolean }) {
  const stage = stageOf(sailing);
  const set = useSailingStage(sailing.id);
  const message = useMessages();
  // The box's rows carry each shipment's mark; while they are not read, the server still judges.
  const { box } = useSailingUtilization(sailing.id);
  const rows = box?.rows ?? [];
  const context = { unmarked: unmarkedCount(rows), isManager };
  // The stage picked while shipments are not marked yet: asked about before it is set.
  const [leaving, setLeaving] = useState<SailingStage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pill = <Pill tone={SAILING_STAGE_TONE[stage]}>{SAILING_STAGE_LABEL[stage]}</Pill>;
  if (readOnly) return pill;

  const send = async (next: SailingStage, markLoaded: boolean) => {
    await set.mutateAsync({ stage: next, markLoaded });
    message.success(`Stage set to ${SAILING_STAGE_LABEL[next]}`);
  };
  const pick = async (next: SailingStage) => {
    if (next === stage) return;
    const picked = stagePick(sailing, next, context);
    if (picked.kind === "denied") return void message.error(picked.why);
    if (picked.kind === "confirm") {
      setError(null);
      return setLeaving(next);
    }
    try {
      await send(next, false);
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };
  const confirmLeaving = async () => {
    if (!leaving) return;
    try {
      await send(leaving, true);
      setLeaving(null);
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
        open={!!leaving}
        onClose={set.isPending ? () => undefined : () => setLeaving(null)}
        title={leaving ? `Set the sailing to ${SAILING_STAGE_LABEL[leaving]}?` : ""}
        subtitle={`${context.unmarked === 1 ? "1 shipment is" : `${context.unmarked} shipments are`} not marked Loaded or Short-shipped yet.`}
        footer={
          <div className="flex justify-end gap-2">
            <Button onClick={() => setLeaving(null)} disabled={set.isPending}>
              Not yet
            </Button>
            <Button type="primary" loading={set.isPending} onClick={confirmLeaving}>
              {context.unmarked === 1 ? "It was loaded" : `All ${context.unmarked} were loaded`}: set {leaving ? SAILING_STAGE_LABEL[leaving] : ""}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-2 text-[13px] text-slate-700">
          <p className="m-0">
            The customers of the shipments marked <b>Loaded</b> are the ones to tell that their cargo sailed. Was anything left behind? Then choose <b>Not yet</b>, mark it <b>Short-shipped</b> on Linked shipments, and set the stage again.
          </p>
          <p className="m-0 text-slate-500">
            Now: {counts.loaded} loaded · {counts.short_shipped} short-shipped · {context.unmarked} not marked.
          </p>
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
