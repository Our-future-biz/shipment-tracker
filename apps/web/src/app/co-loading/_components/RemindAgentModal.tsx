"use client";

import { useEffect, useState } from "react";
import { Button, Input } from "antd";
import { AppModal } from "@/components/AppModal";
import { useAgentAccounts } from "@/hooks/useAgentAccounts";
import type { AgentQueueShipment, CoLoadingService } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessToday } from "@/lib/date";
import { MAILTO_LINK_TARGET } from "@/lib/mailto";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { reminderDraft, reminderMailto, REMINDER_SUBJECT_MAX, REMINDER_TEXT_MAX } from "../_lib/agentReminder";
import { shipmentsWords } from "../_lib/agentQueue";

interface RemindAgentModalProps {
  service: CoLoadingService;
  /** What the agent is reminded of; null while closed. */
  shipments: readonly AgentQueueShipment[] | null;
  /** The app sends it itself; else the user does, from their own mailbox, and says so here. */
  emailOn: boolean;
  saving: boolean;
  onClose: () => void;
  onRemind: (input: { shipmentIds: string[]; subject: string; text: string }) => Promise<void>;
}

// Our reminder to the handling agent (Council Outlay 18, T4): the text is ready, the user may change it, and that it went is recorded.
export function RemindAgentModal({ service, shipments, emailOn, saving, onClose, onRemind }: RemindAgentModalProps) {
  const { user } = useAuth();
  const { accounts, loaded } = useAgentAccounts(service.handlingAgentId);
  const message = useMessages();
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");
  // The user took the text to their own mail: only then is "I sent it" the next step.
  const [taken, setTaken] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = shipments !== null;
  useEffect(() => {
    if (!shipments) return;
    const draft = reminderDraft(shipments, service, user?.displayName ?? "", window.location.origin, businessToday());
    setSubject(draft.subject);
    setText(draft.text);
    setTaken(false);
    setError(null);
    // Only opening sets this off: a list read again meanwhile leaves what is written.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // One without a password cannot open the portal the text links to.
  const to = accounts.filter((a) => a.access?.password !== "none").map((a) => a.email);
  const mail = reminderMailto(to, subject.trim(), text.trim());
  const written = subject.trim() !== "" && text.trim() !== "";
  const copy = (what: string, done: string) =>
    navigator.clipboard.writeText(what).then(
      () => {
        setTaken(true);
        message.success(done);
      },
      () => message.error("Could not copy the text"),
    );
  const remind = async () => {
    try {
      await onRemind({ shipmentIds: shipments!.map((s) => s.id), subject: subject.trim(), text: text.trim() });
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open}
      onClose={saving ? () => undefined : onClose}
      title="Remind the agent"
      subtitle={`Of ${shipmentsWords(shipments?.length ?? 0)}`}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          {!emailOn && (
            <>
              <Button disabled={!written || saving} onClick={() => void copy(`${subject.trim()}\n\n${text.trim()}`, "Copied to clipboard")}>
                Copy
              </Button>
              <Button
                type={taken ? "default" : "primary"}
                disabled={!written || saving}
                href={mail.href}
                {...MAILTO_LINK_TARGET}
                onClick={() => {
                  setTaken(true);
                  if (!mail.whole) void copy(text.trim(), "The text is copied: paste it into the e-mail");
                }}
              >
                Open in my mail program
              </Button>
            </>
          )}
          <Button type={emailOn || taken ? "primary" : "default"} loading={saving} disabled={!written || (emailOn && to.length === 0)} onClick={() => void remind()}>
            {emailOn ? "Send" : "I sent it"}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="m-0 text-[13px] text-slate-700 [overflow-wrap:anywhere]">
          <span className={LABEL_TEXT}>To</span>{" "}
          {to.length > 0 ? to.join(", ") : <span className="text-amber-700">{loaded ? "nobody of this agent has an account with a password yet" : "the agent's accounts could not be read"}</span>}
        </p>
        <div className="flex flex-col gap-1">
          <label htmlFor="reminder-subject" className={LABEL_TEXT}>
            Subject
          </label>
          <Input id="reminder-subject" maxLength={REMINDER_SUBJECT_MAX} value={subject} onChange={(e) => setSubject(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="reminder-text" className={LABEL_TEXT}>
            Text
          </label>
          <Input.TextArea id="reminder-text" autoSize={{ minRows: 8, maxRows: 16 }} maxLength={REMINDER_TEXT_MAX} value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <span className={HINT}>
          {emailOn
            ? "It goes to every account of the agent; their answer comes to your mailbox."
            : `The app sends no e-mail yet: send it from your own mailbox, then press "I sent it".${mail.whole ? "" : " The text is too long to open whole in a mail program: the button copies it too, so paste it there."}`}{" "}
          Who reminded and when is then shown beside {shipments?.length === 1 ? "the shipment" : "each shipment"}.
        </span>
        {error && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}
