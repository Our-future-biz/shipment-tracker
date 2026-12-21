"use client";

import { useState, type ReactNode } from "react";
import { Alert, Input, Modal, type GetRef } from "antd";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import { actionReasonOk, MAX_ACTION_REASON } from "@/lib/managerActions";
import { HINT } from "@/styles/ui";

interface TruckingTextModalProps {
  title: string;
  /** What happens, in a sentence or two. */
  hint: ReactNode;
  placeholder: string;
  okText: string;
  danger?: boolean;
  /** The text must have at least this many characters (a reason: 3). 0 = optional. */
  minLength?: number;
  /** The text the dialog opens with (a note being changed); empty when not given. */
  initialText?: string;
  /** Something that stops it for most: a warning with a reason of its own, required before it can be saved. `disabled`: not this user's to give. */
  second?: { warning: string; placeholder: string; disabled: boolean };
  onClose: () => void;
  /** Rejects to keep the dialog open with the text typed (the caller reports the error). */
  onSubmit: (text: string, second?: string) => Promise<unknown>;
}

// A dialog asking for one text before an action: the reason of a cancel, a margin approval or a
// voided stamp, the note of a confirmation. Rendered only while open, so each opening starts empty (or with initialText).
export const TruckingTextModal = ({ title, hint, placeholder, okText, danger, minLength = 3, initialText = "", second, onClose, onSubmit }: TruckingTextModalProps) => {
  const [text, setText] = useState(initialText);
  const [busy, setBusy] = useState(false);
  const focus = useFocusOnOpen<GetRef<typeof Input.TextArea>>();
  const [why, setWhy] = useState("");
  const ready = text.trim().length >= minLength && text.trim().length <= MAX_ACTION_REASON;
  const secondReady = !second || (!second.disabled && actionReasonOk(why));

  const handleOk = async () => {
    setBusy(true);
    try {
      await onSubmit(text.trim(), second ? why.trim() : undefined);
      onClose();
    } catch {
      // Reported by the caller; the text stays for another try.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open title={title} okText={okText} okButtonProps={{ danger, disabled: !ready || !secondReady }} confirmLoading={busy} onOk={handleOk} onCancel={onClose} destroyOnHidden afterOpenChange={focus.afterOpenChange}>
      <div className="mb-2 text-[13px] text-slate-600">{hint}</div>
      <Input.TextArea ref={focus.ref} aria-label={placeholder} autoSize={{ minRows: 3, maxRows: 6 }} maxLength={500} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} />
      {!ready && text.trim() !== "" && <p className={`mb-0 mt-1 ${HINT}`}>{text.trim().length < minLength ? `At least ${minLength}` : `At most ${MAX_ACTION_REASON}`} characters</p>}
      {second && (
        <div className="mt-3">
          <Alert type="error" showIcon message={second.warning} />
          {!second.disabled && <Input.TextArea className="!mt-2" aria-label={second.placeholder} rows={2} maxLength={500} placeholder={second.placeholder} value={why} onChange={(e) => setWhy(e.target.value)} />}
        </div>
      )}
    </Modal>
  );
};
