"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, Modal, Form, Input, Button, Checkbox } from "antd";
import { CloseOutlined, ExclamationCircleFilled, InfoCircleFilled, LockOutlined, PaperClipOutlined, TeamOutlined } from "@ant-design/icons";
import type { ReactNode } from "react";
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard";
import { isSecondClick } from "@/lib/swallowSecondClick";
import { FileUnreadableError, formatFileSize } from "@/lib/files";
import { apiErrorMessage, isAPIError } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { useToast } from "@/lib/toast";
import { ConfirmModal } from "@/components/ConfirmModal";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { useBranches, useCountries, useDepartments } from "@/hooks/useOrgUnits";
import { useReadAudienceAgain } from "@/hooks/useUserOrgUnits";
import { useUsers } from "@/hooks/useUsers";
import type { Announcement, AnnouncementAttachment, NewAnnouncementInput, UpdateAnnouncementInput } from "@/hooks/useNoticeboard";
import { SEVERITIES } from "../_lib/boards";
import { branchesInCountries, branchOptions } from "../_lib/branches";
import { checkFiles, droppedFolders } from "../_lib/noticeFiles";
import { currentVersionOf, resolveConflict, versionNote, type NoticeText, type NoticeVersion } from "../_lib/noticeConflict";
import { noticeReach } from "../_lib/noticeReach";
import { fileIcon } from "./NoticeAttachmentList";
import { NoticeSeverityTag } from "./NoticeSeverityTag";
import { OrgUnitsLoadFailed } from "./OrgUnitsLoadFailed";
import { UnitsSelect } from "./UnitsSelect";

// A new post, or an existing post being edited.
export type NoticePostTarget = "new" | { post: Announcement };

interface NoticePostModalProps {
  // Null closes the dialog. The owner gives the dialog a new `key` for every opening.
  target: NoticePostTarget | null;
  onClose: () => void;
  onCreate: (input: NewAnnouncementInput) => Promise<{ id: string; target: string; updatedAt: string }>;
  onUpdate: (args: { id: string; input: UpdateAnnouncementInput }) => Promise<{ updatedAt: string }>;
  onAddAttachment: (args: { id: string; file: File }) => Promise<{ attachment: AnnouncementAttachment }>;
  onRemoveAttachment: (attachmentId: string) => Promise<unknown>;
  /** What to add to "Notice posted": why it is not on the board now, "" when it is. */
  whyNotShown: (id: string) => string;
}

// The server's limits.
const MAX_TITLE = 200;
const MAX_BODY = 20000;

// Each audience field is some of the organization's own entries (several may be picked, owner's answer
// 22 Nov), or ALL for every one of them.
const ALL = "all";
// Picked for a notice, and removed by a colleague since.
const REMOVED = "(removed)";

interface NoticeFormValues {
  countryCodes?: string[];
  branchIds?: string[];
  departmentIds?: string[];
  severity: string;
  title: string;
  body?: string;
}

/** The audience a new post names: the countries, branches and departments chosen, each empty for "All". */
export function noticeAudience(v: Pick<NoticeFormValues, "countryCodes" | "branchIds" | "departmentIds">) {
  const chosen = (values?: string[]) => (values ?? []).filter((x) => x !== ALL);
  const audience = { countryCodes: chosen(v.countryCodes), branchIds: chosen(v.branchIds), departmentIds: chosen(v.departmentIds) };
  return { ...audience, forAll: !audience.countryCodes.length && !audience.branchIds.length && !audience.departmentIds.length };
}

/**
 * Whom a new post is sent to: the company when every field is "All" - the server refuses an audience with
 * nothing chosen, which once turned into a company notice unasked (review of system-23) - else the audience.
 */
export function noticeTarget(v: Pick<NoticeFormValues, "countryCodes" | "branchIds" | "departmentIds">) {
  const { forAll, ...audience } = noticeAudience(v);
  return forAll ? { scope: "company" as const } : { scope: "audience" as const, ...audience };
}

/**
 * Whether the dialog holds anything that is not stored yet, so closing it would lose it: a text, a priority or
 * a document other than it was opened with (or last saved), or an audience picked.
 */
export function noticeUnsaved(v: Partial<NoticeFormValues>, stored: Partial<NoticeFormValues>, documentsChanged: boolean): boolean {
  const changed = (key: "title" | "body" | "severity") => (v[key] ?? "").trim() !== (stored[key] ?? "").trim();
  return documentsChanged || changed("title") || changed("body") || changed("severity") || !!(v.countryCodes?.length || v.branchIds?.length || v.departmentIds?.length);
}

