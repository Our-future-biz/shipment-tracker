"use client";

import { useEffect, useState } from "react";
import { Button } from "antd";
import { AppModal } from "@/components/AppModal";
import type { AgentAskedCargo, useServiceAgentActions } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { BOOKING_KIND_LABEL, chargeWords, goodsWords, statedWords } from "../_lib/agentBooking";
import { tableCbm, tableKg } from "../_lib/boxUtilization";
import { InChargeField, MoneyNote, ScreenedNote, useInCharge, useScreenedAccept } from "./AcceptWith";
import { MoreOfBooking } from "./MoreOfBooking";

interface AcceptAskedModalProps {
  /** null while the dialog is closed. */
  asked: AgentAskedCargo | null;
  coordinatorIds: readonly string[];
  accept: ReturnType<typeof useServiceAgentActions>["accept"];
  onClose: () => void;
}

// Confirm cargo the handling agent asked to book with no box picked: all it said, who takes the shipment, and its parties' screening.
export function AcceptAskedModal({ asked, coordinatorIds, accept, onClose }: AcceptAskedModalProps) {
  const message = useMessages();
  const inCharge = useInCharge(coordinatorIds, asked);
  const screened = useScreenedAccept(asked && { source: "cargo", id: asked.id });
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setProblem(null), [asked]);

  const send = async () => {
    if (!asked) return;
    if (screened.problem) return setProblem(screened.problem);
    try {
      const { jobNumber } = await accept.mutateAsync({ id: asked.id, expected: asked.updatedAt, ...(inCharge.value ? { personInCharge: inCharge.value } : {}), ...screened.with });
      message.success(`Confirmed as ${jobNumber}`);
      onClose();
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={asked !== null}
      onClose={accept.isPending ? () => undefined : onClose}
      title="Confirm this booking?"
      subtitle={asked ? `${BOOKING_KIND_LABEL[asked.kind]} · ${asked.shipper} → ${asked.consignee}` : undefined}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={accept.isPending}>
            Cancel
          </Button>
          <Button type="primary" loading={accept.isPending} disabled={screened.isLoading || screened.refused} onClick={() => void send()}>
            Confirm
          </Button>
        </div>
      }
    >
      {asked && (
        <div className="flex flex-col gap-3 text-[13px] text-slate-700">
          <p className="m-0">{[`${asked.colli.toLocaleString("en-US")} colli`, `${tableKg(asked.weightKg)} kg`, `${tableCbm(asked.volumeCbm)} cbm`, asked.cargoDescription, asked.reference && `ref. ${asked.reference}`, goodsWords(asked), statedWords(asked), ...asked.charges.map(chargeWords)].filter(Boolean).join(" · ")}</p>
          <MoreOfBooking more={asked.more} />
          <p className="m-0">A new shipment is made with this cargo and the agent named on it. It waits in the agent&apos;s list for a box.</p>
          <InChargeField id="accept-asked-person" inCharge={inCharge} />
          <MoneyNote screened={screened} />
          <ScreenedNote screened={screened} />
          {problem && (
            <p className="m-0 text-red-600" role="alert">
              {problem}
            </p>
          )}
        </div>
      )}
    </AppModal>
  );
}
