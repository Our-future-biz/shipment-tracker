import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { contactLinks, contactUpdate, copiedLinks, partyUpdate, withoutUnknownParty } from "./parties";

describe("contactLinks", () => {
  it("puts a contact's id under the field that keeps it", () => {
    expect(contactLinks("customerPic", "c1")).toEqual({ customerPicContactId: "c1" });
    expect(contactLinks("shipperContact", null)).toEqual({ shipperContactId: null });
    expect(contactLinks("consigneeContact", "c2")).toEqual({ consigneeContactId: "c2" });
  });

  it("has nothing for a field that names no contact", () => {
    expect(contactLinks("supplierPic", "c1")).toBeUndefined();
  });

  it("links the Agent's Contact like the other contacts", () => {
    expect(contactLinks("agentPic", "c1")).toEqual({ agentPicContactId: "c1" });
  });
});

describe("contactUpdate", () => {
  it("writes the name and the id together", () => {
    expect(contactUpdate("shipperContact", "Petr Masák", "c1")).toEqual({ shipperContact: "Petr Masák", shipperContactId: "c1" });
    // Typed by hand: no id.
    expect(contactUpdate("consigneeContact", "Front desk", null)).toEqual({ consigneeContact: "Front desk", consigneeContactId: null });
  });
});

describe("partyUpdate", () => {
  it("writes a party's name with its customer id", () => {
    expect(partyUpdate("shipper", "Acme s.r.o.", "k1")).toEqual({ shipper: "Acme s.r.o.", shipperId: "k1" });
    expect(partyUpdate("principalParty", "Typed", null)).toEqual({ principalParty: "Typed", principalPartyId: null });
  });
});

describe("copiedLinks", () => {
  const source = {
    customerId: "k0",
    shipperId: "k1",
    consigneeId: null,
    principalPartyId: "k3",
    customerPicContactId: "c0",
    shipperContactId: "c1",
    consigneeContactId: null,
  } as interfaces.ShipmentItem;

  it("copies the link of each copied party and contact", () => {
    expect(copiedLinks(source, ["shipper", "consignee", "agent", "pol"])).toEqual({ shipperId: "k1" });
    expect(copiedLinks(source, ["customer", "customerPic", "principalParty", "shipperContact"])).toEqual({
      customerId: "k0",
      customerPicContactId: "c0",
      principalPartyId: "k3",
      shipperContactId: "c1",
    });
  });

  it("copies nothing for names that are not copied or not linked", () => {
    expect(copiedLinks(source, [])).toEqual({});
    expect(copiedLinks(source, ["consignee", "consigneeContact"])).toEqual({});
  });
});

describe("withoutUnknownParty", () => {
  const links = {
    customerId: "k0",
    customerPicContactId: "c0",
    shipperId: "k1",
    shipperContactId: "c1",
    consigneeId: "k2",
    principalPartyId: "k3",
    agentId: "k4",
    agentPicContactId: "c4",
  };

  it("drops the deleted party and its contact, and keeps every other link - for each kind of party", () => {
    const gone = (refusal: string) => {
      const rest = withoutUnknownParty(links, refusal) ?? links;
      return Object.keys(links).filter((key) => !(key in rest));
    };
    expect(gone("Unknown customer")).toEqual(["customerId", "customerPicContactId"]);
    expect(gone("Unknown shipper")).toEqual(["shipperId", "shipperContactId"]);
    expect(gone("Unknown consignee")).toEqual(["consigneeId"]);
    expect(gone("Unknown agent")).toEqual(["agentId", "agentPicContactId"]);
    expect(gone("Unknown principal party")).toEqual(["principalPartyId"]);
  });

  it("has no answer to another refusal, or to a party that is not linked", () => {
    expect(withoutUnknownParty(links, "Pick a user as Person In Charge")).toBeNull();
    expect(withoutUnknownParty({ shipperId: "k1" }, "Unknown agent")).toBeNull();
  });
});
