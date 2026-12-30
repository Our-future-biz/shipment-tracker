import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { APIError, ErrCode } from "@/lib/api";
import { hasSaved, lineTotal, noteOwnSave, sendOverLost, wasOf, withOwnSaves, type OwnSaves } from "./costLine";

const line = {
  id: "l1", category: "ocean_freight", description: "", vendor: "Maersk", estQty: "1.00", estAmount: null, estCurrency: "EUR",
  realQty: "1.00", realAmount: "1100.00", realCurrency: "EUR", invoiceNumber: "", splitMethod: "wm", inSplit: true, excludedShipmentIds: ["s1"], supplierCustomerId: null, containerNumber: "", chargeOn: false,
} as unknown as interfaces.MasterJobCostItem;

describe("a line's total", () => {
  it("is rounded to the cent as the shares are (faults 123, 135)", () => {
    expect(lineTotal("1.15", "1.5")).toBe(1.73);
    expect(lineTotal("59.30", "1.75")).toBe(103.78);
    expect(lineTotal("4.55", "1.1")).toBe(5.01);
    expect(lineTotal("-1.15", "1.5")).toBe(-1.73);
    expect(lineTotal("875.00", "")).toBe(875);
    expect(lineTotal(null, "2")).toBeNull();
    // 34.60 + 34.59 + 34.59
    expect(Math.round((34.6 + 34.59 + 34.59) * 100) / 100).toBe(lineTotal("59.30", "1.75"));
  });
});

describe("what a save says the screen showed", () => {
  it("names what it changes, a cost with its quantity and currency", () => {
    expect(wasOf(line, { realAmount: "1150" })).toEqual({ realQty: "1.00", realAmount: "1100.00", realCurrency: "EUR" });
    expect(wasOf(line, { estAmount: "5" })).toEqual({ estQty: "1.00", estAmount: "", estCurrency: "EUR" });
    expect(wasOf(line, { vendor: "MSC" })).toEqual({ vendor: "Maersk" });
    expect(wasOf(line, { excludedShipmentIds: [] })).toEqual({ excludedShipmentIds: ["s1"] });
    expect(wasOf(line, { inSplit: false })).toEqual({ inSplit: true });
    expect(wasOf(line, { vendor: "MSC", supplierCustomerId: "c1" })).toEqual({ vendor: "Maersk", supplierCustomerId: "" });
    expect(wasOf(line, { containerNumber: "MSKU1234565" })).toEqual({ containerNumber: "" });
    expect(wasOf(line, { chargeOn: true })).toEqual({ chargeOn: false });
  });

  it("counts this screen's own save that is not on screen yet, not one the screen already shows", () => {
    const own: OwnSaves = new Map();
    noteOwnSave(own, { realQty: "2", vendor: undefined }, 100);
    const was = wasOf(line, { realAmount: "1150" });
    expect(withOwnSaves(was, own, 50)).toEqual({ ...was, realQty: "2" });
    expect(withOwnSaves(was, own, 150)).toEqual(was);
    expect(withOwnSaves(was, undefined, 50)).toEqual(was);
    expect(own.has("vendor")).toBe(false);
    // As it was stored: s0, no longer linked, was sent and dropped. A delete right after is held to what is there.
    noteOwnSave(own, wasOf({ ...line, excludedShipmentIds: ["s2"] }, { excludedShipmentIds: ["s0", "s2"] }), 100);
    expect(withOwnSaves(wasOf(line, line), own, 100).excludedShipmentIds).toEqual(["s2"]);
  });
});

describe("whether a save whose answer was lost is there (fault 90)", () => {
  it("compares only what was saved, amounts as numbers", () => {
    expect(hasSaved(line, { realAmount: "1100", vendor: undefined })).toBe(true);
    expect(hasSaved(line, { estAmount: "" })).toBe(true);
    expect(hasSaved(line, { realAmount: "1150" })).toBe(false);
    expect(hasSaved(line, { realAmount: "" })).toBe(false);
    expect(hasSaved({ ...line, description: "01" }, { description: "1" })).toBe(false);
    expect(hasSaved(line, { inSplit: false })).toBe(false);
  });

  it("compares the shipments taken out as a set, and finds nothing on a line gone", () => {
    expect(hasSaved({ ...line, excludedShipmentIds: ["s2", "s1"] }, { excludedShipmentIds: ["s1", "s2"] })).toBe(true);
    expect(hasSaved(line, { excludedShipmentIds: ["s1", "s2"] })).toBe(false);
    expect(hasSaved(undefined, { vendor: "MSC" })).toBe(false);
  });
});

describe("a save whose answer was lost", () => {
  /** The line's vendor on the server: a save held to another one is refused. */
  const server = (stored: { vendor: string }, vendor: string) => async (was: { vendor?: string }) => {
    if (was.vendor !== stored.vendor) throw new APIError(409, { code: ErrCode.Aborted, message: "changed meanwhile" });
    stored.vendor = vendor;
    return stored.vendor;
  };
  const lostAfter = (send: (was: { vendor?: string }) => Promise<string>) => async (was: { vendor?: string }) => {
    await send(was);
    throw new TypeError("Failed to fetch");
  };

  it("is no colleague's change to the next one typed at once", async () => {
    const stored = { vendor: "Maersk" };
    const lost: OwnSaves = new Map();
    await expect(sendOverLost({ vendor: "Maersk" }, { vendor: "MSC" }, lost, 50, lostAfter(server(stored, "MSC")))).rejects.toThrow("Failed to fetch");
    expect(await sendOverLost({ vendor: "Maersk" }, { vendor: "CMA" }, lost, 50, server(stored, "CMA"))).toBe("CMA");
  });

  it("does not hide a colleague's change, nor a line read again since", async () => {
    const stored = { vendor: "Maersk" };
    const lost: OwnSaves = new Map();
    await expect(sendOverLost({ vendor: "Maersk" }, { vendor: "MSC" }, lost, 50, lostAfter(server(stored, "MSC")))).rejects.toThrow("Failed to fetch");
    await expect(sendOverLost({ vendor: "Maersk" }, { vendor: "CMA" }, lost, Date.now() + 1000, server(stored, "CMA"))).rejects.toThrow("changed meanwhile");
    stored.vendor = "HAPAG";
    await expect(sendOverLost({ vendor: "Maersk" }, { vendor: "CMA" }, lost, 50, server(stored, "CMA"))).rejects.toThrow("changed meanwhile");
    expect(stored.vendor).toBe("HAPAG");
  });
});
