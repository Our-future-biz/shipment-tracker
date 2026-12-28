import { ErrCode, isAPIError } from "@/lib/api";
import { formatNoticeTime } from "@/lib/date";

/** A notice's text and priority, as the edit dialog holds them. */
export interface NoticeText {
  severity: string;
  title: string;
  body: string;
}

/** The notice as a colleague left it, sent with the refusal of a save made over an older version. */
export interface NoticeVersion extends NoticeText {
  updatedAt: string;
  editedAt: string | null;
  editedByName: string | null;
}

const isText = (x: unknown): x is string => typeof x === "string";
const isTextOrNull = (x: unknown): x is string | null => x === null || typeof x === "string";

/** The notice as it is now, when the save was refused as it was changed meanwhile; null for any other failure. */
export function currentVersionOf(err: unknown): NoticeVersion | null {
  if (!isAPIError(err) || err.code !== ErrCode.FailedPrecondition) return null;
  const now: unknown = err.details?.current;
  if (!now || typeof now !== "object") return null;
  const { severity, title, body, updatedAt, editedAt, editedByName } = now as Record<string, unknown>;
  if (!isText(severity) || !isText(title) || !isText(body) || !isText(updatedAt) || !isTextOrNull(editedAt) || !isTextOrNull(editedByName)) return null;
  return { severity, title, body, updatedAt, editedAt, editedByName };
}

/** Who changed the notice last and when, as the board says it. A notice only asked to be read again names nobody. */
export function versionNote(v: NoticeVersion): string {
  return v.editedAt && v.editedByName ? `Edited ${formatNoticeTime(v.editedAt)} by ${v.editedByName}` : `Changed ${formatNoticeTime(v.updatedAt)}`;
}

// The fields an edit saves; whom the notice is for is fixed once it exists.
const TEXT_FIELDS = ["severity", "title", "body"] as const;
// Spaces around a text are no change, as an edit sends it (changedFields).
const same = (a: string | undefined, b: string | undefined) => (a ?? "").trim() === (b ?? "").trim();

/**
 * The dialog once the author has seen the colleague's version. "theirs": the form takes it whole. "mine": a field
 * the author changed since `base` (what the dialog opened with, or last stood on) keeps their text, also where the
 * colleague changed it too; a field they left as it was takes the colleague's, so Save sends only the author's
 * changes and never puts back the opening text over a colleague's change of another field. Either way the next
 * save is made over that version (`version`) and judged against it (`stored`); `form` is what the form then holds.
 */
export function resolveConflict(
  choice: "mine" | "theirs",
  current: NoticeVersion,
  dialog: { base: Partial<NoticeText>; form: Partial<NoticeText> },
): { version: string; stored: NoticeText; form: NoticeText } {
  const stored: NoticeText = { severity: current.severity, title: current.title, body: current.body };
  const form = { ...stored };
  if (choice === "mine") {
    for (const key of TEXT_FIELDS) if (!same(dialog.form[key], dialog.base[key])) form[key] = dialog.form[key] ?? "";
  }
  return { version: current.updatedAt, stored, form };
}
