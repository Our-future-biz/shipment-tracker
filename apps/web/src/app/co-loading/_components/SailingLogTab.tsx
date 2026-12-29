"use client";

import { useEffect, useState } from "react";
import { Button, Checkbox, Input, Spin } from "antd";
import { LoadFailed } from "@/components/LoadFailed";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useSailingLog } from "@/hooks/useCoLoadingServices";
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard";
import { apiErrorMessage } from "@/lib/api";
import { businessDateTime } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { CARD, HINT } from "@/styles/ui";
import { checklistCount, logEditing, noteChangedMeanwhile, noteEditorOnRead, noteRequest, noteUnsaved, type NoteEditor } from "../_lib/sailingLog";
import { CustomersToldCard } from "./CustomersToldCard";
import { RefreshFailed } from "./ReadFailed";

const NOTE_MAX = 2000;
/** The dot before a history line, by what happened. */
const KIND_DOT: Record<string, string> = {
  created: "bg-slate-400",
  changed: "bg-indigo-400",
  stage: "bg-indigo-600",
  note: "bg-slate-400",
  check: "bg-emerald-500",
  linked: "bg-emerald-500",
  moved: "bg-amber-500",
  removed: "bg-red-400",
};

// A sailing's "Checklist and history" (Council Outlay 14, C5): the steps the box goes through, each
// ticked with who and when; a free note for whoever takes the box over; and one list of everything
// that happened to the sailing - its changes, its stages, every shipment that came on, moved on or
// left. For everyone; no money. Ticks and the note are read-only while the service is closed, or not read yet (null).
export function SailingLogTab({
  sailingId,
  service,
  serviceLoading,
  onReadService,
}: {
  sailingId: string;
  service: { closedAt?: string | null } | null;
  serviceLoading: boolean;
  onReadService: () => unknown;
}) {
  const { log, isLoading, refreshFailed, error, refetch, tick, note } = useSailingLog(sailingId);
  const message = useMessages();
  // The box and the stored note it started from: Save sends that one, so a colleague's change meanwhile is refused, not written over.
  const [editor, setEditor] = useState<NoteEditor>({ text: "", startedFrom: "" });
  const stored = log?.note ?? "";
  // The stored note fills the box when it is read, and after a save; what is typed meanwhile is kept (noteEditorOnRead).
  useEffect(() => setEditor((now) => noteEditorOnRead(now, stored)), [stored]);
  const text = editor.text;
  // A note not saved yet is not lost by a link, Back or a reload; the page's own tabs ask by confirmLeave.
  useUnsavedGuard(noteUnsaved(editor, stored), "sailing-note");

  if (isLoading)
    return (
      <div className="flex justify-center p-20">
        <Spin size="large" />
      </div>
    );
  if (!log)
    return (
      <div className={`${CARD} px-5 py-8 text-center`}>
        <LoadFailed what="the checklist and the history" error={apiErrorMessage(error)} onRetry={() => void refetch()} />
      </div>
    );

  const setTick = async (step: string, on: boolean) => {
    try {
      await tick.mutateAsync({ step, done: on });
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };
  const saveNote = async () => {
    const request = noteRequest(editor);
    try {
      await note.mutateAsync(request);
      message.success(request.note ? "Note saved" : "Note cleared");
    } catch (err) {
      // In the server's words - a colleague changed the note meanwhile, naming who. The typed text stays in the box.
      message.error(apiErrorMessage(err));
    }
  };
  const changedMeanwhile = noteChangedMeanwhile(editor, stored);
  const { readOnly, hint: readOnlyHint } = logEditing(service, serviceLoading);

  return (
    <div className="flex flex-col gap-4">
      {refreshFailed && <RefreshFailed boxed what="checklist and history" onRetry={refetch} />}
      {!service && !serviceLoading && (
        <p className="m-0 flex flex-wrap items-center gap-3 text-[13px] text-red-600" role="alert">
          <span>{readOnlyHint}</span>
          <Button size="small" onClick={() => void onReadService()}>
            Try again
          </Button>
        </p>
      )}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 items-start">
        <SectionCard title="Checklist" extra={<CountChip count={checklistCount(log.checklist)} />}>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {log.checklist.map((item) => (
              <li key={item.step} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                <Checkbox checked={!!item.doneAt} disabled={readOnly || tick.isPending} onChange={(e) => void setTick(item.step, e.target.checked)}>
                  <span className={item.doneAt ? "text-slate-900" : "text-slate-700"}>{item.step}</span>
                </Checkbox>
                {item.doneAt && (
                  <span className="text-[12px] text-slate-500">
                    {item.doneByName || "Somebody"} · {businessDateTime(item.doneAt)}
                  </span>
                )}
                {item.offList && <span className="text-[12px] text-amber-700">no longer on the checklist</span>}
              </li>
            ))}
          </ul>
          <p className={`${HINT} m-0 mt-3`}>{readOnlyHint || "A tick keeps who made it and when. Managers set the steps in Co-Loading, Settings."}</p>
        </SectionCard>

        <SectionCard title="Hand-over note">
          {/* The count stands under the box, outside its height: room for it, so it is not printed over the button. */}
          <div className="pb-4">
            <Input.TextArea
              aria-label="Hand-over note"
              rows={6}
              maxLength={NOTE_MAX}
              showCount
              disabled={readOnly}
              placeholder="What whoever takes this box over needs to know: who was promised what, what is still open."
              value={text}
              onChange={(e) => setEditor((now) => ({ ...now, text: e.target.value }))}
            />
          </div>
          {/* A colleague's note stored since this box started: theirs beside what is typed, nothing lost. */}
          {changedMeanwhile && (
            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
              <p className="m-0 font-medium">
                {log.noteByName || "Somebody"} changed the note meanwhile{log.noteAt ? ` (${businessDateTime(log.noteAt)})` : ""}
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
            <span className={HINT}>{log.noteAt ? `Last written by ${log.noteByName || "somebody"} · ${businessDateTime(log.noteAt)}` : readOnlyHint || "Nobody has written a note yet."}</span>
            <Button type="primary" disabled={readOnly || text.trim() === stored} loading={note.isPending} onClick={saveNote}>
              Save note
            </Button>
          </div>
        </SectionCard>
      </div>

      <CustomersToldCard sailingId={sailingId} />

      <SectionCard title="History" bodyClassName="p-0" extra={<CountChip count={log.history.length} />}>
        <ol className="m-0 list-none p-0">
          {log.history.map((entry, index) => (
            <li key={`${entry.at}-${index}`} className="flex items-baseline gap-3 border-b border-slate-100 px-4 py-2 last:border-b-0">
              <span className={`mt-1.5 h-2 w-2 shrink-0 self-start rounded-full ${KIND_DOT[entry.kind] ?? "bg-slate-400"}`} aria-hidden />
              {/* On a phone who and when stand under the text: beside it they left it one word a line (CO31-1257). */}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
                <span className="min-w-0 break-words text-[13px] text-slate-800 sm:flex-1">{entry.text}</span>
                <span className="text-[12px] text-slate-500 tabular-nums sm:shrink-0 sm:whitespace-nowrap">
                  {entry.by ? `${entry.by} · ` : ""}
                  {businessDateTime(entry.at)}
                </span>
              </span>
            </li>
          ))}
        </ol>
        <p className={`${HINT} m-0 border-t border-slate-100 px-4 py-2.5`}>
          The latest first: the sailing&apos;s changes and stages, its ticks and note, and every shipment that came on, moved on or left. A container&apos;s box costs are not here: managers
          see them on Earnings.
        </p>
      </SectionCard>
    </div>
  );
}
