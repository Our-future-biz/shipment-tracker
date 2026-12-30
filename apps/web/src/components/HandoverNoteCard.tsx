"use client";

import { useEffect, useState } from "react";
import { Button, Input } from "antd";
import { SectionCard } from "@/components/SectionCard";
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard";
import { apiErrorMessage } from "@/lib/api";
import { businessDateTime } from "@/lib/date";
import { noteChangedMeanwhile, noteEditorOnRead, noteRequest, noteUnsaved, type NoteEditor } from "@/lib/handoverNote";
import { useMessages } from "@/lib/toast";
import { HINT } from "@/styles/ui";

/** The longest note the server keeps. */
const NOTE_MAX = 2000;

interface HandoverNoteCardProps {
  /** The stored note, with who wrote it last and when. */
  note: { note: string; byName: string; at?: string | null };
  placeholder: string;
  readOnly?: boolean;
  readOnlyHint?: string;
  saving: boolean;
  /** `expected`: the note the box started from, so a colleague's change meanwhile is refused, not written over. */
  onSave: (request: { note: string; expected: string }) => Promise<unknown>;
  /** Above the box: whose note it is. */
  children?: React.ReactNode;
}

/** The one hand-over note of a Co-Loading sailing or a master job. */
export function HandoverNoteCard({ note, placeholder, readOnly = false, readOnlyHint = "", saving, onSave, children }: HandoverNoteCardProps) {
  const message = useMessages();
  const [editor, setEditor] = useState<NoteEditor>({ text: "", startedFrom: "" });
  const stored = note.note;
  // The stored note fills the box when it is read, and after a save; what is typed meanwhile is kept (noteEditorOnRead).
  useEffect(() => setEditor((now) => noteEditorOnRead(now, stored)), [stored]);
  // A note not saved yet is not lost by a link, Back or a reload; the page's own tabs ask by confirmLeave.
  useUnsavedGuard(noteUnsaved(editor, stored), "handover-note");

  const save = async () => {
    const request = noteRequest(editor);
    try {
      await onSave(request);
      message.success(request.note ? "Note saved" : "Note cleared");
    } catch (err) {
      // In the server's words - a colleague changed the note meanwhile, naming who. The typed text stays in the box.
      message.error(apiErrorMessage(err));
    }
  };

  return (
    <SectionCard title="Hand-over note">
      {children}
      {/* The count stands under the box, outside its height: room for it, so it is not printed over the button. */}
      <div className="pb-4">
        <Input.TextArea
          aria-label="Hand-over note"
          rows={6}
          maxLength={NOTE_MAX}
          showCount
          disabled={readOnly}
          placeholder={placeholder}
          value={editor.text}
          onChange={(e) => setEditor((now) => ({ ...now, text: e.target.value }))}
        />
      </div>
      {/* A colleague's note stored since this box started: theirs beside what is typed, nothing lost. */}
      {noteChangedMeanwhile(editor, stored) && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
          <p className="m-0 font-medium">
            {note.byName || "Somebody"} changed the note meanwhile{note.at ? ` (${businessDateTime(note.at)})` : ""}
            {stored ? ". Their note:" : ", clearing it."}
          </p>
          {stored && <p className="m-0 mt-1 whitespace-pre-wrap text-slate-800">{stored}</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="small" disabled={readOnly} onClick={() => setEditor({ text: stored, startedFrom: stored })}>
              Use their note
            </Button>
            <Button size="small" disabled={readOnly} onClick={() => setEditor((now) => ({ ...now, startedFrom: stored }))}>
              Keep mine, to save over theirs
            </Button>
          </div>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className={HINT}>{note.at ? `Last written by ${note.byName || "somebody"} · ${businessDateTime(note.at)}` : readOnlyHint || "Nobody has written a note yet."}</span>
        <Button type="primary" disabled={readOnly || editor.text.trim() === stored} loading={saving} onClick={save}>
          Save note
        </Button>
      </div>
    </SectionCard>
  );
}