/** What an edit sends: only what differs from what is stored, so it never puts back a text a colleague has changed. */
export function changedFields(v: Pick<NoticeFormValues, "severity" | "title" | "body">, stored: Partial<NoticeFormValues>): UpdateAnnouncementInput {
  const changes: UpdateAnnouncementInput = {};
  for (const key of ["severity", "title", "body"] as const) if ((v[key] ?? "").trim() !== (stored[key] ?? "").trim()) changes[key] = v[key] ?? "";
  return changes;
}

/**
 * The text a post sent again is judged against. The server may hold that of any earlier try whose answer was lost
 * (`sent`), so a field counts as changed by the author when it differs from one of them.
 */
export function sentBefore(v: NoticeText, sent: readonly NoticeText[]): NoticeText {
  const before = { severity: v.severity, title: v.title, body: v.body };
  for (const text of sent) for (const key of ["severity", "title", "body"] as const) if (key in changedFields(v, text)) before[key] = text[key];
  return before;
}

/**
 * Brings a notice an earlier try stored to the text as it is now. Only what the author changed since is sent, as an
 * edit of the version posted (`postedAs`): the server refuses it once a colleague changed the notice. Returns the
 * version the author has seen, which the next save is made over.
 */
export async function finishPost(
  v: NoticeText,
  sent: readonly NoticeText[],
  postedAs: string,
  save: (input: UpdateAnnouncementInput) => Promise<{ updatedAt: string }>,
): Promise<string> {
  const changes = changedFields(v, sentBefore(v, sent));
  const saveOver = async (seenUpdatedAt: string) => {
    // Sent with nothing changed too: a notice deleted meanwhile is refused. Its answer then names the version as it
    // is now, which the author may not have seen.
    const { updatedAt } = await save({ ...changes, seenUpdatedAt });
    return Object.keys(changes).length ? updatedAt : seenUpdatedAt;
  };
  try {
    return await saveOver(postedAs);
  } catch (err) {
    // Changed since by one of the author's own tries, not by a colleague: nothing of anybody else's is lost.
    const now = currentVersionOf(err);
    if (!now || !sent.some((text) => !Object.keys(changedFields(now, text)).length)) throw err;
    return saveOver(now.updatedAt);
  }
}

/** Whether a save failed without the server refusing it: it may be stored. */
export const answerLost = (err: unknown): boolean => !isAPIError(err) || err.status >= 500;

const priorityRank = (severity: string | undefined) => SEVERITIES.findIndex((s) => s.value === severity);
/** Whether the priority goes up (Info, Warning, Critical): those who have read it should then hear of it again. */
export const isRaised = (from: string | undefined, to: string | undefined): boolean => !!from && !!to && priorityRank(to) > priorityRank(from);

/** A text longer than the server takes is said, and never cut short on its own. */
const atMost = (max: number, label: string) => ({
  validator: (_: unknown, value?: string) => {
    const over = (value ?? "").length - max;
    return over > 0 ? Promise.reject(new Error(`${label} is ${over} character${over === 1 ? "" : "s"} too long (at most ${max})`)) : Promise.resolve();
  },
});
/** The count of characters, once the limit comes near. */
const counted = (max: number) => ({ max, show: ({ count }: { count: number }) => (count > max * 0.8 ? `${count} / ${max}` : "") });

/** A field's picks after a change: "All" picked clears the others, and one picked after "All" takes its place. */
export function allOrSome(next: string[] | undefined, prev: string[] | undefined): string[] {
  const picked = next ?? [];
  const added = picked.find((x) => !(prev ?? []).includes(x));
  if (added === ALL) return [ALL];
  return picked.length > 1 ? picked.filter((x) => x !== ALL) : picked;
}

// The priority pills: tinted like the pills on the board (slate, amber, red), with their icon. The
// chosen one is filled stronger and outlined in its own colour; keyboard focus is a ring in that colour too.
const SEVERITY_PILL: Record<string, { idle: string; chosen: string; icon: ReactNode }> = {
  info: { idle: "bg-slate-50 text-slate-600 focus-visible:ring-slate-500", chosen: "border-slate-500 bg-slate-100 text-slate-700 shadow-sm", icon: <InfoCircleFilled className="!text-slate-500" /> },
  warning: {
    idle: "bg-amber-50 text-amber-600 focus-visible:ring-amber-500",
    chosen: "border-amber-500 bg-amber-100 text-amber-700 shadow-sm",
    icon: (
      <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-amber-400">
        <span className="h-1 w-1 rounded-full bg-white" />
      </span>
    ),
  },
  critical: { idle: "bg-red-50 text-red-600 focus-visible:ring-red-500", chosen: "border-red-500 bg-red-100 text-red-700 shadow-sm", icon: <ExclamationCircleFilled className="!text-red-500" /> },
};

