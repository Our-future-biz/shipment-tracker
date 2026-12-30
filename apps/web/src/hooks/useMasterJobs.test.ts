import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { APIError, ErrCode } from "@/lib/api";
import { sailingKey } from "./useCoLoadingServices";
import { afterMasterJobWrite, afterOwnSaves, containersStand, deleteOrLookAgain, noteOwnSave, type MasterJobItem } from "./useMasterJobs";

const lost = new TypeError("Failed to fetch");
const notFound = new APIError(404, { code: ErrCode.NotFound, message: "Master job not found" });

// With the answer lost the screen said the deletion failed, though the master job was gone.
describe("deleting a master job", () => {
  it("counts as done when the answer is lost and it is no longer there", async () => {
    await expect(deleteOrLookAgain(() => Promise.reject(lost), () => Promise.reject(notFound))).resolves.toBeUndefined();
  });

  it("fails when it is still there, or that can't be read either", async () => {
    await expect(deleteOrLookAgain(() => Promise.reject(lost), () => Promise.resolve({}))).rejects.toBe(lost);
    await expect(deleteOrLookAgain(() => Promise.reject(lost), () => Promise.reject(lost))).rejects.toBe(lost);
  });

  it("does not look when the server answered", async () => {
    const read = vi.fn();
    const refusal = new APIError(400, { code: ErrCode.FailedPrecondition, message: "It has costs" });
    await expect(deleteOrLookAgain(() => Promise.reject(refusal), read)).rejects.toBe(refusal);
    await deleteOrLookAgain(() => Promise.resolve(), read);
    expect(read).not.toHaveBeenCalled();
  });
});

// Linking, unlinking or saving on a master job read the master jobs and shipments again, but not the sailings:
// a sailing's Master Job card showed it as it was, and its "Copy to master job" was refused as changed meanwhile.
describe("a write on a master job", () => {
  it("reads again the master jobs, the shipments, where the houses stand and every sailing's Master Job card", () => {
    const keys = [["master-jobs"], ["master-jobs", "one", "m1"], ["shipments", "master-job", "m1"], ["master-job-tracking", "m1"], sailingKey("s1", "master-job"), sailingKey("s2", "master-job")];
    const qc = new QueryClient();
    for (const key of keys) qc.setQueryData(key, { held: true });
    afterMasterJobWrite(qc);
    for (const key of keys) expect(qc.getQueryState(key)?.isInvalidated, JSON.stringify(key)).toBe(true);
  });
});

// Delete clicked straight out of a field: its save came first, and the delete was refused as if a colleague had changed it (MJ31-0489).
describe("the master job a delete is held to", () => {
  const shown = { id: "m1", vessel: "MSC Oscar", pol: "CNSGH", updatedAt: "t1" } as MasterJobItem;

  it("is the one shown, moved on by the page's own saves", () => {
    expect(afterOwnSaves("m1", "t1")).toBe("t1");
    noteOwnSave(shown, { vessel: "TEST Sigma" }, { ...shown, vessel: "TEST SIGMA", updatedAt: "t2" });
    expect(afterOwnSaves("m1", "t1")).toBe("t2");
    noteOwnSave({ ...shown, vessel: "TEST SIGMA", updatedAt: "t2" }, { pol: "CNNGB" }, { ...shown, vessel: "TEST SIGMA", pol: "CNNGB", updatedAt: "t3" });
    expect(afterOwnSaves("m1", "t1")).toBe("t3");
    expect(afterOwnSaves("m2", "t1")).toBe("t1");
  });

  it("counts two quick saves sent before the page read it again, and the number a Load Type changes", () => {
    const quick = { ...shown, id: "m4", mczNumber: "MCZFCL1", loadType: "FCL" };
    noteOwnSave(quick, { vessel: "A" }, { ...quick, vessel: "A", updatedAt: "t2" });
    noteOwnSave(quick, { pol: "DEHAM" }, { ...quick, vessel: "A", pol: "DEHAM", updatedAt: "t3" });
    expect(afterOwnSaves("m4", "t1")).toBe("t3");
    noteOwnSave(quick, { loadType: "Consolidation" }, { ...quick, vessel: "A", pol: "DEHAM", loadType: "Consolidation", mczNumber: "MCZCONSOL1", updatedAt: "t4" });
    expect(afterOwnSaves("m4", "t1")).toBe("t4");
    // A colleague's change between two of them stops it there.
    noteOwnSave(quick, { vessel: "B" }, { ...quick, vessel: "B", pol: "PLGDY", loadType: "Consolidation", mczNumber: "MCZCONSOL1", updatedAt: "t6" });
    expect(afterOwnSaves("m4", "t1")).toBe("t4");
  });

  // Checked on 30 Dec 2026: an ATD saved by the page moved its state too, and Delete was then refused as somebody else's change.
  it("is moved on when only what the server works out differs beside what was sent", () => {
    const mine = { ...shown, id: "m5", state: { stage: "booked" }, marks: [], nextDeadline: { key: "siClosing" } } as unknown as MasterJobItem;
    noteOwnSave(mine, { actualDeparture: "2026-12-30" }, { ...mine, actualDeparture: "2026-12-30", state: { stage: "sailed" }, marks: [{ key: "nobody" }], nextDeadline: null, updatedAt: "t2" } as unknown as MasterJobItem);
    expect(afterOwnSaves("m5", "t1")).toBe("t2");
  });

  it("stays the one shown when the save's answer brings a colleague's change too", () => {
    const other = { ...shown, id: "m3" };
    noteOwnSave(other, { vessel: "TEST Sigma" }, { ...other, vessel: "TEST Sigma", pol: "DEHAM", updatedAt: "t2" });
    expect(afterOwnSaves("m3", "t1")).toBe("t1");
  });
});

// The answer lost, the second Save containers was refused as somebody else's change (MJ31-3751).
describe("containers whose save was not answered", () => {
  const line = { containerNumber: "MSKU1234565", sealNumber: "S8", type: "40' HC", shipmentIds: ["a", "b"] };
  it("are saved when the master job has the ones sent", () => {
    const other = { ...line, containerNumber: "OOLU7000057", shipmentIds: [] };
    expect(containersStand([line, other], [{ ...other, id: "2" }, { ...line, id: "1", shipmentIds: ["b", "a"] }])).toBe(true);
    expect(containersStand([{ ...line, containerNumber: " msku1234565", sealNumber: "S8 " }], [line])).toBe(true);
  });
  it("are not when one of them is another, more or fewer", () => {
    expect(containersStand([line], [{ ...line, sealNumber: "S1" }])).toBe(false);
    expect(containersStand([line], [{ ...line, shipmentIds: ["a"] }])).toBe(false);
    expect(containersStand([line], [])).toBe(false);
    expect(containersStand([], [line])).toBe(false);
  });
});

// No browser in these tests: how the hooks are wired is read from their source.
describe("the master job hooks", () => {
  const source = readFileSync(join(__dirname, "useMasterJobs.ts"), "utf8");
  it("read the shipments again after a refused create, as after a refused link (MJ31 fault 42)", () => {
    expect(source).toMatch(/onSettled: \(_made, err\) => \{\s*if \(err\) void invalidateAfterMasterJobLink\(qc\);/);
  });
  it("delete after the page's own saves, and look for containers whose save was not answered", () => {
    expect(source).toMatch(/queuedWrite\(id, \(\) =>\s*deleteOrLookAgain\(/);
    expect(source).toMatch(/\(now\) => containersStand\(save\.containers, now\.containers\)/);
  });
});
