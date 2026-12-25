import { describe, expect, it } from "vitest";
import { companyOptions, lookUpParty, partyChanged, partyCommit, tabOut } from "./partyCommit";

describe("companyOptions", () => {
  it("gives the list no value that begins with a typed text: it would mark that company by itself", () => {
    const [option] = companyOptions([{ id: "c1", companyName: "RT K Alfa GmbH", roles: [] }]);
    expect(option).toEqual({ value: "\nc1", id: "c1", label: "RT K Alfa GmbH" });
  });
});

describe("tabOut", () => {
  const press = (marked: boolean) => {
    const done: string[] = [];
    // The browser's one event, told on by React as two: one on the way in (this box), one on the way out (the list).
    const nativeEvent = { preventDefault: () => void done.push("focus held back") };
    tabOut({ stopPropagation: () => void done.push("kept from the list"), nativeEvent }, marked);
    // What the list does with a Tab it is told of.
    if (!done.includes("kept from the list")) nativeEvent.preventDefault();
    return done;
  };

  it("lets the focus go on, and tells the list only when a company is marked", () => {
    expect(press(false)).toEqual(["kept from the list"]);
    expect(press(true)).toEqual([]);
  });
});

describe("lookUpParty", () => {
  const alfa = { id: "c1", companyName: "Alfa GmbH", roles: ["customer"] };

  it("links a full name once the companies have answered", async () => {
    expect(await lookUpParty(" alfa gmbh ", { name: "" }, async () => [alfa], true)).toEqual({ result: { kind: "set", name: "alfa gmbh", customerId: "c1" }, unread: false });
  });

  it("keeps the typed name when they could not be read, and says so", async () => {
    expect(await lookUpParty("Alfa GmbH", { name: "" }, () => Promise.reject(new Error("offline")), true)).toEqual({
      result: { kind: "set", name: "Alfa GmbH", customerId: null },
      unread: true,
    });
  });

  it("asks nothing for an emptied field or a linked name left as it was", async () => {
    const never = () => Promise.reject(new Error("asked"));
    expect((await lookUpParty(" ", { name: "Alfa GmbH", customerId: "c1" }, never, true)).unread).toBe(false);
    expect(await lookUpParty("Alfa GmbH", { name: "Alfa GmbH", customerId: "c1" }, never, true)).toEqual({ result: { kind: "set", name: "Alfa GmbH", customerId: "c1" }, unread: false });
  });
});

describe("partyChanged", () => {
  it("is another name or another link, not the same party left as it was", () => {
    expect(partyChanged({ name: "Acme", customerId: "c1" }, { name: "Acme ", customerId: "c1" })).toBe(false);
    expect(partyChanged({ name: "Acme", customerId: null }, { name: "Acme" })).toBe(false);
    expect(partyChanged({ name: "Acme", customerId: null }, { name: "Acme", customerId: "" })).toBe(false);
    expect(partyChanged({ name: "Acme", customerId: "c1" }, { name: "Acme" })).toBe(true);
    expect(partyChanged({ name: "Beta", customerId: null }, { name: "Acme" })).toBe(true);
  });
});

const acme = { id: "c1", companyName: "Acme s.r.o.", roles: ["customer"] };
const haul = { id: "s1", companyName: "Haul Trans", roles: ["haulier"] };
const both = { id: "b1", companyName: "Both Co", roles: ["customer", "haulier"] };
const all = [acme, haul, both];

describe("partyCommit", () => {
  it("keeps the link of an unchanged name", () => {
    expect(partyCommit(" Acme s.r.o. ", { name: "Acme s.r.o.", customerId: "old" }, all, true)).toEqual({ kind: "set", name: "Acme s.r.o.", customerId: "old" });
  });

  it("links an exact name, in any case", () => {
    expect(partyCommit("acme S.R.O.", { name: "", customerId: null }, all, true)).toEqual({ kind: "set", name: "acme S.R.O.", customerId: "c1" });
    expect(partyCommit("Both Co", { name: "", customerId: null }, all, true)).toMatchObject({ customerId: "b1" });
  });

  it("refuses a supplier's exact name as the Customer rather than save it unlinked (SHP-0168)", () => {
    expect(partyCommit("Haul Trans", { name: "Acme s.r.o.", customerId: "c1" }, all, true)).toEqual({ kind: "refuse", companyName: "Haul Trans" });
  });

  it("leaves an unchanged, unlinked supplier's name as it is rather than refuse it", () => {
    expect(partyCommit("Haul Trans", { name: "Haul Trans", customerId: null }, all, true)).toEqual({ kind: "set", name: "Haul Trans", customerId: null });
  });

  it("links an unchanged, unlinked name to the customer of that exact name", () => {
    expect(partyCommit("Acme s.r.o.", { name: "Acme s.r.o.", customerId: null }, all, true)).toEqual({ kind: "set", name: "Acme s.r.o.", customerId: "c1" });
  });

  it("links a supplier as a shipper or consignee", () => {
    expect(partyCommit("Haul Trans", { name: "", customerId: null }, all, false)).toEqual({ kind: "set", name: "Haul Trans", customerId: "s1" });
  });

  it("keeps a name not in the database as free text", () => {
    expect(partyCommit("Nobody Ltd", { name: "Acme s.r.o.", customerId: "c1" }, all, true)).toEqual({ kind: "set", name: "Nobody Ltd", customerId: null });
    expect(partyCommit("", { name: "Acme s.r.o.", customerId: "c1" }, all, true)).toEqual({ kind: "set", name: "", customerId: null });
  });
});
