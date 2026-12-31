"use client";

import { useEffect, useState } from "react";
import { Button } from "antd";
import { AppModal } from "@/components/AppModal";
import type { useServiceAgentActions, AgentBoxProposal } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { HINT } from "@/styles/ui";
import { boxChanged, boxForm } from "../_lib/agentQueue";
import { sailingFormError, sailingTitle } from "../_lib/sailings";
import { BoxFields, type BoxForm } from "./BoxFields";

// Approve a box the handling agent proposed, as it is or corrected first; the agent is told what we changed.
export function ApproveBoxModal({ box, approve, onClose }: { /** null while the dialog is closed. */ box: AgentBoxProposal | null; approve: ReturnType<typeof useServiceAgentActions>["approveBox"]; onClose: () => void }) {
  const message = useMessages();
  const [form, setForm] = useState<BoxForm | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (box) setForm(boxForm(box));
    setProblem(null);
  }, [box]);
  const changed = box !== null && form !== null && boxChanged(box, form);

  const send = async () => {
    if (!box || !form) return;
    const why = sailingFormError(form) ?? (form.containerCount === null ? "Give the number of containers." : null);
    if (why) return setProblem(why);
    try {
      await approve.mutateAsync({ id: box.id, ...(changed ? { corrected: { ...form, containerCount: form.containerCount ?? 1 } } : {}) });
      message.success(`Sailing ${sailingTitle(form)} created`);
      onClose();
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={box !== null}
      onClose={approve.isPending ? () => undefined : onClose}
      maskClosable={false}
      title="Approve this box?"
      subtitle="It becomes a sailing of this service, and the agent can put cargo in it at once."
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={approve.isPending}>
            Cancel
          </Button>
          <Button type="primary" loading={approve.isPending} onClick={() => void send()}>
            {changed ? "Approve with changes" : "Approve"}
          </Button>
        </div>
      }
    >
      {form && (
        <div className="flex flex-col gap-3">
          <BoxFields
            id="approve-box"
            form={form}
            set={(more) => {
              setForm({ ...form, ...more });
              setProblem(null);
            }}
            places={() => []}
          />
          <p className={`${HINT} m-0`} role="status">
            {changed ? "The agent is told what you changed." : "Correct it here where it is not right."}
          </p>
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
