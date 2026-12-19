"use client";

import { useState } from "react";
import { btnInline } from "@/components/buttons";
import { useTruckingApprovalNote, type TruckingApprovalNoteQueue } from "@/hooks/useTruckingApprovals";
import { apiErrorMessage } from "@/lib/api";
import { businessDateTime } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { TruckingTextModal } from "./TruckingTextModal";

interface ManagerNoteProps {
  queue: TruckingApprovalNoteQueue;
  /** The consignment (margin) or the trip (cover) */
  id: string;
}

// The optional note for the manager (Council Outlay 16, D15): what is blocked is on their Approvals already, so nothing
// is asked for here; the note only says why it should go.
export const ManagerNote = ({ queue, id }: ManagerNoteProps) => {
  const toast = useToast();
  const { note, hasLoaded, save } = useTruckingApprovalNote(queue, id);
  const [open, setOpen] = useState(false);
  if (!hasLoaded) return null;
  return (
    <div className="mt-1.5">
      {note ? (
        <div className="whitespace-pre-wrap">
          Note for the manager, {note.byName || "unknown"} {businessDateTime(note.at)}: “{note.text}”
        </div>
      ) : (
        <div>It waits on the managers&apos; Approvals already.</div>
      )}
      <button type="button" className={`${btnInline} mt-1`} onClick={() => setOpen(true)}>
        {note ? "Change the note…" : "Add a note for the manager…"}
      </button>
      {open && (
        <TruckingTextModal
          title="Note for the manager"
          hint={`Shown beside it on Trucking → Managers → Approvals. The answer comes to your bell.${note ? " It replaces the note there now; leave it empty to take that one back." : ""}`}
          placeholder="Why it should go"
          okText="Save note"
          minLength={note ? 0 : 3}
          onClose={() => setOpen(false)}
          onSubmit={(text) =>
            save(text)
              .then(() => toast.success("Note saved"))
              .catch((e) => {
                toast.error(`Could not save the note: ${apiErrorMessage(e)}`);
                throw e;
              })
          }
        />
      )}
    </div>
  );
};
