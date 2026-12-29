import { describe, expect, it } from "vitest";
import { APIError, ErrCode } from "@/lib/api/client";
import { formatDate } from "@/lib/date";
import { chipRefusalWords, moveRefusalWords, sailingChipWords } from "./ShipmentSailingChip";

describe("the sailing in a shipment's header, in words (Council Outlay 14, A1)", () => {
  it("names the sailing, its cut-off and how full its box is", () => {
    expect(sailingChipWords({ vessel: "WEEK 51", voyage: "", cutoffDate: "2026-12-03", fill: { fullPct: 13 } }, formatDate)).toBe("WEEK 51 · cut-off 03.12.2026 · box 13%");
    expect(sailingChipWords({ vessel: "MSC Anna", voyage: "445W", cutoffDate: null, fill: { fullPct: 104 } })).toBe("MSC Anna 445W · box 104%");
  });

  it("leaves out what is not known: no cut-off, a box not read, a box with no measure", () => {
    expect(sailingChipWords({ vessel: "WEEK 51", voyage: "", cutoffDate: null })).toBe("WEEK 51");
    expect(sailingChipWords({ vessel: "WEEK 51", voyage: "", cutoffDate: "2026-12-03", fill: { fullPct: null } })).toBe("WEEK 51 · cut-off 2026-12-03");
  });
});

describe("a move from the shipment's page refused (Review R1-m9)", () => {
  it("says it in the page's words when it is the Master Job's rule: there is nothing to untick here", () => {
    const refused = new APIError(403, {
      code: ErrCode.PermissionDenied,
      message: 'Only the user in Handled By or Holiday Cover, or a manager, can take CZLCL00000301 off the Master Job of WEEK 51. Nothing was moved: ask its Person in Charge or a manager, or untick "Take it off this sailing\'s Master Job" to move it without it.',
    });
    const words = moveRefusalWords(refused, "CZLCL00000301", "WEEK 51");
    expect(words).toBe("Only its Handled By or Holiday Cover, or a manager, can take CZLCL00000301 off the Master Job of WEEK 51, which a move from here does. Nothing was moved: ask them, or move it on the sailing's own page, where it can stay on the Master Job.");
    expect(words).not.toMatch(/untick/);
  });

  it("says a move's refusal in the page's words, and a put's in the server's (Review R1-m9)", () => {
    const offMasterJob = new APIError(403, { code: ErrCode.PermissionDenied, message: "Only the user in Handled By or Holiday Cover, or a manager, can take CZLCL00000301 off the Master Job of WEEK 51." });
    expect(chipRefusalWords(offMasterJob, "CZLCL00000301", "WEEK 51")).toMatch(/which a move from here does/);
    const refused = new APIError(403, { code: ErrCode.PermissionDenied, message: "Only managers can put a shipment on this sailing." });
    // A refusal of a right that is not about the Master Job says what it is about.
    expect(moveRefusalWords(refused, "CZLCL00000301", "WEEK 51")).toBe("Only managers can put a shipment on this sailing.");
    expect(chipRefusalWords(refused, "CZLCL00000301", "WEEK 51")).toBe(moveRefusalWords(refused, "CZLCL00000301", "WEEK 51"));
    expect(chipRefusalWords(refused, "CZLCL00000301", null)).toBe("Only managers can put a shipment on this sailing.");
  });

  it("says any other refusal in the server's words", () => {
    expect(moveRefusalWords(new APIError(400, { code: ErrCode.InvalidArgument, message: "Say why the shipment is moved." }), "CZLCL00000301", "WEEK 51")).toBe("Say why the shipment is moved.");
  });
});
