import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { afterPlanDeleted, LOADING_PLANS_KEY, planKey } from "./useLoadingPlans";

describe("a loading plan deleted", () => {
  it("is not kept in the browser, and the lists are read again (LP30-0196)", () => {
    const qc = new QueryClient();
    const list = [...LOADING_PLANS_KEY, "list", "", ""];
    for (const key of [list, planKey("p1"), planKey("p2")]) qc.setQueryData(key, { held: true });
    void afterPlanDeleted(qc, "p1");
    expect(qc.getQueryData(planKey("p1"))).toBeUndefined();
    expect(qc.getQueryData(planKey("p2"))).toBeDefined();
    expect(qc.getQueryState(list)?.isInvalidated).toBe(true);
  });
});
