import { describe, expect, it, vi } from "vitest";

// The box's figures rule sits beside code that names API errors; nothing here raises one.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { boxUtilization } from "../lib/boxUtilization";
import { changeEntry, linkEntries } from "../lib/coLoadingLog";
import { isLoadState, LOAD_STATE_LABEL, LOAD_STATES, loadStateChange, loadStateChangeWords, loadStateOf, marksLoadedOnLeaving, notMarked, removalReasonRefusal, stageMoveRefusal } from "../lib/coLoadingLoadState";
import { sailedRows, type NoticeLink } from "../lib/coLoadingNotices";

// What really sailed (Owl Council 2, L1, C11): the mark each shipment carries in its box, and the
// rules that hang on it - leaving, the "sailed" list, a removal's reason, setting a stage back.

describe("a shipment's mark in its box", () => {
  it("is one of four, and anything else reads as Booked: the mark a link starts with", () => {
    expect(LOAD_STATES).toEqual(["booked", "in_hub", "loaded", "short_shipped"]);
    expect(LOAD_STATES.map((s) => LOAD_STATE_LABEL[s])).toEqual(["Booked", "In hub", "Loaded", "Short-shipped"]);
    expect(isLoadState("loaded")).toBe(true);
    expect(isLoadState("sunk")).toBe(false);
    expect(loadStateOf(undefined)).toBe("booked");
    expect(loadStateOf("sunk")).toBe("booked");
    expect(loadStateOf("short_shipped")).toBe("short_shipped");
  });

  it("is not yet a word about sailing while it is Booked or In hub", () => {
    expect(["booked", "in_hub", "loaded", "short_shipped", null].map(notMarked)).toEqual([true, true, false, false, true]);
  });

  it("is kept in the sailing's record and worded in its history", () => {
    expect(loadStateChange("short_shipped", 2)).toEqual({ kind: "load_state", oldAmount: null, newAmount: 2, oldNote: "", newNote: "short_shipped" });
    expect(loadStateChangeWords("loaded", 1)).toBe("1 shipment marked Loaded");
    expect(loadStateChangeWords("short_shipped", 3)).toBe("3 shipments marked Short-shipped");
    const at = new Date("2026-11-26T10:00:00Z");
    expect(changeEntry({ containerNo: 0, kind: "load_state", oldAmount: null, newAmount: "12", oldNote: "", newNote: "loaded", changedByName: "Jana Nová", changedAt: at })).toEqual({ at: at.toISOString(), by: "Jana Nová", kind: "changed", text: "12 shipments marked Loaded" });
  });

  it("stands on the box's row, with whether the shipment turned dangerous goods after it was linked", () => {
    const base = { customer: "Alfa", status: "Booked [IMP]", cancelled: false, odd: null, outOfGauge: "", temperatureControlled: "", pcs: "1", totalWeightTons: "1", totalVolumeCbm: "2", cargoDimensions: [] };
    const box = boxUtilization("40' HC", null, [
      { ...base, id: "a", jobNumber: "A", dangerous: "", loadState: "short_shipped", dangerousAtLink: false },
      { ...base, id: "b", jobNumber: "B", dangerous: "Yes", dangerousAtLink: false },
      { ...base, id: "c", jobNumber: "C", dangerous: "Yes", dangerousAtLink: true, loadState: "loaded" },
      { ...base, id: "d", jobNumber: "D", dangerous: "Yes", dangerousAtLink: null, loadState: "nonsense" },
    ], { planningPct: 85, inlandWeightKg: null, containers: 1 });
    const byJob = new Map(box.rows.map((r) => [r.jobNumber, [r.loadState, r.dangerousSinceLinked]]));
    expect(byJob.get("A")).toEqual(["short_shipped", false]);
    expect(byJob.get("B")).toEqual(["booked", true]);
    // Dangerous when it was linked, or a link that remembers nothing: no "since linked".
    expect(byJob.get("C")).toEqual(["loaded", false]);
    expect(byJob.get("D")).toEqual(["booked", false]);
    // A short-shipped one still counts in the box until it is moved or taken off.
    expect(box.totals.shipments).toBe(4);
  });
});

