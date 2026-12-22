import { describe, expect, it } from "vitest";
import { createShipmentHint, quoteShipmentsLabel, shipmentFromQuoteBlockedText, shipmentWaitText } from "./shipmentLink";

describe("shipmentFromQuoteBlockedText", () => {
  it("says nothing about an open, expired or Won quote: a shipment may be created from it", () => {
    for (const status of ["draft", "ready_to_send", "quoted", "feedback", "revised", "expired", "won"]) {
      expect(shipmentFromQuoteBlockedText(status)).toBeNull();
    }
  });

  it("names a Lost or Replaced quote as the screens show it", () => {
    expect(shipmentFromQuoteBlockedText("lost")).toBe("This quote is Lost - no shipment can be created from it");
    expect(shipmentFromQuoteBlockedText("replaced")).toBe("This quote is Replaced - no shipment can be created from it");
  });

  it("shows a status it does not know as it is", () => {
    expect(shipmentFromQuoteBlockedText("on_hold")).toBe("This quote is on_hold - no shipment can be created from it");
  });
});

describe("createShipmentHint", () => {
  it("says a quote not yet Won becomes Won", () => {
    expect(createShipmentHint("draft")).toBe("Create a shipment from this quote - the quote becomes Won");
    expect(createShipmentHint("won")).toBe("Create a shipment from this quote");
    expect(createShipmentHint("lost")).toBe("This quote is Lost - no shipment can be created from it");
  });
});

describe("quoteShipmentsLabel", () => {
  it("names the shipment the quote keeps until they are read", () => {
    expect(quoteShipmentsLabel(undefined, "CZFCL00000173")).toBe("Shipment CZFCL00000173");
    expect(quoteShipmentsLabel(undefined, null)).toBe("Shipment");
  });

  it("names the one there is, and counts several", () => {
    expect(quoteShipmentsLabel([{ jobNumber: "CZFCL00000174" }], "CZFCL00000173")).toBe("Shipment CZFCL00000174");
    expect(quoteShipmentsLabel([{ jobNumber: "CZFCL00000173" }, { jobNumber: "CZFCL00000174" }], "CZFCL00000173")).toBe("Shipments (2)");
  });

  it("names no deleted shipment once none is left (SH30-0608)", () => {
    expect(quoteShipmentsLabel([], "CZFCL00000173")).toBe("Shipments (0)");
  });
});

describe("shipmentWaitText", () => {
  // The sentences api lib/tests/salesPolicy.test.ts has the server refuse the shipment in.
  it("speaks of creating the shipment, as the server's refusal does", () => {
    expect(shipmentWaitText("Margin 5 % is below the floor. A manager must approve it before the quote is sent.")).toBe("Margin 5 % is below the floor. A manager must approve it before the shipment is created.");
    expect(shipmentWaitText("Enter the reefer set-point temperature in Cargo details before the quote goes out")).toBe("Enter the reefer set-point temperature in Cargo details before the shipment is created");
    expect(shipmentWaitText("X waits for a manager's approval — the quote can be sent once it is approved")).toBe("X waits for a manager's approval — the shipment can be created once it is approved");
    expect(shipmentWaitText("its margin is below the floor and not approved")).toBe("its margin is below the floor and not approved");
  });
});
