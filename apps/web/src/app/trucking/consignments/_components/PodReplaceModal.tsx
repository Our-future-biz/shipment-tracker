"use client";

import { useState } from "react";
import { Alert, Checkbox, Input, Modal } from "antd";
import type { PodReplace, TruckingDocument } from "@/hooks/useTruckingConsignments";
import { formatFileSize } from "@/lib/files";
import { podCheckDraft, podCheckProblem, podCheckToSend, podReasonAsked } from "../../_lib/podCheck";
import { replacePodProblem } from "../../_lib/podReplace";
import { POD_ACCEPT, readUpload, uploadProblem } from "../../_lib/uploads";
import { TruckingField } from "../../_components/TruckingField";
import { PodCheckFields } from "./PodCheckFields";

interface PodReplaceModalProps {
  consignmentRef: string;
  /** The POD on file, to be replaced */
  pod: TruckingDocument;
  /** POD received is stamped: the new file may be checked in the same step */
  checkOffered: boolean;
  /** Our warehouse noted damaged or missing pieces of the job: "Clean" is not offered */
  hubDamage: boolean;
  onClose: () => void;
  /** Rejects to keep the dialog open (the caller reports the error). */
  onSubmit: (req: PodReplace) => Promise<unknown>;
}

// A manager replaces the POD with a corrected file (a photo or a PDF), with a reason kept in the history.
// The old file leaves the list; the stamps stay. The check made on the old file is taken back, unless the
// manager checks the new file here (Test Council S9-Q6). A POD already sent to the job is sent again.
export const PodReplaceModal = ({ consignmentRef, pod, checkOffered, hubDamage, onClose, onSubmit }: PodReplaceModalProps) => {
  const [file, setFile] = useState<File | null>(null);
  const [reason, setReason] = useState("");
  const [checkNow, setCheckNow] = useState(false);
  const [draft, setDraft] = useState(() => podCheckDraft());
  const [busy, setBusy] = useState(false);
  // Clean over the haulier's "with remarks" on the replaced file asks why, as the server does.
  const reasonAsked = checkNow ? podReasonAsked(draft, { haulierCondition: pod.source === "HAULIER" ? pod.haulierCondition : null }) : null;
  const fileProblem = file ? uploadProblem(file, { imagesAndPdfOnly: true }) : null;
  const problem = replacePodProblem({ file: !!file, fileProblem, reason, checkProblem: checkNow ? podCheckProblem(draft, hubDamage, !!reasonAsked) : null });

  const handleOk = async () => {
    if (!file || problem) return;
    setBusy(true);
    try {
      await onSubmit({ ...(await readUpload(file)), reason: reason.trim(), podCheck: checkNow ? podCheckToSend(draft, { reasonAsked: !!reasonAsked }) : null });
      onClose();
    } catch {
      // Reported by the caller.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open title={`Replace the POD of ${consignmentRef}`} okText="Replace POD" okButtonProps={{ disabled: !!problem }} confirmLoading={busy} onOk={handleOk} onCancel={onClose} destroyOnHidden>
      <div className="flex flex-col gap-3">
        <p className="m-0 text-[13px] text-slate-600">
          {pod.fileName} is replaced by the corrected file and leaves the list (it is kept and named in the history). The stamps stay as they are.
        </p>
        <TruckingField label="Corrected file" hint="A photo or a PDF, up to 10 MB">
          <input type="file" aria-label="Corrected file" accept={POD_ACCEPT} className="text-[13px]" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </TruckingField>
        {file && (
          <div className={`text-[12px] ${fileProblem ? "text-red-600" : "text-slate-500"}`}>
            {file.name} · {formatFileSize(file.size)}
            {fileProblem ? ` — ${fileProblem}` : ""}
          </div>
        )}
        <TruckingField label="Why is the POD replaced?" hint="Kept in the consignment's history">
          <Input.TextArea aria-label="Why is the POD replaced?" rows={2} maxLength={500} placeholder="E.g. the wrong page was scanned (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
        </TruckingField>
        {checkOffered && (
          <>
            <Checkbox checked={checkNow} onChange={(e) => setCheckNow(e.target.checked)}>
              I looked at the corrected file: save its POD check now
            </Checkbox>
            {checkNow ? (
              <>
                {hubDamage && <Alert type="warning" showIcon message="Our warehouse noted damaged or missing pieces on this job: the POD is checked with remarks." />}
                <PodCheckFields value={draft} onChange={setDraft} cleanRefused={hubDamage} reasonAsked={reasonAsked} />
              </>
            ) : (
              <span className="text-[12px] text-slate-500">Without it, the check made on the old file is taken back and the POD is to check again.</span>
            )}
          </>
        )}
        {problem && file && <div className="text-[12px] text-red-600">{problem}</div>}
      </div>
    </Modal>
  );
};
