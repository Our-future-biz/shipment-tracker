import { describe, expect, it } from "vitest";
import { APIError, ErrCode } from "@/lib/api";
import { formatNoticeTime } from "@/lib/date";
import { currentVersionOf, resolveConflict, versionNote, type NoticeVersion } from "./noticeConflict";

const theirs: NoticeVersion = {
  severity: "warning",
  title: "Port open",
  body: "From Tuesday",
  updatedAt: "2026-12-01T11:00:00.456Z",
  editedAt: "2026-12-01T11:00:00.450Z",
  editedByName: "Eva Nováková",
};
const refusal = (details: unknown, code = ErrCode.FailedPrecondition) => new APIError(400, { code, message: "The notice was changed after you opened it here", details } as never);

describe("a save refused as a colleague changed the notice meanwhile", () => {
  it("brings the notice as it is now", () => {
    expect(currentVersionOf(refusal({ current: theirs }))).toEqual(theirs);
    expect(currentVersionOf(refusal({ current: { ...theirs, editedAt: null, editedByName: null } }))).toMatchObject({ editedAt: null, editedByName: null });
  });

  it("is told from any other failure, and from details it can't read", () => {
    expect(currentVersionOf(refusal({ current: theirs }, ErrCode.NotFound))).toBeNull();
    expect(currentVersionOf(refusal(null))).toBeNull();
    expect(currentVersionOf(refusal({ current: "Port open" }))).toBeNull();
    expect(currentVersionOf(refusal({ current: { ...theirs, title: 7 } }))).toBeNull();
    expect(currentVersionOf(refusal({ current: { ...theirs, updatedAt: undefined } }))).toBeNull();
    expect(currentVersionOf(new TypeError("Failed to fetch"))).toBeNull();
  });

  it("says who changed it and when, as the board does; nobody for one only asked to be read again", () => {
    expect(versionNote(theirs)).toBe(`Edited ${formatNoticeTime(theirs.editedAt!)} by Eva Nováková`);
    expect(versionNote({ ...theirs, editedAt: null, editedByName: null })).toBe(`Changed ${formatNoticeTime(theirs.updatedAt)}`);
  });
});

describe("resolving it in the dialog", () => {
  // What the dialog opened with; the colleague then changed the priority and the text.
  const opened = { severity: "info", title: "Port closed", body: "Until Monday" };

  it("keeps the title the author changed and takes the text the colleague changed: Save sends only the title", () => {
    const kept = resolveConflict("mine", theirs, { base: opened, form: { ...opened, title: "Port shut" } });
    expect(kept.form).toEqual({ severity: "warning", title: "Port shut", body: "From Tuesday" });
    expect(kept.version).toBe(theirs.updatedAt);
    expect(kept.stored).toEqual({ severity: "warning", title: "Port open", body: "From Tuesday" });
    // What a save sends: the fields the form holds otherwise than the version stored.
    const sent = (Object.keys(kept.form) as (keyof typeof kept.form)[]).filter((key) => kept.form[key].trim() !== kept.stored[key].trim());
    expect(sent).toEqual(["title"]);
  });

  it("keeps the author's text of a field both changed: that is what Keep mine says, and theirs was shown", () => {
    const kept = resolveConflict("mine", theirs, { base: opened, form: { ...opened, title: "Port shut until noon" } });
    expect(kept.form).toEqual({ severity: "warning", title: "Port shut until noon", body: "From Tuesday" });
  });

  it("takes for the rest the colleague's text when the author changed nothing, or only spaces", () => {
    expect(resolveConflict("mine", theirs, { base: opened, form: { ...opened, title: " Port closed " } }).form).toEqual(resolveConflict("theirs", theirs, { base: opened, form: opened }).form);
  });

  it("judges against the last version the dialog stood on, so a third change of another field is taken too", () => {
    const second = { ...theirs, body: "From Wednesday", updatedAt: "2026-12-01T12:00:00.000Z" };
    const first = resolveConflict("mine", theirs, { base: opened, form: { ...opened, title: "Port shut" } });
    const again = resolveConflict("mine", second, { base: first.stored, form: first.form });
    expect(again).toMatchObject({ version: second.updatedAt, form: { severity: "warning", title: "Port shut", body: "From Wednesday" } });
  });

  it("taking theirs puts the colleague's text and priority in the form, with nothing left to save", () => {
    const taken = resolveConflict("theirs", theirs, { base: opened, form: { ...opened, title: "Port shut" } });
    expect(taken).toMatchObject({ version: theirs.updatedAt, form: { severity: "warning", title: "Port open", body: "From Tuesday" } });
    expect(taken.form).toEqual(taken.stored);
  });
});
