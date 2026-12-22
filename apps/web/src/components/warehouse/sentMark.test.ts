import { describe, expect, it } from "vitest";
import { SENT_MARKS, sentMarkSave } from "./sentMark";

const NOW = "2026-12-16T09:30:00.000Z";
const vgm = SENT_MARKS.find((m) => m.key === "vgm_sent")!;

describe("a sent mark from the shipment's Warehouse tab", () => {
  it("is the VGM, the survey and the remeasurement, each named as the position names it", () => {
    expect(SENT_MARKS.map((m) => [m.key, m.what, m.label])).toEqual([
      ["vgm_sent", "vgm", "VGM"],
      ["survey_sent", "survey", "Survey"],
      ["remeasurement_sent", "remeasurement", "Remeasurement"],
    ]);
  });

  it("of a job in the warehouse is recorded on its position, as Warehouse records it (who, the history, the re-weighed kg)", () => {
    expect(sentMarkSave("task-1", vgm, "sent to the carrier", undefined, NOW, "Jana Nováková")).toEqual({ via: "position", taskId: "task-1", what: "vgm", note: "sent to the carrier" });
  });

  it("of a job with no position is kept in the job's own field with who sent it, refused if someone marked it meanwhile", () => {
    expect(sentMarkSave(null, vgm, "sent", undefined, NOW, "Jana Nováková")).toEqual({
      via: "section",
      change: { key: "vgm_sent", value: JSON.stringify({ timestamp: NOW, note: "sent", by: "Jana Nováková" }), expected: "" },
    });
    expect(sentMarkSave(null, vgm, "", "2026-12-15", NOW, "Jana Nováková")).toMatchObject({ via: "section", change: { expected: "2026-12-15" } });
  });
});
