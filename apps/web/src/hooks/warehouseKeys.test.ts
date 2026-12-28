import { describe, expect, it, vi } from "vitest";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterSealToMasterJob } from "./warehouseKeys";

// Review of system-30: a seal the warehouse wrote onto a master job (a closed box's seal changed, the seal sent back)
// left the master job as it was read before, with the old seal on its container line.
describe("after the warehouse writes a seal onto a master job", () => {
  it("marks the master jobs old without reading them at once, and leaves the rest alone", async () => {
    const qc = new QueryClient();
    const read = vi.fn(async () => ({ id: "m1" }));
    qc.setQueryData(["master-jobs", "one", "m1"], { id: "m1" });
    qc.setQueryData(["master-jobs"], { data: [] });
    qc.setQueryData(["shipments"], { data: [] });
    // One on a screen: still not read now.
    const off = new QueryObserver(qc, { queryKey: ["master-jobs", "one", "m1"], queryFn: read, staleTime: Infinity }).subscribe(() => undefined);

    await afterSealToMasterJob(qc);

    expect(qc.getQueryState(["master-jobs", "one", "m1"])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(["master-jobs"])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(["shipments"])?.isInvalidated).toBe(false);
    expect(read).not.toHaveBeenCalled();
    off();
  });
});