// Field labels: the app's small bold caps (LABEL_TEXT), a required one marked with a red asterisk after the name.
const fieldLabel = (text: string) => <span className={LABEL_TEXT}>{text}</span>;
const requiredMark = (label: ReactNode, { required }: { required: boolean }) => (
  <>
    {label}
    {required && <span className="ml-0.5 text-[11px] font-bold text-red-500">*</span>}
  </>
);

// A form control: antd's Form.Item supplies value and onChange. A radio group to assistive
// technology and the keyboard: one tab stop (the chosen pill), arrows move the choice.
function PriorityPills({ id, value, onChange, disabled }: { id?: string; value?: string; onChange?: (value: string) => void; disabled?: boolean }) {
  const pills = useRef<(HTMLButtonElement | null)[]>([]);
  const chosenIndex = Math.max(0, SEVERITIES.findIndex((s) => s.value === value));
  const move = (from: number, step: number) => {
    const next = (from + step + SEVERITIES.length) % SEVERITIES.length;
    const severity = SEVERITIES[next];
    if (severity) onChange?.(severity.value);
    pills.current[next]?.focus();
  };
  return (
    <div id={id} role="radiogroup" aria-label="Priority" className="flex flex-wrap gap-2">
      {SEVERITIES.map((s, i) => {
        const chosen = s.value === value;
        const pill = SEVERITY_PILL[s.value];
        return (
          <button
            key={s.value}
            ref={(el) => {
              pills.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={chosen}
            tabIndex={i === chosenIndex ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange?.(s.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                e.preventDefault();
                move(i, 1);
              } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                e.preventDefault();
                move(i, -1);
              }
            }}
            className={`inline-flex h-8 min-w-[92px] items-center gap-2 px-3.5 rounded-lg border text-[13px] cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60 ${pill?.idle ?? ""} ${
              chosen ? `font-semibold ${pill?.chosen ?? ""}` : "font-medium border-transparent opacity-70 hover:opacity-100"
            }`}
          >
            {pill?.icon}
            {s.label}
          </button>
        );
      })}
    </div>
  );
}

interface DocumentRowProps {
  fileName: string;
  fileType: string;
  fileSize: number;
  /** Sent already, by a save that did not get all of them through. */
  uploaded?: boolean;
  disabled: boolean;
  onRemove: () => void;
}

function DocumentRow({ fileName, fileType, fileSize, uploaded, disabled, onRemove }: DocumentRowProps) {
  return (
    <li className="flex items-center gap-3 rounded-lg bg-slate-50 px-3 py-2">
      <span className="shrink-0 text-[20px] leading-none">{fileIcon(fileName, fileType)}</span>
      <span className="min-w-0 flex-1">
        <span title={fileName} className="block truncate text-[13px] font-medium text-slate-900">
          {fileName}
        </span>
        <span className={`block ${HINT}`}>
          {formatFileSize(fileSize)}
          {uploaded && " · Uploaded"}
        </span>
      </span>
      <Button type="text" size="small" icon={<CloseOutlined />} aria-label={`Remove ${fileName}`} disabled={disabled} onClick={onRemove} />
    </li>
  );
}

