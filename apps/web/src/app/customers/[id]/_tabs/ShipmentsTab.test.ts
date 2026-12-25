import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const narrow = vi.hoisted(() => ({ value: false }));
vi.mock("@/hooks/useNarrowWindow", () => ({ useNarrowWindow: () => narrow.value }));
vi.mock("@/lib/api", () => ({ api: {}, apiErrorMessage: () => "" }));
vi.mock("@/lib/toast", () => ({ useToast: () => ({}) }));
vi.mock("@/lib/auth/AuthContext", () => ({ useCanDeleteShipments: () => false }));
vi.mock("@/hooks/useCustomers", () => ({ useCustomer: () => ({ customer: { currency: "CZK" } }) }));
vi.mock("@/hooks/useCustomerShipmentFinancials", () => ({ useCustomerShipmentFinancials: () => ({ byShipment: new Map(), isLoading: false, isError: false }) }));
vi.mock("@/hooks/useCustomerShipments", () => ({
  cappedShipmentsNote: () => null,
  useCustomerShipments: () => ({ shipments: [], total: 0, isLoading: false, isError: false }),
}));

import { ShipmentsTab } from "./ShipmentsTab";

const pinnedRight = () => (renderToStaticMarkup(createElement(ShipmentsTab, { customerId: "c1" })).match(/<th[^>]*ant-table-cell-fix-right[^>]*>/g) ?? []).length;

describe("deleting a shipment on the customer's card", () => {
  it("shows the server's reason when it is refused", () => {
    expect(readFileSync(join(__dirname, "ShipmentsTab.tsx"), "utf8")).toContain("Failed to delete shipment: ${apiErrorMessage(e)}");
  });
});

// CDB 3038: at 375 px the four pinned money columns covered the whole table, the Job # with it.
describe("ShipmentsTab money columns", () => {
  beforeEach(() => {
    narrow.value = false;
  });

  it("stay pinned to the right in a wide window", () => {
    expect(pinnedRight()).toBeGreaterThanOrEqual(4);
  });

  it("scroll with the other columns on a phone", () => {
    narrow.value = true;
    expect(pinnedRight()).toBe(0);
  });
});
