"use client";

import { useEffect, useState } from "react";
import { Button, Input, Select } from "antd";
import { AppModal } from "@/components/AppModal";
import { useAskToDiscard } from "@/hooks/useAskToDiscard";
import { useAgentQueueActions, type AgentSailing } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessToday, formatDayWords } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { addUp, boxesFor, overPlanWords, shipmentsWords } from "../../_lib/agentQueue";
import { freeWords } from "../../_lib/attention";
import { tableCbm, tableKg } from "../../_lib/boxUtilization";
import { cutoffState, cutoffText, sailingTitle } from "../../_lib/sailings";
import { FormFooter } from "./FormFooter";

interface PickBoxModalProps {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  shipments: readonly { id: string; jobNumber: string; weightKg: number; volumeCbm: number }[];
  serviceId: string;
  sailings: readonly AgentSailing[];
  /** The box they are moved out of, with a reason; null when they are put in their first one. */
  from: AgentSailing | null;
  /** The box offered first. */
  first?: string;
}

// The agent puts ticked shipments in a box, or moves them to another: at once. Over the planned limit or after the
// cut-off it warns; what the container itself cannot hold, the server refuses.
export function PickBoxModal({ open, onClose, onDone, shipments, serviceId, sailings, from, first }: PickBoxModalProps) {
  const { put, move } = useAgentQueueActions();
  const message = useMessages();
  const today = businessToday();
  const boxes = boxesFor(sailings, serviceId, today, from?.id);
  const [picked, setPicked] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setPicked(null);
    setReason("");
    setProblem(null);
  }, [open]);
  const target = boxes.find((s) => s.id === picked) ?? boxes.find((s) => s.id === first) ?? boxes[0] ?? null;
  const added = addUp(shipments);
  const saving = put.isPending || move.isPending;
  const over = target && overPlanWords(target.free, added);
  const late = target !== null && cutoffState(target.cutoffDate, today, target.cutoffTime) === "passed";

  const ask = useAskToDiscard({ saving, unsaved: !!reason.trim(), onClose });
  const save = async () => {
    if (!target) return;
    if (from && !reason.trim()) return setProblem("Say why the cargo is moved.");
    const shipmentIds = shipments.map((s) => s.id);
    try {
      if (from) await move.mutateAsync({ sailingId: from.id, shipmentIds, toSailingId: target.id, reason: reason.trim() });
      else await put.mutateAsync({ sailingId: target.id, shipmentIds });
      message.success(`${shipments.length === 1 ? shipments[0]!.jobNumber : shipmentsWords(shipments.length)} ${from ? "moved to" : "put in"} ${sailingTitle(target)}`);
      onDone();
      onClose();
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open}
      onClose={ask.close}
      closable={!saving}
      title={from ? "Move to another box" : "Put in a box"}
      subtitle={`${shipmentsWords(added.shipments)} · ${tableKg(added.weightKg)} kg · ${tableCbm(added.volumeCbm)} cbm`}
      footer={
        <FormFooter ask={ask} busy={saving}>
          <Button type="primary" loading={saving} disabled={!target} onClick={() => void save()}>
            {from ? "Move" : "Put in the box"}
          </Button>
        </FormFooter>
      }
    >
      {boxes.length === 0 ? (
        <p className={`${HINT} m-0`}>No {from ? "other " : ""}box of this service is open. Propose a new one, or ask us.</p>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="agent-pick-box" className={LABEL_TEXT}>
              Box
            </label>
            <Select
              id="agent-pick-box"
              showSearch
              optionFilterProp="label"
              value={target?.id}
              onChange={(id) => {
                setPicked(id);
                setProblem(null);
              }}
              // The room comes right after the name, and a long line wraps: on a phone the end of it was cut off.
              optionRender={(o) => <span className="whitespace-normal">{o.label}</span>}
              options={boxes.map((s) => ({ value: s.id, label: [sailingTitle(s), `room ${freeWords(s.free)}`, s.cutoffDate ? `cut-off ${cutoffText(s.cutoffDate, s.cutoffTime, formatDayWords)}` : "", s.departureDate ? `departure ${formatDayWords(s.departureDate)}` : ""].filter(Boolean).join(" · ") }))}
            />
            {target && (
              <span className={HINT}>
                {[`Room left: ${freeWords(target.free)}`, target.cutoffDate && `cut-off ${cutoffText(target.cutoffDate, target.cutoffTime, formatDayWords)}`, target.departureDate && `departure ${formatDayWords(target.departureDate)}`].filter(Boolean).join(" · ")}
              </span>
            )}
          </div>
          {from && (
            <div className="flex flex-col gap-1">
              <label htmlFor="agent-move-reason" className={LABEL_TEXT}>
                Reason
              </label>
              <Input
                id="agent-move-reason"
                maxLength={300}
                placeholder="e.g. no room left in this box"
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setProblem(null);
                  ask.stay();
                }}
              />
            </div>
          )}
          {late && (
            <p className="m-0 text-[13px] text-amber-700" role="status">
              The cut-off of this box was on {cutoffText(target.cutoffDate, target.cutoffTime, formatDayWords)}.
            </p>
          )}
          {over && (
            <p className="m-0 text-[13px] text-amber-700" role="status">
              {over}
            </p>
          )}
          {problem && (
            <p className="m-0 text-[13px] text-red-600" role="alert">
              {problem}
            </p>
          )}
        </div>
      )}
    </AppModal>
  );
}
