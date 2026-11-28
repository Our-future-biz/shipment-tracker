"use client";

import { useState } from "react";
import { Alert, Modal } from "antd";
import type { PodCheckInput, TruckingDocument } from "@/hooks/useTruckingConsignments";
import { deliveryToConfirmText, haulierWordText, podCheckDraft, podCheckProblem, podCheckToSend, podReasonAsked } from "../../_lib/podCheck";
import { PodCheckFields } from "./PodCheckFields";

interface PodCheckModalProps {
  consignmentRef: string;
  jobNumber: string;
  /** The POD on file (the haulier's word comes with it) */
  pod: TruckingDocument | undefined;
  /** Our warehouse noted damaged or missing pieces of the job */
  hubDamage: boolean;
  /** The delivery as stamped: shown beside a haulier's POD to compare with what the POD says (Test Council S9-Q3) */
  delivered?: { at: string; by: string } | null;
  onClose: () => void;
  /** Rejects to keep the dialog open (the caller reports the error). */
  onSubmit: (req: PodCheckInput) => Promise<unknown>;
}

// Our team's check of a POD the haulier uploaded (Owl Council 3, R9 · C2): look at the file, then say
// how it came back. Billing waits for every POD of the job to be checked; with remarks an exception
// opens and holds Billing until it is closed. The haulier's payment waits for the check too.
export const PodCheckModal = ({ consignmentRef, jobNumber, pod, hubDamage, delivered, onClose, onSubmit }: PodCheckModalProps) => {
  const [draft, setDraft] = useState(() => podCheckDraft(pod));
  const [busy, setBusy] = useState(false);
  // Clean over the haulier's "with remarks" asks why (Test Council S6-Q1 (b)).
  const reasonAsked = podReasonAsked(draft, { haulierCondition: pod?.source === "HAULIER" ? pod.haulierCondition : null });
  const problem = podCheckProblem(draft, hubDamage, !!reasonAsked);
  const word = haulierWordText(pod);
  const deliveryText = deliveryToConfirmText(pod, delivered);

  const handleOk = async () => {
    if (problem) return;
    setBusy(true);
    try {
      // The check names the file it was made on: one replaced meanwhile is looked at first (Test Council S6-04).
      await onSubmit(podCheckToSend(draft, { reasonAsked: !!reasonAsked, documentId: pod?.id }));
      onClose();
    } catch {
      // Reported by the caller.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open title={`Check the POD of ${consignmentRef}`} okText="Save the check" okButtonProps={{ disabled: !!problem }} confirmLoading={busy} onOk={handleOk} onCancel={onClose} destroyOnHidden>
      <p className="mt-0 text-[13px] text-slate-600">
        Open the POD under Documents and look at it. When every consignment of job {jobNumber} has its POD checked and no exception is open, the job moves to Billing. The haulier&apos;s
        payment waits for the check too.
      </p>
      {word && <Alert className="mb-3" type={pod?.haulierCondition === "REMARKS" ? "warning" : "info"} showIcon message={word} />}
      {deliveryText && <Alert className="mb-3" type="info" showIcon message={deliveryText} />}
      {hubDamage && <Alert className="mb-3" type="warning" showIcon message="Our warehouse noted damaged or missing pieces on this job: the POD is checked with remarks." />}
      <PodCheckFields value={draft} onChange={setDraft} cleanRefused={hubDamage} reasonAsked={reasonAsked} />
      {problem && draft.condition && <div className="mt-2 text-[12px] text-red-600">{problem}</div>}
    </Modal>
  );
};
