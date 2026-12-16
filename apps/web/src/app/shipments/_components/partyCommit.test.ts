import { describe, expect, it } from "vitest";
import { partyCommit } from "./partyCommit";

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
