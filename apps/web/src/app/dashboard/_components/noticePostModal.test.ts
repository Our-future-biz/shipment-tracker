import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { APIError, ErrCode } from "@/lib/api";
import { allOrSome, answerLost, changedFields, isRaised, noticeAudience, noticeTarget, noticeUnsaved } from "./NoticePostModal";
import { resolveConflict } from "../_lib/noticeConflict";

const source = readFileSync(join(__dirname, "NoticePostModal.tsx"), "utf8");

describe("a notice to everyone (user council M11)", () => {
  it("is for all when no country, branch or department is chosen ('All' in each)", () => {
    expect(noticeAudience({ countryCodes: ["all"], branchIds: ["all"], departmentIds: ["all"] })).toEqual({
      countryCodes: [],
      branchIds: [],
      departmentIds: [],
      forAll: true,
    });
    expect(noticeAudience({ countryCodes: ["CZ"], branchIds: ["all"], departmentIds: ["all"] })).toMatchObject({ countryCodes: ["CZ"], forAll: false });
  });

  it("asks 'Send to all?' at Post, not the moment the last 'All' is picked", () => {
    // The question is opened by the save, and picking an audience no longer opens it.
    expect(source).toMatch(/noticeAudience\(v\)\.forAll\) \{\s*submitting\.current = false;\s*setConfirmAll\(true\)/);
    const onValuesChange = source.slice(source.indexOf("const handleValuesChange"), source.indexOf("return (", source.indexOf("const handleValuesChange")));
    expect(onValuesChange).not.toMatch(/setConfirmAll/);
    // Its yes posts the notice; the Post button doesn't pass its click event as that yes.
    expect(source).toMatch(/void handleSubmit\(true\)/);
    expect(source).toMatch(/onClick=\{\(\) => void handleSubmit\(\)\}/);
  });
});

describe("several countries, branches and departments (owner's answer 22 Nov)", () => {
  it("names every one picked", () => {
    expect(noticeAudience({ countryCodes: ["CZ", "DE"], branchIds: ["all"], departmentIds: ["fcl", "lcl"] })).toEqual({
      countryCodes: ["CZ", "DE"],
      branchIds: [],
      departmentIds: ["fcl", "lcl"],
      forAll: false,
    });
  });

  it("keeps 'All' on its own: picking it clears the others, picking one after it replaces it", () => {
    expect(allOrSome(["CZ", "DE", "all"], ["CZ", "DE"])).toEqual(["all"]);
    expect(allOrSome(["all", "CZ"], ["all"])).toEqual(["CZ"]);
    expect(allOrSome(["CZ", "DE"], ["CZ"])).toEqual(["CZ", "DE"]);
    expect(allOrSome([], ["CZ"])).toEqual([]);
  });
});

describe("whom a new notice is sent to (review of system-23)", () => {
  it("is the company when 'All' is chosen everywhere: the server refuses an audience with nothing chosen", () => {
    expect(noticeTarget({ countryCodes: ["all"], branchIds: ["all"], departmentIds: ["all"] })).toEqual({ scope: "company" });
  });

  it("is the audience chosen otherwise, its lists only, never the single fields of the pages from before", () => {
    const target = noticeTarget({ countryCodes: ["all"], branchIds: ["brno"], departmentIds: ["all"] });
    expect(target).toEqual({ scope: "audience", countryCodes: [], branchIds: ["brno"], departmentIds: [] });
    expect(target).not.toHaveProperty("branchId");
  });

  it("is what Post sends", () => {
    expect(source).toMatch(/onCreate\(\{ \.\.\.noticeTarget\(v\), \.\.\.text, postKey \}\)/);
  });
});

describe("closing the dialog with something written in it (OR30-0883)", () => {
  const blank = { severity: "info", title: "", body: "" };

  it("asks once a text, a priority, a document or an audience is there, not for spaces alone", () => {
    expect(noticeUnsaved({ ...blank, title: " " }, blank, false)).toBe(false);
    expect(noticeUnsaved({ ...blank, countryCodes: [] }, blank, false)).toBe(false);
    expect(noticeUnsaved({ ...blank, title: "Port closed" }, blank, false)).toBe(true);
    expect(noticeUnsaved({ ...blank, severity: "critical" }, blank, false)).toBe(true);
    expect(noticeUnsaved({ ...blank, departmentIds: ["fcl"] }, blank, false)).toBe(true);
    expect(noticeUnsaved(blank, blank, true)).toBe(true);
  });

  it("does not ask for a notice opened to edit and left as it is", () => {
    const stored = { severity: "warning", title: "Port closed", body: "Until Monday" };
    expect(noticeUnsaved({ ...stored }, stored, false)).toBe(false);
    expect(noticeUnsaved({ ...stored, body: "" }, stored, false)).toBe(true);
  });

  it("is what Cancel, Esc and a click beside the dialog go through", () => {
    expect(source).toMatch(/if \(!isSecondClick\(e\)\) handleClose\(\)/);
    expect(source).toMatch(/if \(unsaved\) setConfirmDiscard\(true\)/);
    // Reloading or leaving the page asks too (DA30, fault 5).
    expect(source).toMatch(/useUnsavedGuard\(unsaved, "notice"\)/);
  });
});