describe("setting a sailing's stage", () => {
  const user = { unmarked: 0, markLoaded: false, isManager: false };

  it("leaves only once every counted shipment is Loaded or Short-shipped, or the rest is confirmed as loaded", () => {
    expect(stageMoveRefusal("closed", "departed", { ...user, unmarked: 2 })).toEqual({
      refused: "2 shipments are not marked Loaded or Short-shipped yet. Mark what was left behind as Short-shipped, then set the stage and confirm that the rest was loaded.",
    });
    expect(stageMoveRefusal("open", "devanned", { ...user, unmarked: 1 })).toMatchObject({ refused: expect.stringContaining("1 shipment is not marked") });
    expect(stageMoveRefusal("closed", "departed", { ...user, unmarked: 2, markLoaded: true })).toBeNull();
    expect(stageMoveRefusal("closed", "departed", user)).toBeNull();
  });

  it("asks nothing of the marks before it leaves, nor between the stages after", () => {
    expect(stageMoveRefusal("open", "closed", { ...user, unmarked: 9 })).toBeNull();
    expect(stageMoveRefusal("closed", "open", { ...user, unmarked: 9 })).toBeNull();
    expect(stageMoveRefusal("departed", "arrived", { ...user, unmarked: 9 })).toBeNull();
    expect(stageMoveRefusal("departed", "departed", { ...user, unmarked: 9 })).toBeNull();
  });

  it("goes back from a stage after it has left only for a manager or an admin", () => {
    expect(stageMoveRefusal("departed", "closed", user)).toEqual({ denied: "This sailing is set to Departed: only managers and admins set it back." });
    expect(stageMoveRefusal("devanned", "arrived", user)).toEqual({ denied: "This sailing is set to Devanned: only managers and admins set it back." });
    expect(stageMoveRefusal("departed", "open", { ...user, isManager: true })).toBeNull();
  });

  it("marks the rest as loaded only when asked, and only on leaving", () => {
    expect(marksLoadedOnLeaving("closed", "departed", true)).toBe(true);
    expect(marksLoadedOnLeaving("closed", "departed", false)).toBe(false);
    expect(marksLoadedOnLeaving("open", "closed", true)).toBe(false);
    expect(marksLoadedOnLeaving("departed", "arrived", true)).toBe(false);
  });
});

describe("taking a shipment off a sailing", () => {
  it("needs no reason while the sailing is Open, and one from Closed for cargo on", () => {
    expect(removalReasonRefusal("open", undefined)).toBeNull();
    expect(removalReasonRefusal("closed", "  ")).toBe("This sailing is closed for cargo: say why the shipment is taken off it.");
    expect(removalReasonRefusal("departed", undefined)).toBe("This sailing is departed: say why the shipment is taken off it.");
    expect(removalReasonRefusal("departed", "Short-shipped")).toBeNull();
    expect(removalReasonRefusal("open", "x".repeat(301))).toBe("Keep the reason to 300 characters.");
  });

  it("says the reason in the sailing's history", () => {
    const link = { jobNumber: "CZLCL00000299", linkedAt: new Date("2026-11-20T08:00:00Z"), linkedByName: "Jana", linkedNote: "", removedAt: new Date("2026-11-26T09:00:00Z"), removedByName: "Eva", removedReason: "removed", movedTo: "" };
    expect(linkEntries({ ...link, removedNote: "Shipper cancelled" })[1]!.text).toBe("CZLCL00000299 removed from the sailing: Shipper cancelled");
    expect(linkEntries({ ...link, removedNote: "" })[1]!.text).toBe("CZLCL00000299 removed from the sailing");
  });
});

describe("the customers to tell that their cargo sailed", () => {
  const link = (more: Partial<NoticeLink>): NoticeLink => ({ shipmentId: "s", jobNumber: "CZLCL1", customer: "Alfa", status: "Booked [IMP]", linkedAt: new Date("2026-11-20T08:00:00Z"), removedAt: null, removedReason: "", removedNote: "", movedTo: "", ...more });

  it("are those of the shipments marked Loaded: not one left behind, nor one nobody has marked", () => {
    const links = [
      link({ shipmentId: "a", jobNumber: "CZLCL1", loadState: "loaded" }),
      link({ shipmentId: "b", jobNumber: "CZLCL2", loadState: "short_shipped" }),
      link({ shipmentId: "c", jobNumber: "CZLCL3", loadState: "booked" }),
      link({ shipmentId: "d", jobNumber: "CZLCL4", loadState: "in_hub" }),
      link({ shipmentId: "e", jobNumber: "CZLCL5", loadState: "loaded", status: "Cancelled Shipment" }),
    ];
    expect(sailedRows(links, [], "Cancelled Shipment").map((r) => r.jobNumber)).toEqual(["CZLCL1"]);
  });
});
