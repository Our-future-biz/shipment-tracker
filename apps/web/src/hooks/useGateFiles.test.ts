import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";

vi.mock("@/lib/api", () => ({ api: { warehouseConcept: {} } }));

import { refreshAfterFileRemoved } from "./useGateLog";
import { gateKeys } from "./warehouseKeys";

// Mock-test run 15 Dec, WHC-0995 / WHC-0997: History showed "File removed" only after a reload.
describe("refreshAfterFileRemoved", () => {
  it("reads the movement (its History) and its files again, not the movement's other reads", async () => {
    const qc = new QueryClient();
    qc.setQueryData(gateKeys.one("m1"), { movement: { id: "m1" } });
    qc.setQueryData(gateKeys.files("m1"), { files: [] });
    qc.setQueryData([...gateKeys.one("m1"), "unsent"], []);
    qc.setQueryData(gateKeys.one("m2"), { movement: { id: "m2" } });

    await refreshAfterFileRemoved(qc, "m1");

    expect(qc.getQueryState(gateKeys.one("m1"))?.isInvalidated).toBe(true);
    expect(qc.getQueryState(gateKeys.files("m1"))?.isInvalidated).toBe(true);
    expect(qc.getQueryState([...gateKeys.one("m1"), "unsent"])?.isInvalidated).toBe(false);
    expect(qc.getQueryState(gateKeys.one("m2"))?.isInvalidated).toBe(false);
  });
});
