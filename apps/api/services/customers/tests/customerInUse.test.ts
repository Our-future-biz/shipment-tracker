import { describe, expect, it } from "vitest";
import { customerDeleteRefusal } from "../lib/customerInUse";

describe("a customer still in use", () => {
  it("can be deleted when no shipment and no open quote names it", () => {
    expect(customerDeleteRefusal("Alfa s.r.o.", { shipments: 0, openQuotes: 0, unpaidInvoices: 0, truckingTrips: 0, haulierInvoices: 0, haulierNotInvoiced: 0, typedDebts: 0, supplierInvoices: 0 })).toBeNull();
  });

  it("is kept while shipments name it, saying how many and what to do", () => {
    expect(customerDeleteRefusal("Alfa s.r.o.", { shipments: 1, openQuotes: 0, unpaidInvoices: 0, truckingTrips: 0, haulierInvoices: 0, haulierNotInvoiced: 0, typedDebts: 0, supplierInvoices: 0 })).toBe(
      "Alfa s.r.o. can't be deleted while it has 1 shipment: set it Inactive instead, or first give the shipment another customer",
    );
  });

  // Fault 217: a company that was only Shipper or Consignee was deleted without a word.
  it("is kept while shipments name it as another party, saying as what", () => {
    const none = { shipments: 0, openQuotes: 0, unpaidInvoices: 0, truckingTrips: 0, haulierInvoices: 0, haulierNotInvoiced: 0, typedDebts: 0, supplierInvoices: 0 };
    expect(customerDeleteRefusal("Alfa s.r.o.", { ...none, asParty: { count: 1, roles: ["Shipper"] } })).toBe(
      "Alfa s.r.o. can't be deleted while it is Shipper on 1 shipment: set it Inactive instead, or first name another company as Shipper there",
    );
    expect(customerDeleteRefusal("Alfa s.r.o.", { ...none, shipments: 2, asParty: { count: 3, roles: ["Shipper", "Consignee"] } })).toBe(
      "Alfa s.r.o. can't be deleted while it has 2 shipments and is Shipper or Consignee on 3 shipments: set it Inactive instead, or first give the shipments another customer and name another company as Shipper or Consignee there",
    );
    expect(customerDeleteRefusal("Alfa s.r.o.", { ...none, asParty: { count: 0, roles: [] } })).toBeNull();
  });

  // MJ31 fault 89: the Shipper of a live master job was deleted, and only its name stayed there.
  it("is kept while master jobs name it, by their numbers", () => {
    const none = { shipments: 0, openQuotes: 0, unpaidInvoices: 0, truckingTrips: 0, haulierInvoices: 0, haulierNotInvoiced: 0, typedDebts: 0, supplierInvoices: 0 };
    expect(customerDeleteRefusal("Alfa s.r.o.", { ...none, onMasterJobs: { mczNumbers: ["MCZ1"], roles: ["Shipper"] } })).toBe(
      "Alfa s.r.o. can't be deleted while it is Shipper on master job MCZ1: set it Inactive instead, or first name another company as Shipper on the master job",
    );
    expect(customerDeleteRefusal("Alfa s.r.o.", { ...none, shipments: 1, onMasterJobs: { mczNumbers: ["MCZ1", "MCZ2", "MCZ3", "MCZ4", "MCZ5"], roles: ["Shipper", "Consignee"] } })).toBe(
      "Alfa s.r.o. can't be deleted while it has 1 shipment and is Shipper or Consignee on master jobs MCZ1, MCZ2, MCZ3 and 2 more: set it Inactive instead, or first give the shipment another customer and name another company as Shipper or Consignee on the master jobs",
    );
    expect(customerDeleteRefusal("Alfa s.r.o.", { ...none, onMasterJobs: { mczNumbers: [], roles: [] } })).toBeNull();
  });

  it("is kept while open quotes name it", () => {
    expect(customerDeleteRefusal("Alfa s.r.o.", { shipments: 0, openQuotes: 2, unpaidInvoices: 0, truckingTrips: 0, haulierInvoices: 0, haulierNotInvoiced: 0, typedDebts: 0, supplierInvoices: 0 })).toBe(
      "Alfa s.r.o. can't be deleted while it has 2 open quotes: set it Inactive instead, or first mark the quotes Lost",
    );
  });

  it("is kept while it still owes invoices (Finance → Accounts Receivable)", () => {
    expect(customerDeleteRefusal("Alfa s.r.o.", { shipments: 0, openQuotes: 0, unpaidInvoices: 1, truckingTrips: 0, haulierInvoices: 0, haulierNotInvoiced: 0, typedDebts: 0, supplierInvoices: 0 })).toBe(
      "Alfa s.r.o. can't be deleted while it still owes 1 invoice: set it Inactive instead",
    );
    expect(customerDeleteRefusal("Alfa s.r.o.", { shipments: 2, openQuotes: 0, unpaidInvoices: 3, truckingTrips: 0, haulierInvoices: 0, haulierNotInvoiced: 0, typedDebts: 0, supplierInvoices: 0 })).toBe(
      "Alfa s.r.o. can't be deleted while it has 2 shipments and still owes 3 invoices: set it Inactive instead, or first give the shipments another customer",
    );
  });

  it("names both when both hold it", () => {
    expect(customerDeleteRefusal("Alfa s.r.o.", { shipments: 4, openQuotes: 1, unpaidInvoices: 0, truckingTrips: 0, haulierInvoices: 0, haulierNotInvoiced: 0, typedDebts: 0, supplierInvoices: 0 })).toBe(
      "Alfa s.r.o. can't be deleted while it has 4 shipments and 1 open quote: set it Inactive instead, or first give the shipments another customer and mark the quote Lost",
    );
  });

  // Mock test TRC-1496: a haulier with trips and haulier invoices in Trucking was deleted.
  it("is kept while Trucking has open trips or unpaid haulier invoices of it", () => {
    const none = { shipments: 0, openQuotes: 0, unpaidInvoices: 0, truckingTrips: 0, haulierInvoices: 0, haulierNotInvoiced: 0, typedDebts: 0, supplierInvoices: 0 };
    expect(customerDeleteRefusal("TEST Smazat s.r.o.", { ...none, truckingTrips: 1 })).toBe(
      "TEST Smazat s.r.o. can't be deleted while it has 1 open trip in Trucking: set it Inactive instead, or first finish or cancel the trip in Trucking",
    );
    expect(customerDeleteRefusal("TEST Smazat s.r.o.", { ...none, haulierInvoices: 2 })).toBe(
      "TEST Smazat s.r.o. can't be deleted while it has 2 haulier invoices not paid or rejected in Trucking: set it Inactive instead",
    );
  });

  it("is kept while its work done in Trucking is not invoiced yet: its invoice could not be entered once it is deleted", () => {
    const none = { shipments: 0, openQuotes: 0, unpaidInvoices: 0, truckingTrips: 0, haulierInvoices: 0, haulierNotInvoiced: 0, typedDebts: 0, supplierInvoices: 0 };
    expect(customerDeleteRefusal("TEST Smazat s.r.o.", { ...none, haulierNotInvoiced: 1 })).toBe(
      "TEST Smazat s.r.o. can't be deleted while it has 1 trip done in Trucking whose haulier invoice is not entered yet: set it Inactive instead",
    );
  });

  // The supplier's invoice waited in Accounts Payable, the debt typed by hand on the Finance tab.
  it("is kept while a supplier invoice of it waits in Accounts Payable or a debt typed by hand is unpaid", () => {
    const none = { shipments: 0, openQuotes: 0, unpaidInvoices: 0, truckingTrips: 0, haulierInvoices: 0, haulierNotInvoiced: 0, typedDebts: 0, supplierInvoices: 0 };
    expect(customerDeleteRefusal("Alfa s.r.o.", { ...none, supplierInvoices: 1 })).toBe(
      "Alfa s.r.o. can't be deleted while it has 1 supplier invoice not paid or refused in Accounts Payable: set it Inactive instead",
    );
    expect(customerDeleteRefusal("Alfa s.r.o.", { ...none, typedDebts: 2 })).toBe(
      "Alfa s.r.o. can't be deleted while it has 2 unpaid invoices entered by hand: set it Inactive instead, or first mark the invoices entered by hand paid or delete them on its Finance tab",
    );
  });

  it("can't be declined either, with what to do instead", () => {
    const none = { shipments: 0, openQuotes: 0, unpaidInvoices: 0, truckingTrips: 0, haulierInvoices: 0, haulierNotInvoiced: 0, typedDebts: 0, supplierInvoices: 0 };
    expect(customerDeleteRefusal("Alfa s.r.o.", { ...none, shipments: 1 }, "declined")).toBe(
      "Alfa s.r.o. can't be declined while it has 1 shipment: approve it instead, or first give the shipment another customer",
    );
    expect(customerDeleteRefusal("Alfa s.r.o.", none, "declined")).toBeNull();
  });
});
