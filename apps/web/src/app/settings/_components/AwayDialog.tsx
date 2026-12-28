"use client";

import { createContext, forwardRef, useContext, useId, useRef, useState, type InputHTMLAttributes } from "react";
import { DatePicker, Input, Modal, Popconfirm } from "antd";
import dayjs from "dayjs";
import { ConfirmModal } from "@/components/ConfirmModal";
import { UserPicker } from "@/components/UserPicker";
import { useAbsenceCreate, useAbsenceDelete, useAbsenceUpdate, useAbsences } from "@/hooks/useAbsences";
import { useBusinessToday } from "@/hooks/useBusinessToday";
import { useUsers } from "@/hooks/useUsers";
import { apiErrorMessage } from "@/lib/api";
import { SHORT_DATE_FORMATS } from "@/lib/date";
import { swallowSecondClick } from "@/lib/swallowSecondClick";
import { useToast } from "@/lib/toast";
import { BTN, BTN_PRIMARY, BTN_SM, HINT, LABEL_TEXT, LINK_PLAIN } from "@/styles/ui";
import {
  EMPTY_DRAFT,
  MAX_ABSENCE_NOTE,
  absenceDays,
  absenceProblem,
  comingAbsences,
  coverAwayWarning,
  coverHint,
  coverMark,
  coverText,
  createRequest,
  draftOf,
  isAwayOn,
  isDay,
  isDraftChanged,
  lastDayAfter,
  typedDay,
  updateRequest,
  userIdOf,
  type AbsenceDraft,
  type UserAbsence,
} from "../_lib/absences";

// "Away" (Council Outlay 11, D12): one user's absences from today on, each to be changed or
// deleted, and a form to record another - from, to, who covers, a note. Opened from the user menu
// ("Away…", for oneself) and from Settings → Users (a manager or an admin, for anybody of the
// company). The server checks every save again (an absence that overlaps another, who may change
// whose) and its refusals are shown as they come. A cover who is away on some of the same days is
// marked in the picker and warned of under it, and the absence can be recorded all the same (K24).

/** Whose absences the dialog shows. */
export interface AwayPerson {
  id: string;
  name: string;
}

export interface AwayDialogProps {
  open: boolean;
  person: AwayPerson | null;
  /** The signed-in user's own absences: recorded without naming the user, and worded to them. */
  self: boolean;
  onClose(): void;
}

export function AwayDialog({ open, person, self, onClose }: AwayDialogProps) {
  // Mounted anew each time it opens, and for each person: nothing of the last one is left in the form.
  return open && person ? <Dialog key={person.id} person={person} self={self} onClose={onClose} /> : null;
}

// Shown with the zeros, as every day in this dialog; typed with or without them.
const DAY_FORMATS = ["DD.MM.YYYY", ...SHORT_DATE_FORMATS];

/** What a DayField's input shows in place of the picker's own text (null: that one), and what to do with a typed one. */
const DayText = createContext<{ text: string | null; onType(text: string): void }>({ text: null, onType: () => {} });

// The picker's input, except that a typed text stays in it as it is. The picker on its own puts the day before
// back for a text that is no day, and that one would be saved; and it writes a day with its zeros at once, so
// that correcting 24.11. to 25.11. ended at 02.11.2026, with the cursor at the end.
const DayInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function DayInput({ value, onChange, ...rest }, ref) {
  const { text, onType } = useContext(DayText);
  return (
    <input
      {...rest}
      ref={ref}
      value={text ?? value}
      onChange={(e) => {
        onChange?.(e);
        onType(e.target.value);
      }}
    />
  );
});
const DAY_COMPONENTS = { input: DayInput };

/** A day as the draft holds it (AbsenceDraft): YYYY-MM-DD, "", or the text typed when it is no day. */
function DayField({ id, value, onChange, disabled, notBefore }: { id: string; value: string; onChange(day: string): void; disabled: boolean; notBefore?: string }) {
  const unread = value !== "" && !isDay(value);
  // Shown until the field is left, or another day is picked in the calendar.
  const [typed, setTyped] = useState<{ text: string; value: string } | null>(null);
  const handleType = (text: string) => {
    const day = typedDay(text);
    setTyped({ text, value: day });
    onChange(day);
  };
  // Half a date is no mistake while it is being typed.
  const [focused, setFocused] = useState(false);
  return (
    <DayText.Provider value={{ text: typed?.value === value ? typed.text : unread ? value : null, onType: handleType }}>
      <DatePicker
        id={id}
        className="w-full"
        components={DAY_COMPONENTS}
        value={isDay(value) ? dayjs(value) : null}
        onChange={(d) => onChange(d ? d.format("YYYY-MM-DD") : "")}
        format={DAY_FORMATS}
        status={unread && !focused ? "error" : undefined}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setTyped(null);
        }}
        disabled={disabled}
        disabledDate={notBefore ? (d) => d.format("YYYY-MM-DD") < notBefore : undefined}
        defaultPickerValue={notBefore ? dayjs(notBefore) : undefined}
      />
    </DayText.Provider>
  );
}

