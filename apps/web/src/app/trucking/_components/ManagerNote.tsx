"use client";

import { useState } from "react";
import { btnInline } from "@/components/buttons";
import { useTruckingApprovalNote, type TruckingApprovalNoteQueue } from "@/hooks/useTruckingApprovals";
import { apiErrorMessage } from "@/lib/api";
import { businessDateTime } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { standingText } from "../_lib/marginAnswer";
import { TruckingTextModal } from "./TruckingTextModal";

interface ManagerNoteProps {
  queue: TruckingApprovalNoteQueue;
  /** The consignment (margin) or the trip (cover) */
  id: string;
  /** A manager said "Not at this price": the note asks again */
  refused?: boolean;
}

// The optional note for the manager (Council Outlay 16, D15): what is blocked is on their Approvals already, so nothing
// is asked for here; the note only says why it should go.
export const ManagerNote = ({ queue, id, refused = false }: ManagerNoteProps) => {
  const toast = useToast();
  const { note, standing, hasLoaded, isError, save } = useTruckingApprovalNote(queue, id);
  const [open, setOpen] = useState(false);
  const [takingBack, setTakingBack] = useState(false);
  // A failed read must not look like "no note": writing one now would replace a note nobody saw.
  if (!hasLoaded) return isError ? <div className="mt-1.5 text-amber-700">The note could not be read.</div> : null;

  const handleTakeBack = async () => {
    setTakingBack(true);
    try {
      await save("");
      toast.success("Note taken back");
    } catch (e) {
      toast.error(`Could not take the note back: ${apiErrorMessage(e)}`);
    } finally {
      setTakingBack(false);
    }
  };

  return (
    <div className="mt-1.5">
      {standing && !refused && <div>{standingText(standing)}</div>}
      {note && (
        <div className="whitespace-pre-wrap">
          Note for the manager, {note.byName || "unknown"} {businessDateTime(note.at)}: “{note.text}”
        </div>
      )}
      <div className="mt-1 flex flex-wrap gap-2">
        <button type="button" className={btnInline} onClick={() => setOpen(true)}>
          {refused ? "Ask again with a note…" : note ? "Change the note…" : "Add a note for the manager…"}
        </button>
        {note && (
          <button type="button" className={btnInline} disabled={takingBack} onClick={handleTakeBack}>
            Take the note back
          </button>
        )}
      </div>
      {open && (
        <TruckingTextModal
          title={refused ? "Ask the manager again" : "Note for the manager"}
          hint={`${refused ? "It waits for a manager once more, with this note. " : ""}Shown beside it on Trucking → Managers → Approvals. The answer comes to your bell.${note ? " What you save replaces the note there now." : ""}`}
          placeholder="Why it should go"
          okText={refused ? "Ask again" : "Save note"}
          initialText={note?.text ?? ""}
          onClose={() => setOpen(false)}
          onSubmit={(text) =>
            save(text)
              .then(() => toast.success(refused ? "Asked again" : "Note saved"))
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
