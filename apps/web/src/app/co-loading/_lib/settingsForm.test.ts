import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { startFrom } from "./meanwhile";
import { afterPartSave, partNowWords, partUnsaved, settingsForm, unsavedWords } from "./settingsForm";

describe("Co-Loading settings' dialog", () => {
  const stored: interfaces.CoLoadingSettings = { planningVolumePct: 85, changed: false, canEdit: true, checklistImport: ["Booking confirmed", "Seal checked"], checklistExport: ["VGM sent"], waitingFrom: null };
  const open = startFrom(settingsForm(stored));
  const typing = (more: object) => ({ ...open, form: { ...open.form, ...more } });

  it("shows the stored settings, and the starting figure before they are read", () => {
    expect(settingsForm(stored)).toEqual({ pct: 85, from: "", import: "Booking confirmed\nSeal checked", export: "VGM sent" });
    expect(settingsForm(null)).toEqual({ pct: 85, from: "", import: "", export: "" });
  });

  it("names the parts typed in and not saved; blank lines around a checklist are no change", () => {
    expect(unsavedWords(open)).toBe("");
    expect(partUnsaved(typing({ export: "VGM sent\n" }), "export")).toBe(false);
    expect(unsavedWords(typing({ from: "2026-12-01", import: "Booking confirmed" }))).toBe("the day the waiting lists count from, the import checklist");
    // An emptied share is typed too.
    expect(unsavedWords(typing({ pct: null }))).toBe("the planning share");
  });

  it("after the day is saved an untouched share follows a colleague's, so its Save does not wake with the old one (CO31-0481)", () => {
    const next = afterPartSave(typing({ from: "2026-12-01", import: "My step" }), "from", { ...stored, waitingFrom: "2026-12-01", planningVolumePct: 80, checklistImport: ["Theirs"] });
    expect(next.form.pct).toBe(80);
    expect(partUnsaved(next, "pct")).toBe(false);
    expect(partUnsaved(next, "from")).toBe(false);
    // The checklist being typed stays, and its save is still judged against what it started from.
    expect(next.form.import).toBe("My step");
    expect(next.shown.import).toBe("Booking confirmed\nSeal checked");
  });

  it("shows a saved checklist as the server keeps it", () => {
    expect(afterPartSave(typing({ export: " VGM sent \n\nSeal" }), "export", { ...stored, checklistExport: ["VGM sent", "Seal"] }).form.export).toBe("VGM sent\nSeal");
  });

  it("says a part a colleague changed as it is now", () => {
    const now = settingsForm({ ...stored, planningVolumePct: 80, waitingFrom: "2026-12-01" });
    expect(partNowWords(now, "pct")).toBe("the planning share is now 80%");
    expect(partNowWords(now, "from")).toBe("the day the waiting lists count from is now 01.12.2026");
    expect(partNowWords(settingsForm(stored), "from")).toBe("the day the waiting lists count from is now not set");
    expect(partNowWords(now, "import")).toBe("the import checklist is now Booking confirmed, Seal checked");
  });
});