export function NoticePostModal({ target, onClose, onCreate, onUpdate, onAddAttachment, onRemoveAttachment, whyNotShown }: NoticePostModalProps) {
  const toast = useToast();
  const { user } = useAuth();
  const { departments, isLoading: departmentsLoading } = useDepartments();
  const { branches, isLoading: branchesLoading, error: branchesError } = useBranches();
  const { countries, isLoading: countriesLoading } = useCountries();
  const { users, loaded: usersLoaded } = useUsers();
  const readAudienceAgain = useReadAudienceAgain();
  // "No colleague is in this audience" is judged by lists that may be minutes old: read again for a new post.
  const posting = target === "new";
  useEffect(() => {
    if (posting) readAudienceAgain();
  }, [posting, readAudienceAgain]);
  const [form] = Form.useForm<NoticeFormValues>();
  const [saving, setSaving] = useState(false);
  // Blocks a second click that lands before the button has re-rendered as busy.
  const submitting = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // Documents picked in this dialog, uploaded on save; and stored ones marked for removal.
  const [newFiles, setNewFiles] = useState<File[]>([]);
  // A key per picked file (the same file can be picked twice, so not its name).
  const fileKeys = useRef(new WeakMap<File, string>());
  const fileKey = (f: File) => {
    let key = fileKeys.current.get(f);
    if (!key) fileKeys.current.set(f, (key = `file-${Math.random().toString(36).slice(2)}`));
    return key;
  };
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  // A new post that saved but whose documents did not: a retry must not post it twice.
  const [createdId, setCreatedId] = useState<string | null>(null);
  const removedDone = useRef(new Set<string>());
  // Documents that got through although others did not: listed on, so nobody adds them a second time.
  const [uploaded, setUploaded] = useState<AnnouncementAttachment[]>([]);
  // The key a new post is sent with, kept for a retry: when only the answer of the first try was lost, the
  // server gives back the notice it stored instead of posting it twice. Another audience is another notice.
  // `sent`: the text of each try so far, one of which that notice was stored with.
  const attempt = useRef<{ postKey?: string; audience: string; sent: NoticeText[] } | null>(null);
  // A new post whose last word from the server never came: it may be on the board all the same.
  const [maybePosted, setMaybePosted] = useState(false);
  // Whether everyone is to read an edited notice again; null until the author says, it then goes by the priority.
  const [readAgainChoice, setReadAgainChoice] = useState<boolean | null>(null);
  // Branches taken out of the field because a country was picked they are not in.
  const [droppedBranches, setDroppedBranches] = useState<string[]>([]);
  const [dragOver, setDragOver] = useState(false);
  // Whom a new post went to, shown once its audience can no longer be changed.
  const [createdFor, setCreatedFor] = useState<string | null>(null);
  // A new post to everyone waits for a yes, asked at Post: asked the moment the last "All" was
  // picked, it came before anything was written (user council M11).
  const [confirmAll, setConfirmAll] = useState(false);
  // The same for one that would reach no colleague, and before what was written is thrown away.
  const [confirmNobody, setConfirmNobody] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  // The dialog is mounted anew for every opening (an antd form instance would otherwise
  // carry the previous opening's values over), so what it was opened with is fixed here;
  // `target` going null afterwards only closes it, without the content changing on the way out.
  const [opened] = useState(target);
  const editing = opened && opened !== "new" ? opened.post : null;

  const initialValues: Partial<NoticeFormValues> = editing
    ? { severity: editing.severity, title: editing.title, body: editing.body }
    : {
        severity: "info",
        title: "",
        body: "",
      };

  // What the notice holds on the server, once a save went through without all of its documents, or once the
  // author has seen a colleague's version of it.
  const [saved, setSaved] = useState<Partial<NoticeFormValues> | null>(null);

  // The version of the notice this dialog works from: a colleague's change since then stops the save.
  const version = useRef(editing?.updatedAt);
  // A colleague's version the last save was refused over, with the server's words, shown until the author keeps
  // their own text over it or takes it. Save waits for that choice.
  const [conflict, setConflict] = useState<{ current: NoticeVersion; message: string } | null>(null);
  // Either way the next save is made over that version, which the author has now seen: never over one unseen. Keep
  // mine keeps only what the author changed since the dialog opened (or last stood), and takes theirs for the rest.
  const resolve = (choice: "mine" | "theirs") => {
    if (!conflict) return;
    const next = resolveConflict(choice, conflict.current, { base: saved ?? initialValues, form: form.getFieldsValue(["severity", "title", "body"]) });
    version.current = next.version;
    setSaved(next.stored);
    form.setFieldsValue(next.form);
    setConflict(null);
  };

  const keptAttachments = [...(editing?.attachments ?? []), ...uploaded].filter((a) => !removedIds.includes(a.id));

  const hasDocuments = keptAttachments.length + newFiles.length > 0;
  const documentsChanged = newFiles.length > 0 || removedIds.some((id) => !removedDone.current.has(id));

  const values = Form.useWatch((all) => all as Partial<NoticeFormValues>, form);
  const readAgain = !!editing && (readAgainChoice ?? isRaised((saved ?? initialValues).severity, values?.severity));
  const unsaved = !!target && !!values && (noticeUnsaved(values, saved ?? initialValues, documentsChanged) || (!!editing && readAgainChoice === true));
  // Reloading or leaving the page asks too.
  useUnsavedGuard(unsaved, "notice");

  // Nothing may change under a running save: it works from what was in the dialog when it started.
  // Cancel, Esc and a click beside the dialog ask first when something written would be lost.
  const handleClose = () => {
    if (saving) return;
    if (unsaved) setConfirmDiscard(true);
    else onClose();
  };

  // Picked files wait here; they are uploaded together with the notice.
  const addFiles = (picked: File[], folders?: string[]) => {
    const { files: taken, refused } = checkFiles(picked, folders);
    // One message for all of them.
    if (refused.length) toast.error(`Not added: ${refused.join("; ")}`);
    if (taken.length) setNewFiles((files) => [...files, ...taken]);
  };
  // A file may be dropped anywhere on the page while the dialog is open: beside the button the browser would
  // open it in place of the app, and what was written would be gone.
  const dropped = useRef<(data: DataTransfer) => void>(() => {});
  useEffect(() => {
    dropped.current = (data) => {
      if (!saving) addFiles([...data.files], droppedFolders(data));
    };
  });
  const isOpen = !!target;
  useEffect(() => {
    if (!isOpen) return;
    const holdsFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => {
      if (!holdsFiles(e)) return;
      e.preventDefault();
      setDragOver(true);
    };
    const leave = (e: DragEvent) => {
      // Out of the window, not from one element to the next.
      if (!e.relatedTarget) setDragOver(false);
    };
    const drop = (e: DragEvent) => {
      if (!holdsFiles(e)) return;
      e.preventDefault();
      setDragOver(false);
      dropped.current(e.dataTransfer!);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [isOpen]);

  // Whom the audience reaches; null while the lists it is judged by are not there, when nothing is said.
  const reachOf = (v: Pick<NoticeFormValues, "countryCodes" | "branchIds" | "departmentIds">) =>
    usersLoaded && !branchesLoading && !branchesError ? noticeReach(noticeAudience(v), user?.id, users, branches) : null;

  // Removes and uploads the documents; one that fails never stops the others. What failed and why, in words, or null.
  const saveDocuments = async (id: string): Promise<string | null> => {
    const notRemoved: string[] = [];
    const notAdded: string[] = [];
    await Promise.all(
      removedIds
        .filter((attachmentId) => !removedDone.current.has(attachmentId))
        .map(async (attachmentId) => {
          try {
            await onRemoveAttachment(attachmentId);
          } catch (err) {
            // Already gone (removed in another tab, say) is what was wanted; anything else is a failure.
            if ((err as { status?: number }).status !== 404) {
              const name = [...(editing?.attachments ?? []), ...uploaded].find((a) => a.id === attachmentId)?.fileName ?? "a document";
              notRemoved.push(`${name} (${apiErrorMessage(err)})`);
              return;
            }
          }
          removedDone.current.add(attachmentId);
        }),
    );
    // One at a time: each document is its own request with its own size limit; uploaded
    // ones leave the queue so a retry only sends what is still missing.
    for (const file of newFiles) {
      try {
        const { attachment } = await onAddAttachment({ id, file });
        setUploaded((done) => [...done, attachment]);
        setNewFiles((files) => files.filter((f) => f !== file));
      } catch (err) {
        notAdded.push(`${file.name} (${err instanceof FileUnreadableError ? err.message : apiErrorMessage(err)})`);
      }
    }
    if (!notRemoved.length && !notAdded.length) return null;
    return [
      notRemoved.length && `Could not remove: ${notRemoved.join(", ")}. Press Save to try again.`,
      notAdded.length && `Could not add: ${notAdded.join(", ")}. Press Save to try again, or take ${notAdded.length === 1 ? "it" : "them"} off the list.`,
    ]
      .filter(Boolean)
      .join(" ");
  };

  // `audienceConfirmed`: the yes to "Send to all?" or "Post to nobody?" is given.
  const handleSubmit = async (audienceConfirmed = false) => {
    if (submitting.current) return;
    submitting.current = true;
    let v: NoticeFormValues;
    try {
      v = await form.validateFields();
    } catch {
      // The form marks the fields that need attention.
      submitting.current = false;
      return;
    }
    if (!audienceConfirmed && !(editing?.id ?? createdId) && noticeAudience(v).forAll) {
      submitting.current = false;
      setConfirmAll(true);
      return;
    }
    if (!audienceConfirmed && !(editing?.id ?? createdId) && reachOf(v)?.nobody) {
      submitting.current = false;
      setConfirmNobody(true);
      return;
    }
    setSaving(true);
    // Whether the notice itself is stored, so a failure can say what is still missing.
    let noticeSaved = false;
    try {
      let id = editing?.id ?? createdId;
      if (id) {
        // Also a retry after the notice was posted without its documents: send what the form says now.
        const changes = changedFields(v, saved ?? initialValues);
        if (Object.keys(changes).length || readAgain) {
          version.current = (await onUpdate({ id, input: { ...changes, readAgain, seenUpdatedAt: version.current } })).updatedAt;
        }
      } else {
        const audience = JSON.stringify(noticeTarget(v));
        const again = attempt.current?.audience === audience;
        // A page opened over plain http (a phone on the office network) has no randomUUID: it posts without a key.
        const { postKey, sent } = (attempt.current = again ? attempt.current! : { postKey: "randomUUID" in crypto ? crypto.randomUUID() : undefined, audience, sent: [] });
        const text = { severity: v.severity, title: v.title, body: v.body ?? "" };
        const tried = [...sent];
        sent.push(text);
        const created = await onCreate({ ...noticeTarget(v), ...text, postKey });
        id = created.id;
        const posted = (seen: string) => {
          version.current = seen;
          setCreatedId(created.id);
          // Worded by the server, the same as the post will show on the board.
          setCreatedFor(created.target);
        };
        try {
          // It may be the one an earlier try stored, with the text as it was then.
          posted(tried.length ? await finishPost(text, tried, created.updatedAt, (input) => onUpdate({ id: created.id, input })) : created.updatedAt);
        } catch (err) {
          // Shown beside what was typed, below. After any other failure the next Post is a try like this one: the
          // notice may hold either text, or be deleted.
          if (currentVersionOf(err)) {
            posted(created.updatedAt);
            setSaved(sentBefore(text, tried));
          }
          throw err;
        }
      }
      noticeSaved = true;
      setSaved({ severity: v.severity, title: v.title, body: v.body });
      setReadAgainChoice(null);
      const failed = await saveDocuments(id);
      if (failed) {
        toast.error(`The notice is ${editing ? "saved" : "posted"}, but not all of its documents. ${failed}`);
        return;
      }
      toast.success(`${editing ? "Notice updated" : "Notice posted"}${whyNotShown(id)}`);
      onClose();
    } catch (err) {
      // A colleague changed it meanwhile: what was typed stays, and their version is shown beside it.
      const current = currentVersionOf(err);
      if (current) setConflict({ current, message: apiErrorMessage(err) });
      else toast.error(noticeSaved ? `The notice is saved, but something went wrong after that: ${apiErrorMessage(err)}` : `Failed to save the notice: ${apiErrorMessage(err)}`);
      // It may be refused for a unit a colleague has just removed: no longer offered, and marked where it was picked.
      if (!noticeSaved) readAudienceAgain();
      if (!noticeSaved && !locked && answerLost(err)) setMaybePosted(true);
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  // Whom the notice is for is fixed once it exists, so it is shown, not offered.
  const locked = !!editing || !!createdId;
  const lockedLabel = editing ? editing.target : createdFor;

  // Chosen countries narrow the branches to the ones in them.
  const pickedCountries = Form.useWatch("countryCodes", form);
  const pickedBranches = Form.useWatch("branchIds", form);
  const pickedDepartments = Form.useWatch("departmentIds", form);
  const countryCodes = (pickedCountries ?? []).filter((c: string) => c !== ALL);
  const withAll = (allLabel: string, options: { value: string; label: string }[]) => [{ value: ALL, label: allLabel }, ...options];

  // Said under the fields once all three are chosen, never a stop.
  const reach =
    pickedCountries?.length && pickedBranches?.length && pickedDepartments?.length
      ? reachOf({ countryCodes: pickedCountries, branchIds: pickedBranches, departmentIds: pickedDepartments })
      : null;
  const listedName = (key: string) =>
    countries.find((c) => c.code === key)?.name ?? branches.find((b) => b.id === key)?.name ?? departments.find((d) => d.id === key)?.name;
  const unitName = (key: string) => listedName(key) ?? REMOVED;
  const reachWarning = !reach
    ? null
    : reach.nobody
      ? "No colleague is in this audience."
      : reach.empty.length
        ? `No colleague in this audience is in ${reach.empty.map(unitName).join(", ")}.`
        : null;

  const handleValuesChange = (changed: Partial<NoticeFormValues>, all: NoticeFormValues) => {
    // A branch in none of the countries no longer fits. Judged on the countries just picked: `countryCodes`
    // is still the previous render's.
    if (changed.countryCodes) {
      const countries = changed.countryCodes.filter((c) => c !== ALL);
      const branchIds = (all.branchIds ?? []).filter((b) => b !== ALL);
      const kept = branchesInCountries(branches, branchIds, countries);
      if (kept.length !== branchIds.length) form.setFieldValue("branchIds", kept);
      setDroppedBranches(branchIds.filter((id) => !kept.includes(id)).map(unitName));
    } else if (changed.branchIds) setDroppedBranches([]);
  };
  const branchesLabel = countryCodes.length ? "All branches in these countries" : "All branches";
  // The name of what is picked; one no longer in the list is said to be removed.
  const pickedName = (allLabel: string) => (key: string) => (key === ALL ? allLabel : unitName(key));

  return (
    <Modal
      open={!!target}
      onCancel={(e) => {
        if (!isSecondClick(e)) handleClose();
      }}
      closable={!saving}
      maskClosable={!saving}
      keyboard={!saving}
      title={editing ? "Edit Notice" : "Post a Notice"}
      // The drop zone for documents sits beside the buttons; picked documents are listed above it.
      footer={
        <div className="-mx-6 px-6 pt-4 border-t border-slate-200 flex items-center justify-between gap-4">
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              addFiles([...(e.target.files ?? [])]);
              // Reset so the same file can be picked again after being removed.
              e.target.value = "";
            }}
          />
          <button
            type="button"
            disabled={saving}
            onClick={() => fileInput.current?.click()}
            className={`flex min-w-0 max-w-[320px] flex-1 items-center gap-3 rounded-lg border border-dashed px-3 py-2.5 text-left cursor-pointer transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
              dragOver ? "border-indigo-400 bg-indigo-50" : "border-slate-300 bg-white hover:border-indigo-400 hover:bg-slate-50"
            }`}
          >
            <PaperClipOutlined className="shrink-0 !text-[20px] !text-slate-500" />
            <span className="min-w-0">
              <span className="block text-[13px] font-medium text-slate-900">Add documents</span>
              <span className={`block ${HINT}`}>PDF, DOC, XLS, PNG and more · Max 10 MB each</span>
            </span>
          </button>
          <div className="flex shrink-0 gap-2">
            <Button disabled={saving} onClick={handleClose}>
              Cancel
            </Button>
            <Button type="primary" loading={saving} disabled={!!conflict} onClick={() => void handleSubmit()}>
              {locked ? "Save" : "Post"}
            </Button>
          </div>
        </div>
      }
      width={600}
      destroyOnHidden
    >
      {conflict && (
        <Alert
          type="warning"
          showIcon
          className="mt-2 mb-2"
          message={conflict.message}
          description={
            <div className="mt-1">
              <div className={`[overflow-wrap:anywhere] ${HINT}`}>{versionNote(conflict.current)}</div>
              <div className="mt-2 flex items-start gap-2">
                <NoticeSeverityTag severity={conflict.current.severity} />
                <span className="min-w-0 flex-1 self-center text-[13px] font-semibold text-slate-900 [overflow-wrap:anywhere]">{conflict.current.title}</span>
              </div>
              <p className="mt-1.5 mb-0 max-h-40 overflow-y-auto text-[13px] leading-relaxed text-slate-700 whitespace-pre-wrap [overflow-wrap:anywhere]">
                {conflict.current.body || <span className="text-slate-400">No further details.</span>}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="small" disabled={saving} onClick={() => resolve("mine")}>
                  Keep mine
                </Button>
                <Button size="small" disabled={saving} onClick={() => resolve("theirs")}>
                  Take theirs
                </Button>
              </div>
              <div className={`mt-1.5 ${HINT}`}>Keep mine keeps what you changed and takes their text for the rest. Take theirs puts their text in place of yours.</div>
            </div>
          }
        />
      )}
      <Form form={form} layout="vertical" requiredMark={requiredMark} className="pt-2" preserve={false} initialValues={initialValues} disabled={saving} onValuesChange={handleValuesChange}>
        {locked ? (
          <Form.Item label={fieldLabel("For")} className="!mb-4">
            <div className="flex items-center gap-2 min-h-8 px-3 py-1.5 rounded-lg bg-slate-100 text-[13px] text-slate-700">
              <TeamOutlined className="text-slate-500" />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{lockedLabel}</span>
              <LockOutlined className="!text-slate-400" title="Whom the notice is for cannot be changed" />
            </div>
          </Form.Item>
        ) : (
          // Only the people matching all three see the notice, through any one of the entries picked in each;
          // "All" leaves that one open. Under each other on a phone, where a third of the width shows nothing.
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-3 border-b border-slate-200 mb-4">
            <Form.Item
              name="countryCodes"
              label={fieldLabel("Country")}
              className="!mb-4"
              normalize={allOrSome}
              rules={[{ required: true, type: "array", min: 1, message: "Choose countries, or All" }]}
            >
              <UnitsSelect
                // The fields are a third of the dialog wide; the list may be wider than its field.
                popupMatchSelectWidth={false}
                placeholder="Choose countries"
                loading={countriesLoading}
                nameOf={pickedName("All countries")}
                options={withAll("All countries", countries.map((c) => ({ value: c.code, label: c.name })))}
              />
            </Form.Item>
            <Form.Item
              name="branchIds"
              label={fieldLabel("Branch")}
              className="!mb-4"
              normalize={allOrSome}
              rules={[{ required: true, type: "array", min: 1, message: "Choose branches, or All" }]}
            >
              <UnitsSelect
                popupMatchSelectWidth={false}
                placeholder="Choose branches"
                loading={branchesLoading}
                nameOf={pickedName(branchesLabel)}
                options={withAll(branchesLabel, branchOptions(branches, countryCodes))}
              />
            </Form.Item>
            <Form.Item
              name="departmentIds"
              label={fieldLabel("Department")}
              className="!mb-4"
              normalize={allOrSome}
              rules={[{ required: true, type: "array", min: 1, message: "Choose departments, or All" }]}
            >
              <UnitsSelect
                popupMatchSelectWidth={false}
                placeholder="Choose departments"
                loading={departmentsLoading}
                nameOf={pickedName("All departments")}
                options={withAll("All departments", departments.map((d) => ({ value: d.id, label: d.name })))}
              />
            </Form.Item>
            <OrgUnitsLoadFailed className="col-span-full mb-4" />
            {droppedBranches.length > 0 && (
              <p role="status" className="col-span-full mt-0 mb-4 text-[13px] font-medium text-amber-700">
                Taken out of Branch, as not in the countries chosen: {droppedBranches.join(", ")}.
              </p>
            )}
            {reachWarning && (
              <p role="status" className="col-span-full mt-0 mb-4 text-[13px] font-medium text-amber-700">
                {reachWarning}
              </p>
            )}
          </div>
        )}
        <Form.Item name="severity" label={fieldLabel("Priority")} className="!mb-4">
          <PriorityPills disabled={saving} />
        </Form.Item>
        <Form.Item name="title" label={fieldLabel("Title")} className="!mb-4" rules={[{ required: true, whitespace: true, message: "Title is required" }, atMost(MAX_TITLE, "The title")]}>
          <Input placeholder="e.g. Port congestion in Hamburg" count={counted(MAX_TITLE)} />
        </Form.Item>
        <Form.Item name="body" label={fieldLabel("Details")} className="!mb-4" rules={[atMost(MAX_BODY, "The text")]}>
          <Input.TextArea autoSize={{ minRows: 3, maxRows: 10 }} placeholder="Everything people need to know." count={counted(MAX_BODY)} />
        </Form.Item>
        {editing && (
          <div className="mb-4">
            <Checkbox checked={readAgain} disabled={saving} onChange={(e) => setReadAgainChoice(e.target.checked)}>
              Ask everyone to read it again
            </Checkbox>
            <span className={`block pl-6 ${HINT}`}>It becomes unread for all and the bell tells of it anew. Without this, those who have read it hear nothing of the change.</span>
          </div>
        )}
        {/* Documents wait here and are uploaded together with the notice. */}
        {hasDocuments && (
          <ul className="mb-4 mt-0 p-0 list-none flex flex-col gap-1.5">
            {keptAttachments.map((a) => (
              <DocumentRow
                key={a.id}
                fileName={a.fileName}
                fileType={a.fileType}
                fileSize={a.fileSize}
                uploaded={uploaded.includes(a)}
                disabled={saving}
                onRemove={() => setRemovedIds((ids) => [...ids, a.id])}
              />
            ))}
            {newFiles.map((f) => (
              <DocumentRow
                key={fileKey(f)}
                fileName={f.name}
                fileType={f.type}
                fileSize={f.size}
                disabled={saving}
                onRemove={() => setNewFiles((files) => files.filter((x) => x !== f))}
              />
            ))}
          </ul>
        )}
      </Form>
      <ConfirmModal
        open={confirmAll}
        title="Send to all?"
        description="The notice will be shown to all."
        confirmLabel="Post"
        onConfirm={() => {
          setConfirmAll(false);
          void handleSubmit(true);
        }}
        // Not confirmed: nothing is posted, and the dialog stays as it was written.
        onClose={() => setConfirmAll(false)}
      />
      <ConfirmModal
        open={confirmNobody}
        title="Post to nobody?"
        description="No colleague is in the countries, branches and departments chosen, so nobody will be told of the notice."
        confirmLabel="Post anyway"
        onConfirm={() => {
          setConfirmNobody(false);
          void handleSubmit(true);
        }}
        onClose={() => setConfirmNobody(false)}
      />
      <ConfirmModal
        open={confirmDiscard}
        title={locked ? "Discard your changes?" : "Discard this notice?"}
        description={
          locked
            ? "What you changed since the last save will be lost."
            : `${maybePosted ? "The server gave no answer, so it may have been posted all the same: look at the board." : "It has not been posted."} What you wrote and chose will be lost.`
        }
        confirmLabel="Discard"
        cancelLabel="Keep writing"
        danger
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
        onClose={() => setConfirmDiscard(false)}
      />
    </Modal>
  );
}
