import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { ContainerPlanCard } from "./ContainerPlanCard";

const ROW: interfaces.PlannedContainer = { id: "a", containerNumber: "", type: "40' HC", shipmentIds: [], emptyPickup: "2027-01-04", loadingDay: null, gateIn: null, tareKg: 3900, vgmKg: null };

function card(plan: Partial<interfaces.MasterJobContainerPlan> | null, over: Partial<MasterJobItem> = {}, numbered = 0) {
  const client = new QueryClient();
  if (plan) client.setQueryData<interfaces.MasterJobContainerPlan>(["master-jobs", "container-plan", "m1"], { rows: [], missing: [], refusal: "", ...plan });
  const masterJob = { id: "m1", freightMode: "Sea Freight", tradeDirection: "Export", equipment: "2 x 40' HC", closingDate: null, ...over } as MasterJobItem;
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ContainerPlanCard, { masterJob, shipments: [], numbered })));
}

describe("the container plan on a master job", () => {
  it("offers the booked containers while there is none, but not beside numbered ones", () => {
    expect(card({})).toContain("Add the booked ones (2 x 40&#x27; HC)");
    expect(card({}, {}, 2)).not.toContain("Add the booked ones");
    expect(card({}, { equipment: "as agreed" })).not.toContain("Add the booked ones");
  });

  it("asks for the number of one without, and says one that is gone from the containers", () => {
    expect(card({ rows: [ROW] })).toContain("Give the number");
    const named = { ...ROW, containerNumber: "MSKU1234565" };
    expect(card({ rows: [named] })).not.toContain("Give the number");
    const gone = card({ rows: [named], missing: ["MSKU1234565"] });
    expect(gone).toContain("not in the containers above any more");
    expect(gone).toContain("Give the number");
  });

  it("is locked with the reason for one who may not change it", () => {
    const html = card({ rows: [ROW], refusal: "Only the user in Handled By" });
    expect(html).toContain("Only the user in Handled By");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>(<[^>]*>)*Add container/);
  });

  it("is not on an import or by air, unless one was made there", () => {
    expect(card({}, { tradeDirection: "Import" })).toBe("");
    expect(card(null, { freightMode: "Air Freight" })).toBe("");
    expect(card({ rows: [ROW] }, { tradeDirection: "Import" })).toContain("Container plan (1)");
  });
});