describe("a notice that would reach nobody (OR30-0880)", () => {
  it("is asked about at Post, never refused", () => {
    expect(source).toMatch(/reachOf\(v\)\?\.nobody\) \{\s*submitting\.current = false;\s*setConfirmNobody\(true\)/);
    expect(source).toMatch(/confirmLabel="Post anyway"/);
  });
});

describe("editing a notice (DA30, faults 9 and 10)", () => {
  const stored = { severity: "warning", title: "Port closed", body: "Until Monday" };

  it("sends only what was changed", () => {
    expect(changedFields({ ...stored }, stored)).toEqual({});
    expect(changedFields({ ...stored, body: "" }, stored)).toEqual({ body: "" });
    expect(changedFields({ ...stored, title: "Port closed ", severity: "info" }, stored)).toEqual({ severity: "info" });
  });

  it("offers to have it read again by itself when the priority goes up, not down", () => {
    expect(isRaised("info", "critical")).toBe(true);
    expect(isRaised("warning", "critical")).toBe(true);
    expect(isRaised("critical", "warning")).toBe(false);
    expect(isRaised("info", "info")).toBe(false);
    expect(isRaised(undefined, "critical")).toBe(false);
  });
});

describe("a post whose answer never came", () => {
  it("may be on the board, unlike one the server refused", () => {
    expect(answerLost(new TypeError("Failed to fetch"))).toBe(true);
    expect(answerLost(new APIError(502, { code: ErrCode.Unknown, message: "request failed" }))).toBe(true);
    expect(answerLost(new APIError(400, { code: ErrCode.InvalidArgument, message: "Choose the organization's own branches" }))).toBe(false);
  });
});

describe("a notice a colleague changed while it was open here (review of system-30)", () => {
  const opened = { severity: "info", title: "Port closed", body: "Until Monday" };
  const theirs = { severity: "info", title: "Port closed", body: "Until Friday", updatedAt: "2026-12-01T11:00:00.456Z", editedAt: "2026-12-01T11:00:00.450Z", editedByName: "Eva" };
  const typed = { ...opened, title: "Port shut" };

  it("kept, saves only what the author changed, over the version they have seen", () => {
    const next = resolveConflict("mine", theirs, { base: opened, form: typed });
    // The colleague's new text of a field the author left alone stays: it is not put back to the opening text.
    expect(changedFields(next.form, next.stored)).toEqual({ title: "Port shut" });
    expect(noticeUnsaved(next.form, next.stored, false)).toBe(true);
  });

  it("taken over, leaves nothing of the author's to save", () => {
    const next = resolveConflict("theirs", theirs, { base: opened, form: typed });
    expect(changedFields(next.form, next.stored)).toEqual({});
    expect(noticeUnsaved(next.form, next.stored, false)).toBe(false);
  });

  it("keeps what was typed, shows their version, and holds Save until the author chooses", () => {
    expect(source).toMatch(/if \(current\) setConflict\(\{ current, message: apiErrorMessage\(err\) \}\)/);
    expect(source).toMatch(/disabled=\{!!conflict\} onClick=\{\(\) => void handleSubmit\(\)\}/);
    // Either choice makes the next save one over the version shown, and drops the question.
    const resolve = source.slice(source.indexOf("const resolve = "), source.indexOf("};", source.indexOf("const resolve = ")));
    expect(resolve).toMatch(/resolveConflict\(choice, conflict\.current, \{ base: saved \?\? initialValues, form: form\.getFieldsValue\(\["severity", "title", "body"\]\) \}\)/);
    expect(resolve).toMatch(/version\.current = next\.version;\s*setSaved\(next\.stored\);\s*form\.setFieldsValue\(next\.form\);/);
    expect(resolve).toMatch(/setConflict\(null\)/);
    expect(source).toMatch(/resolve\("mine"\)/);
    expect(source).toMatch(/resolve\("theirs"\)/);
  });

  it("brings their version into view, and keeps the focus in the dialog before and after the choice (NEW-09-1, NEW-09-3)", () => {
    const shown = source.slice(source.indexOf("if (!conflict) return;\n    dialogTop"), source.indexOf("}, [conflict]);"));
    expect(shown).toContain('scrollIntoView({ block: "start" })');
    expect(shown).toContain("focus({ preventScroll: true })");
    const resolve = source.slice(source.indexOf("const resolve = "), source.indexOf("};", source.indexOf("const resolve = ")));
    expect(resolve).toMatch(/dialogTop\.current\?\.focus\(\{ preventScroll: true \}\);\s*setConflict\(null\)/);
    expect(source.indexOf("<div ref={dialogTop} tabIndex={-1}")).toBeLessThan(source.indexOf("{conflict && ("));
  });
});
