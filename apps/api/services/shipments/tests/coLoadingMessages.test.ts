import { describe, expect, it } from "vitest";
import { partyOf, recipientOf, type KnownCompanies, type MessagePeople } from "../lib/coLoadingMessages";
import { callLogText, withOwnerAndCall, type ServiceFillers } from "../lib/coLoadingFillers";
import { cleanDeliverTo, DELIVER_TO_MAX, deliverToProblem } from "../lib/coLoadingSettings";

// Council Outlay 19, S3, S4, S9.
const company = (id: string, more = {}) => [id, { id, companyName: `${id} s.r.o.`, label: "", roles: ["customer"], language: "cs", ...more }] as const;
const known = { customers: new Map([company("alfa"), company("agent", { roles: ["agent"], language: "en" }), company("beta")]), contacts: [
  { id: "k1", customerId: "alfa", name: "Jana", email: "jana@example.test", phone: "", isMain: false },
  { id: "k2", customerId: "alfa", name: "Main", email: "main@example.test", phone: "", isMain: true },
  { id: "k3", customerId: "alfa", name: "No Mail", email: "", phone: "", isMain: false },
  { id: "k4", customerId: "beta", name: "Jana", email: "other@example.test", phone: "", isMain: false },
] } as unknown as KnownCompanies;
const people = (more: Partial<MessagePeople> = {}): MessagePeople => ({ customer: "Alfa", customerId: "alfa", customerPic: "", customerPicContactId: null, consignee: "", consigneeId: null, consigneeContact: "", consigneeContactId: null, ...more });

describe("who a shipment's message goes to", () => {
  it("is the consignee only for an overseas agent with a consignee of the Customer Database that is another company", () => {
    expect(partyOf({ customerId: "agent", consigneeId: "beta" }, known.customers)).toBe("consignee");
    expect(partyOf({ customerId: "agent", consigneeId: null }, known.customers)).toBe("customer");
    expect(partyOf({ customerId: "agent", consigneeId: "agent" }, known.customers)).toBe("customer");
    expect(partyOf({ customerId: "alfa", consigneeId: "beta" }, known.customers)).toBe("customer");
    expect(partyOf({ customerId: "agent", consigneeId: "gone" }, known.customers)).toBe("customer");
  });

  it("takes the person on the shipment, by id or by name, of that company only; else its main contact; else the typed name", () => {
    const contact = (more: Partial<MessagePeople>) => recipientOf(people(more), known).contact;
    expect(contact({ customerPicContactId: "k1" })).toEqual({ name: "Jana", email: "jana@example.test", from: "shipment" });
    expect(contact({ customerPic: " jana " })).toMatchObject({ email: "jana@example.test" });
    expect(contact({ customerPicContactId: "k4" })).toMatchObject({ email: "main@example.test", from: "main" });
    expect(contact({ customerPicContactId: "k3" })).toMatchObject({ name: "Main", from: "main" });
    expect(contact({})).toMatchObject({ name: "Main" });
    const noMail = { ...known, contacts: known.contacts.map((c) => ({ ...c, email: "" })) };
    expect(recipientOf(people(), noMail).contact).toEqual({ name: "Main", email: "", from: "main" });
    expect(recipientOf(people({ customerId: null, customer: "Typed", customerPic: "Petr" }), known)).toEqual({ recipient: { party: "customer", id: null, name: "Typed", language: null }, contact: { name: "Petr", email: "", from: "shipment" } });
    expect(recipientOf(people({ customerId: null, customer: "" }), known).contact).toBeNull();
  });
});

describe("where cargo is delivered to", () => {
  it("is kept tidy, line by line, and not too long", () => {
    expect(cleanDeliverTo("\r\n  Sklad  \r\n Praha \n\n")).toBe("Sklad\nPraha");
    expect(deliverToProblem("x".repeat(DELIVER_TO_MAX))).toBeNull();
    expect(deliverToProblem("x".repeat(DELIVER_TO_MAX + 1))).toContain("500");
  });
});

describe("a call to a customer not seen", () => {
  const row = (customerId: string | null, notSeen: boolean, lastDeparture = "2026-12-01") => ({ customerId, customer: customerId ?? "Typed", wm: 1, sharePct: 1, shipments: 1, sailings: 1, lastDeparture, notSeen });
  const fillers = { sailings: 1, from: "", to: "", totalWm: 1, customers: [row("alfa", true), row("beta", false), row(null, true), row("old", true)] } as ServiceFillers;
  const call = (iso: string) => ({ calledAt: new Date(iso), calledByName: "Jana", note: "In March" });
  it("stands beside the name until they book again, and not one about an earlier gap; the owner is named", () => {
    const out = withOwnerAndCall(fillers, (id) => (id === "alfa" ? "Petr" : ""), new Map([["alfa", call("2027-01-04T08:00:00Z")], ["beta", call("2027-01-04T08:00:00Z")], ["old", call("2026-11-20T08:00:00Z")]]));
    expect(out.customers.map((c) => [c.owner, c.called?.byName])).toEqual([["Petr", "Jana"], ["", undefined], ["", undefined], ["", undefined]]);
  });
  it("reads as a line in the customer's log", () => {
    expect(callLogText("Import", "2026-12-01", "In March")).toBe("Called about Import: nothing on our sailings since 01.12.2026 · In March");
    expect(callLogText("Import", "", "")).toBe("Called about Import: nothing on our sailings for four weeks");
  });
});
