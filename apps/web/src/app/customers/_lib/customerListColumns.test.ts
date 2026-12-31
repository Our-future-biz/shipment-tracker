import { describe, expect, it } from "vitest";
import type { CustomerItem } from "@/hooks/useCustomers";
import { NAME_COLUMN_KEY, customerCellText, customerCsvRows, matchesCustomerFilters } from "./customerListColumns";

// Only the fields the columns below read.
const customer = (fields: Partial<CustomerItem>) =>
  ({ companyName: "", city: "", salesOwner: "", totalShipments: 0, ...fields }) as CustomerItem;

describe("customerCsvRows", () => {
  it("heads the columns shown, in their order, the name as the view calls it", () => {
    const [headings] = customerCsvRows([], [NAME_COLUMN_KEY, "city", "salesOwner"], "Supplier");
    expect(headings).toEqual(["Supplier", "City", "Sales Owner"]);
  });

  it("writes a line per customer with the text of each cell", () => {
    const rows = customerCsvRows(
      [
        customer({ companyName: "Charter Advisory s.r.o.", city: "Praha 6", salesOwner: "marek@ourfuture.biz", totalShipments: 3 }),
        customer({ companyName: "BENU s.r.o.", city: "Praha" }),
      ],
      [NAME_COLUMN_KEY, "totalShipments", "city", "salesOwner"],
      "Customer",
    );
    expect(rows).toEqual([
      ["Customer", "Shipments", "City", "Sales Owner"],
      ["Charter Advisory s.r.o.", "3", "Praha 6", "marek@ourfuture.biz"],
      ["BENU s.r.o.", "0", "Praha", ""],
    ]);
  });

  it("writes the credit limit as a number a spreadsheet can add up, its currency in a column of its own", () => {
    const rows = customerCsvRows([customer({ creditLimit: 12500, currency: "EUR" }), customer({ creditLimit: 0, currency: "CZK" })], ["creditLimit"], "Customer");
    expect(rows).toEqual([["Credit Limit", "Currency (Credit Limit)"], ["12500,00", "EUR"], ["", ""]]);
    // The filters still match what is shown.
    expect(customerCellText(customer({ creditLimit: 12500, currency: "EUR" }), "creditLimit")).toBe("12,500 EUR");
  });

  it("leaves out a column the list does not know", () => {
    const rows = customerCsvRows([customer({ companyName: "Acme", city: "Brno" })], [NAME_COLUMN_KEY, "registryStatus", "city"], "Company");
    expect(rows).toEqual([
      ["Company", "City"],
      ["Acme", "Brno"],
    ]);
  });
});

describe("the Roles column", () => {
  it("names a customer Direct Account, and an agent and a handling agent", () => {
    expect(customerCellText(customer({ roles: ["customer", "agent", "handling_agent"] }), "roles")).toBe("Direct Account, Agent, Handling agent");
  });

  const finds = (value: string, roles: CustomerItem["roles"]) => matchesCustomerFilters(customer({ roles, city: "Praha" }), [{ key: "roles", value }]);

  it("is filtered by the very role picked, not by one whose name holds it", () => {
    expect([finds("Agent", ["agent"]), finds("Agent", ["handling_agent"]), finds("Handling agent", ["handling_agent"])]).toEqual([true, false, true]);
    expect([finds("Haulier", ["haulier"]), finds("Haulier", ["first_last_mile_haulier"]), finds("Agent", ["customer", "agent"])]).toEqual([true, false, true]);
    // Part of a name, from an older address, still finds every role that holds it; other columns are filtered as before.
    expect([finds("mile", ["first_last_mile_haulier"]), finds("mile", ["agent"])]).toEqual([true, false]);
    expect(matchesCustomerFilters(customer({ roles: ["agent"], city: "Praha 6" }), [{ key: "roles", value: "Agent" }, { key: "city", value: "praha" }])).toBe(true);
    expect(matchesCustomerFilters(customer({ roles: ["agent"], city: "Brno" }), [{ key: "roles", value: "Agent" }, { key: "city", value: "praha" }])).toBe(false);
  });

  it("still finds the direct accounts with a filter kept under the role's old name, Customer", () => {
    expect([finds("Customer", ["customer"]), finds("Customer", ["haulier"]), finds("Direct Account", ["customer"]), finds("Direct Account", ["agent"])]).toEqual([true, false, true, false]);
  });
});
