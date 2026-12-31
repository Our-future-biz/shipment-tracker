"use client";

import { useEffect, useState } from "react";
import { useMessages } from "@/lib/toast";
import { NO_REASON, type RefusedKind } from "../_lib/refuseReasons";
import { counted } from "../_lib/requestList";
import { AnswerSeveralModal, type ToAnswer } from "./AnswerSeveralModal";
import { RefuseReason } from "./RefuseReason";

export interface ToRefuse extends ToAnswer {
  refuse: (reason: string) => Promise<unknown>;
}

interface RefuseModalProps {
  /** null while the dialog is closed. */
  items: readonly ToRefuse[] | null;
  of: RefusedKind;
  /** What they are, one and several: "booking", "bookings". */
  what: readonly [string, string];
  hint?: string;
  refresh: () => Promise<unknown>;
  onClose: () => void;
}

// Refuses one or several of what the agent asks for, with one reason that it reads.
export function RefuseModal({ items, of, what, hint, refresh, onClose }: RefuseModalProps) {
  const message = useMessages();
  const [reason, setReason] = useState("");
  useEffect(() => setReason(""), [items]);
  const n = items?.length ?? 0;
  return (
    <AnswerSeveralModal
      items={items}
      title={n === 1 ? `Refuse this ${what[0]}?` : `Refuse ${counted(n, what)}?`}
      verb="Refuse"
      did="refused"
      danger
      check={() => (reason.trim() ? null : NO_REASON)}
      answer={async (item) => {
        await item.refuse(reason.trim());
        return "";
      }}
      refresh={refresh}
      onAllDone={(all) => message.success(all === 1 ? `The ${what[0]} is refused` : `${counted(all, what)} refused`)}
      onClose={onClose}
      leftHint="Look at them again."
    >
      <RefuseReason of={of} value={reason} onChange={setReason} hint={[hint, n > 1 ? "The agent sees the reason with each of them." : "The agent sees the reason."].filter(Boolean).join(" ")} />
    </AnswerSeveralModal>
  );
}
