import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { startFrom } from "./meanwhile";
import { afterPartSave, checklistProblem, checklistSteps, partNowWords, partOf, partUnsaved, plannedCbm, settingsForm, unsavedWords } from "./settingsForm";

describe("Co-Loading settings' dialog", () => {
  const stored: interfaces.CoLoadingSettings = { planningVolumePct: 85, changed: false, canEdit: true, checklistImport: ["Booking confirmed", "Seal checked"], checklistExport: ["VGM sent"], waitingFrom: null };
  const open = startFrom(settingsForm(stored));
  const typing = (more: object) => ({ ...open, form: { ...open.form, ...more } });

  it("shows the stored settings, and the starting figure before they are read", () => {
    expect(settingsForm(stored)).toEqual({ pct: 85, from: "", days: 365, import: "Booking confirmed\nSeal checked", export: "VGM sent", importDue: [], exportDue: [] });
    expect(settingsForm(null)).toEqual({ pct: 85, from: "", days: 365, import: "", export: "", importDue: [], exportDue: [] });
  });

  it("plans a box to the figure Box utilization measures against, rounded once (CO31-1795)", () => {
    // 82% of 76.4 is 62.648: rounded to 62.65 first it read 62.7.
    expect(plannedCbm(76.4, 82)).toBe(62.6);
    expect([33.1, 67.5, 76.4].map((inside) => plannedCbm(inside, 85))).toEqual([28.1, 57.4, 64.9]);
  });

  it("keeps a checklist's due days with it: typed and not saved, taken from the saved one, and said when a colleague changed them (Council Outlay 19, K13)", () => {
    const vgm = { step: "VGM sent", days: 2, side: "before", from: "cutoff" };
    const typed = typing({ exportDue: [vgm] });
    expect([partUnsaved(typed, "export"), partUnsaved(typed, "import"), unsavedWords(typed)]).toEqual([true, false, "the export checklist"]);
    // Chosen with no days: no due day, so nothing to save.
    expect(partUnsaved(typing({ exportDue: [{ ...vgm, days: null }] }), "export")).toBe(false);
    const next = afterPartSave(typed, "export", { ...stored, checklistExportDue: [vgm] });
    expect([partUnsaved(next, "export"), next.shown.exportDue]).toEqual([false, [vgm]]);
    expect(partNowWords(next.form, "export")).toBe("the export checklist is now VGM sent (due: VGM sent 2 days before cut-off)");
    expect([partOf("exportDue"), partOf("importDue"), partOf("pct")]).toEqual(["export", "import", "pct"]);
  });

  it("names the parts typed in and not saved; blank lines around a checklist are no change", () => {
    expect(unsavedWords(open)).toBe("");
    expect(partUnsaved(typing({ export: "VGM sent\n" }), "export")).toBe(false);
    expect(unsavedWords(typing({ from: "2026-12-01", import: "Booking confirmed" }))).toBe("the day the waiting lists count from, the import checklist");
    expect(unsavedWords(typing({ days: 180 }))).toBe("how long a clear screening counts");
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

  it("counts only the steps typed, and says too many or too long a one in words before it is sent", () => {
    expect(checklistSteps(" VGM  sent \n\n\nSeal\n")).toEqual(["VGM sent", "Seal"]);
    expect(checklistProblem(checklistSteps(`${"\n".repeat(80)}Seal`))).toBeNull();
    expect(checklistProblem(Array.from({ length: 15 }, (_, i) => `Step ${i}`))).toBeNull();
    expect(checklistProblem(Array.from({ length: 60 }, (_, i) => `Step ${i}`))).toBe("A checklist takes at most 15 steps.");
    expect(checklistProblem(["a".repeat(60)])).toBeNull();
    expect(checklistProblem(["Seal", "a".repeat(300)])).toBe(`Keep each step to 60 characters: "${"a".repeat(30)}…" is longer.`);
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
