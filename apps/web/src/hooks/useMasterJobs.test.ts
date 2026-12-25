import { describe, expect, it, vi } from "vitest";
import { APIError, ErrCode } from "@/lib/api";
import { deleteOrLookAgain } from "./useMasterJobs";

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
