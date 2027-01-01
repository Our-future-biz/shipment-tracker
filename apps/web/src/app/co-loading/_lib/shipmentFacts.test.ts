import { describe, expect, it } from "vitest";
import { afterFactsSaved, afterSailingSaved, closingHourCleared, copyResultWords, differsWords, factShown, masterJobDiffers, movedWords, otherVessels, statusWords, stillFree } from "./shipmentFacts";

describe("a sailing's facts beside a shipment's (Council Outlay 14, A3)", () => {
  it("shows a date the app's way, a text as it is, a dash for nothing", () => {
    expect(factShown("estimatedDeparture", "2026-11-20")).toBe("20.11.2026");
    expect(factShown("closingDate", "2026-12-01")).toBe("01.12.2026");
    expect(factShown("estimatedArrival", "2027-01-09")).toBe("09.01.2027");
    expect(factShown("vessel", "MSC Anna")).toBe("MSC Anna");
    expect(factShown("estimatedDeparture", "")).toBe("—");
  });

  it("says how a shipment differs, with dates the app's way - never raw ISO", () => {
    const words = differsWords({
      changes: [
        { field: "estimatedDeparture", label: "ETD", old: "2026-11-20", next: "2026-12-01" },
        { field: "closingDate", label: "Closing Date", old: "", next: "2026-11-27" },
      ],
      mismatches: [{ label: "Port of Loading", shipment: "Ningbo (CNNGB)", sailing: "Shanghai (CNSHA)" }],
      skipped: null,
    });
    expect(words).toBe("Port of Loading: Ningbo (CNNGB), the sailing's is Shanghai (CNSHA) · ETD: 20.11.2026, the sailing's is 01.12.2026 · Closing Date: empty, the sailing's is 27.11.2026");
    expect(words).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it("names only the ports of a shipment the copy leaves alone, and nothing for one that agrees", () => {
    const skipped = { changes: [{ field: "vessel", label: "Vessel", old: "X", next: "MSC Anna" }], mismatches: [{ label: "Port of Discharge", shipment: "Bremen", sailing: "Hamburg (DEHAM)" }], skipped: "Cancelled." };
    expect(differsWords(skipped)).toBe("Port of Discharge: Bremen, the sailing's is Hamburg (DEHAM)");
    expect(differsWords({ changes: [], mismatches: [], skipped: null })).toBe("");
  });

  it("says what differs on a shipment that takes its vessel from the master job, though no copy writes it", () => {
    const changes = [{ field: "vessel", label: "Vessel", old: "MSC Old", next: "MSC Anna" }];
    expect(differsWords({ changes, mismatches: [], skipped: "In a master job: its vessel and dates come from there.", fromMasterJob: true })).toBe("Vessel: MSC Old, the sailing's is MSC Anna");
  });

  it("says how the Master Job differs from its sailing", () => {
    expect(masterJobDiffers({})).toEqual([]);
    expect(masterJobDiffers({ changes: [{ field: "estimatedDeparture", label: "ETD", old: "", next: "2026-12-10" }], mismatches: [{ label: "HUB", masterJob: "Brno", sailing: "Praha" }] })).toEqual([
      "HUB: Brno, the sailing's is Praha",
      "ETD: empty, the sailing's is 10.12.2026",
    ]);
  });

  it("asks about the Master Job after a save only on a read that worked, and says when it did not", () => {
    const differs = { masterJob: { changes: [{}] } };
    expect(afterFactsSaved({ isError: false, data: differs })).toBe("ask");
    expect(afterFactsSaved({ isError: false, data: { masterJob: { changes: [] } } })).toBeNull();
    expect(afterFactsSaved({ isError: false, data: { masterJob: null } })).toBeNull();
    // What is still held is from before the save: it decides nothing, but that there was no Master Job at all.
    expect(afterFactsSaved({ isError: true, data: differs })).toBe("unread");
    expect(afterFactsSaved({ isError: true })).toBe("unread");
    expect(afterFactsSaved({ isError: true, data: { masterJob: null } })).toBeNull();
  });

  it("counts a ticked shipment only while it is on the sailing and in no Master Job", () => {
    const shipments = [{ shipmentId: "a", place: "none" }, { shipmentId: "b", place: "other" }, { shipmentId: "c", place: "none" }];
    expect(stillFree(["a", "b", "gone"], shipments)).toEqual(["a"]);
  });

  it("names the ticked shipments that hold another vessel, not those that hold none", () => {
    const of = (shipmentId: string, old: string) => ({ shipmentId, jobNumber: shipmentId.toUpperCase(), changes: [{ field: "vessel", label: "Vessel", old, next: "MSC Anna" }], mismatches: [], skipped: null });
    expect(otherVessels([of("a", "MSC Old"), of("b", ""), of("c", "MSC Old")], ["a", "b"])).toEqual(["A (MSC Old)"]);
  });

  it("says that the cargo closing hour is cleared with its old day, and only then", () => {
    const day = { field: "closingDate", label: "Closing Date", old: "2026-11-28", next: "2026-12-05" };
    expect(closingHourCleared([day], "14:00")).toBe("The cargo closing hour, 14:00, will be cleared on the Master Job and its shipments: it belonged to the old day, 28.11.2026. Type the new hour on the Master Job once you know it.");
    expect(closingHourCleared([day], "")).toBeNull();
    expect(closingHourCleared([day], undefined)).toBeNull();
    expect(closingHourCleared([{ ...day, field: "vessel", label: "Vessel" }], "14:00")).toBeNull();
  });

  it("says what a copy did, with each refusal and why", () => {
    expect(copyResultWords({ copied: 3, refused: [] })).toBe("Copied to 3 shipments.");
    expect(copyResultWords({ copied: 1, refused: [] })).toBe("Copied to 1 shipment.");
    expect(copyResultWords({ copied: 0, refused: [{ jobNumber: "CZLCL00000002", reason: "It is invoiced" }] })).toBe("Nothing was copied. 1 not changed: CZLCL00000002 (It is invoiced)");
    expect(copyResultWords({ copied: 2, refused: [{ jobNumber: "A", reason: "x" }, { jobNumber: "B", reason: "y" }] })).toBe("Copied to 2 shipments. 2 not changed: A (x); B (y)");
  });
});

describe("after a sailing was changed (Council Outlay 19, K1, K2)", () => {
  const change = { field: "vessel", label: "Vessel", old: "", next: "MSC Anna" };
  const facts = (changes: (typeof change)[], skipped: string | null = null) => ({ changes, mismatches: [], skipped });

  it("asks once its Master Job or a shipment has it otherwise, and says what could not be read", () => {
    const none = { isError: false, data: { masterJob: null } };
    expect(afterSailingSaved(none, { isError: false, data: [facts([change])] })).toEqual({ ask: true, unread: [] });
    expect(afterSailingSaved({ isError: false, data: { masterJob: { changes: [change] } } }, { isError: false, data: [] })).toEqual({ ask: true, unread: [] });
    // One left alone is no reason to ask.
    expect(afterSailingSaved(none, { isError: false, data: [facts([change], "It has departed."), facts([])] })).toEqual({ ask: false, unread: [] });
    expect(afterSailingSaved({ isError: true }, { isError: true, data: [facts([change])] })).toEqual({ ask: false, unread: ["its Master Job", "its shipments"] });
  });

  it("says what was changed and, each on its own, what was not", () => {
    expect(movedWords({ copied: 2, refused: [], masterJob: { changed: true }, told: 3, notTold: [] }, "MCZ1")).toEqual({ done: "MCZ1 and its shipments changed · written to 2 shipments · a line in 3 chats", left: [] });
    expect(movedWords({ copied: 0, refused: [{ jobNumber: "CZ1", reason: "Locked." }], masterJob: { changed: false, reason: "Not yours." }, told: 0, notTold: ["CZ2"] }, "MCZ1")).toEqual({
      done: null,
      left: ["MCZ1 was not changed: Not yours.", "CZ1 was not changed: Locked.", "No line could be written in the chat of CZ2."],
    });
  });

  it("says on how many a status was set, and which refused it", () => {
    expect(statusWords({ set: 2, refused: [] }, "Billing")).toEqual({ done: 'Status "Billing" set on 2 shipments', refused: [] });
    expect(statusWords({ set: 0, refused: [] }, "Billing").done).toBe('They have the status "Billing" already.');
    expect(statusWords({ set: 0, refused: [{ jobNumber: "CZ1", reason: "Locked." }] }, "Billing")).toEqual({ done: "No status was set.", refused: ["CZ1: the status was not set - Locked."] });
  });
});
