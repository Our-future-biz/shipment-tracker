import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import type { CustomerToTell } from "../_lib/customersToTell";
import { CustomersToTellCard } from "./CustomersToTellCard";

const customer = (over: Partial<CustomerToTell> = {}): CustomerToTell => ({
  shipmentId: "s1", jobNumber: "CZLCL00000001", tradeDirection: "Import", customer: "Alfa", consignee: "", customerIsAgent: false, leftBehind: false, arrivedOn: null, arrived: false, delivered: false,
  etaPod: "2027-01-06", etaWarehouse: null, plannedDelivery: null, told: null, moved: [], rolled: false, ...over,
});

function card(customers: CustomerToTell[], partiesRead = true) {
  const client = new QueryClient();
  client.setQueryData<interfaces.MasterJobCustomersToTell>(["master-jobs", "customers", "m1"], { customers, partiesRead });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(CustomersToTellCard, { masterJobId: "m1" })));
}

describe("Customers to tell on a master job", () => {
  it("lists each shipment with whom, what they were told and what it is now", () => {
    const html = card([customer(), customer({ shipmentId: "s2", jobNumber: "CZLCL00000002", customer: "Agent Ltd", customerIsAgent: true, consignee: "Beta" })]);
    expect(html).toContain("Never told");
    expect(html).toContain("ETA 06.01.2027");
    expect(html).toContain("Consignee: Beta");
    expect(html).toContain('aria-label="Write the message for CZLCL00000001"');
  });

  it("says when there are none, and when who is an agent could not be read", () => {
    expect(card([])).toContain("No shipments on this master job yet");
    expect(card([customer()], false)).toContain("could not be asked which customers are agents");
  });

  it("writes each customer a message of their own, once the shipment's sailing is read", () => {
    const modal = readFileSync(join(__dirname, "HouseNoticeModal.tsx"), "utf8");
    expect(modal).toMatch(/tracking\.data && \(sailing\.place \|\| !sailing\.isLoading\)/);
    expect(modal).not.toMatch(/customers\.map/);
  });
});