function Dialog({ person, self, onClose }: { person: AwayPerson; self: boolean; onClose(): void }) {
  const toast = useToast();
  const today = useBusinessToday();
  // From today on: the absence in force and the coming ones.
  const { absences, isLoading, isError } = useAbsences({ userId: person.id, since: today });
  const { users, loaded: usersLoaded, isError: usersFailed, refetch: readUsers } = useUsers();
  const create = useAbsenceCreate();
  const update = useAbsenceUpdate();
  const remove = useAbsenceDelete();
  const [editing, setEditing] = useState<UserAbsence | null>(null);
  const [draft, setDraft] = useState<AbsenceDraft>(EMPTY_DRAFT);
  // The last day as the user chose it, or as the absence had it: the draft's may have been moved along with From.
  const pickedTo = useRef(EMPTY_DRAFT.toDate);
  const [error, setError] = useState("");
  // Asked before what was typed is lost.
  const [askDiscard, setAskDiscard] = useState(false);
  // Two clicks in one instant both come before the button is drawn disabled.
  const sending = useRef(false);
  const fromId = useId();
  const toId = useId();
  const coverId = useId();
  const noteId = useId();

  const saving = create.isPending || update.isPending;
  const problem = absenceProblem(draft, person.id, usersLoaded ? users : null, today, editing);
  // K24: who else is away on those days - a mark in the picker and a warning under it, never a refusal. Read once the
  // first day is picked; a read that fails just says nothing (the server does not check it either).
  const colleagues = useAbsences({ since: draft.fromDate }, isDay(draft.fromDate));
  const coverUserId = userIdOf(draft.coverEmail, users);
  const cover = users.find((u) => u.id === coverUserId);
  const coverAway =
    cover && cover.id !== person.id
      ? coverAwayWarning(
          draft,
          cover.displayName || cover.email,
          colleagues.absences.filter((a) => a.userId === cover.id),
        )
      : null;
  const coming = comingAbsences(absences, today);
  const set = (patch: Partial<AbsenceDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const startEdit = (a: UserAbsence) => {
    setEditing(a);
    setDraft(draftOf(a));
    pickedTo.current = a.toDate;
    setError("");
  };
  const stopEdit = () => {
    setEditing(null);
    setDraft(EMPTY_DRAFT);
    pickedTo.current = EMPTY_DRAFT.toDate;
    setError("");
  };

  const save = () => {
    if (problem || saving || sending.current) return;
    sending.current = true;
    setError("");
    const done = editing
      ? update.mutateAsync({ id: editing.id, request: updateRequest(draft, users, editing) })
      : create.mutateAsync(createRequest(draft, person.id, self, users));
    done
      .then((saved) => {
        toast.success(`${editing ? "Absence changed" : "Absence recorded"}: ${absenceDays(saved)}`);
        stopEdit();
      })
      .catch((e) => setError(apiErrorMessage(e)))
      .finally(() => {
        sending.current = false;
      });
  };

  const deleteOne = (a: UserAbsence) =>
    remove
      .mutateAsync(a.id)
      .then(() => {
        toast.success(`Absence deleted: ${absenceDays(a)}`);
        if (editing?.id === a.id) stopEdit();
      })
      .catch((e) => toast.error(`Not deleted: ${apiErrorMessage(e)}`));

  const close = () => {
    if (saving || sending.current) return;
    // The second click of a double click is not for what comes in this dialog's place.
    swallowSecondClick();
    if (isDraftChanged(draft, editing)) setAskDiscard(true);
    else onClose();
  };

  return (
    <Modal
      open
      title={self ? "Away" : `Away · ${person.name}`}
      width={600}
      onCancel={(e) => {
        // The second click of a double click on what opened the dialog lands beside it: not a wish to close it.
        if (!("detail" in e && e.detail > 1)) close();
      }}
      maskClosable={!saving}
      destroyOnHidden
      footer={
        <div className="flex justify-end">
          <button type="button" onClick={close} disabled={saving} className={BTN}>
            Close
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-5">
        <div className={HINT}>
          {self ? "When you are away, your colleagues and managers see it on Shipments → Managers." : `When ${person.name} is away, it shows on Shipments → Managers.`}
        </div>

        <section aria-label="Absences from today on" className="flex flex-col gap-2">
          <div className={LABEL_TEXT}>From today on</div>
          {isLoading ? (
            <div className={HINT}>Loading…</div>
          ) : isError ? (
            <div className="text-[13px] text-red-600">Could not load the absences.</div>
          ) : coming.length === 0 ? (
            <div className="text-[13px] text-slate-400">No absence recorded from today on.</div>
          ) : (
            <ul className="m-0 p-0 list-none flex flex-col divide-y divide-slate-100 rounded-lg border border-slate-200">
              {coming.map((a) => (
                <li key={a.id} className={`flex items-start justify-between gap-3 px-3 py-2 ${editing?.id === a.id ? "bg-indigo-50" : ""}`}>
                  <div className="min-w-0 text-[13px]">
                    <div className="font-semibold text-slate-900 tabular-nums">
                      {absenceDays(a)}
                      {isAwayOn(a, today) && <span className="ml-2 text-[12px] font-medium text-amber-700">away now</span>}
                    </div>
                    <div className="text-slate-600">Cover: {coverText(a)}</div>
                    {/* Somebody else's note reaches only the managers; to anybody else it comes empty and no line is drawn. */}
                    {a.note.trim() && <div className="text-slate-500 [overflow-wrap:anywhere]">{a.note}</div>}
                  </div>
                  {a.mayChange && (
                    <div className="flex items-center gap-3 shrink-0 text-[13px]">
                      <button type="button" onClick={() => startEdit(a)} disabled={saving} className={`p-0 border-none bg-transparent cursor-pointer ${LINK_PLAIN}`}>
                        Change
                      </button>
                      <Popconfirm
                        title="Delete this absence?"
                        description="The Holiday Cover it set on jobs comes off within 15 minutes, where nobody changed it since."
                        okText="Delete"
                        okButtonProps={{ danger: true, loading: remove.isPending }}
                        onConfirm={() => deleteOne(a)}
                      >
                        <button type="button" disabled={saving} className="p-0 border-none bg-transparent cursor-pointer text-red-600 hover:underline">
                          Delete
                        </button>
                      </Popconfirm>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-label={editing ? "Change the absence" : "Record an absence"} className="flex flex-col gap-3">
          <div className={LABEL_TEXT}>{editing ? `Change ${absenceDays(editing)}` : "Record an absence"}</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={fromId} className={`block mb-1 ${LABEL_TEXT}`}>
                From
              </label>
              <DayField
                id={fromId}
                value={draft.fromDate}
                onChange={(fromDate) => set({ fromDate, toDate: lastDayAfter(fromDate, pickedTo.current) })}
                disabled={saving}
              />
            </div>
            <div>
              <label htmlFor={toId} className={`block mb-1 ${LABEL_TEXT}`}>
                To
              </label>
              <DayField
                id={toId}
                value={draft.toDate}
                onChange={(toDate) => {
                  pickedTo.current = toDate;
                  set({ toDate });
                }}
                disabled={saving}
                notBefore={isDay(draft.fromDate) ? draft.fromDate : undefined}
              />
            </div>
          </div>
          <div className={`${HINT} -mt-1`}>Both days included.</div>
          <div>
            <label htmlFor={coverId} className={`block mb-1 ${LABEL_TEXT}`}>
              Cover
            </label>
            <UserPicker id={coverId} className="w-full" value={draft.coverEmail} onChange={(coverEmail) => set({ coverEmail })} placeholder="Nobody" disabled={saving} mark={(u) => coverMark(draft, person.id, u.id, colleagues.absences)} />
            {usersFailed && !usersLoaded && (
              <div role="status" className="mt-1 text-[12px] text-red-600">
                The list of users could not be loaded.{" "}
                <button type="button" onClick={() => void readUsers()} className={`p-0 border-none bg-transparent cursor-pointer ${LINK_PLAIN}`}>
                  Try again
                </button>
              </div>
            )}
            <div className={`${HINT} mt-1`}>{coverHint(self, person.name)}</div>
            {coverAway && (
              <div role="status" className="mt-1 text-[12px] font-medium text-amber-700">
                {coverAway}.
              </div>
            )}
          </div>
          <div>
            <label htmlFor={noteId} className={`block mb-1 ${LABEL_TEXT}`}>
              Note — seen by you and the managers
            </label>
            <Input id={noteId} value={draft.note} onChange={(e) => set({ note: e.target.value })} maxLength={MAX_ABSENCE_NOTE} placeholder="Holiday, training…" disabled={saving} />
          </div>
          <div className="flex items-center justify-end gap-2">
            {/* Why it can't be sent yet, once something was typed. */}
            {problem && draft !== EMPTY_DRAFT && <span className={`${HINT} mr-auto`}>{problem}.</span>}
            {editing && (
              <button type="button" onClick={stopEdit} disabled={saving} className={`${BTN} ${BTN_SM}`}>
                Cancel change
              </button>
            )}
            <button type="button" onClick={save} disabled={saving || !!problem} className={`${BTN_PRIMARY} ${BTN_SM}`}>
              {saving ? "Saving…" : editing ? "Save" : "Record"}
            </button>
          </div>
          <div aria-live="polite">{error && <div className="text-[13px] text-red-600">Not saved: {error}</div>}</div>
        </section>
      </div>
      <ConfirmModal
        open={askDiscard}
        title={editing ? "Discard your changes?" : "Discard this absence?"}
        description={editing ? "The absence stays as it was." : "It has not been recorded. What you typed will be lost."}
        confirmLabel="Discard"
        cancelLabel="Keep writing"
        danger
        onConfirm={onClose}
        onClose={() => setAskDiscard(false)}
      />
    </Modal>
  );
}
