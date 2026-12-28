import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { APIError, ErrCode } from "@/lib/api";
import { sailingKey } from "./useCoLoadingServices";
import { afterMasterJobWrite, deleteOrLookAgain } from "./useMasterJobs";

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
