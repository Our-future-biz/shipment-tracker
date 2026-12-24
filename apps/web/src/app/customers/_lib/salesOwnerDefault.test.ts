import { describe, expect, it } from "vitest";
import { isSalesDepartment } from "@/lib/departments";
import { defaultSalesOwner, salesOwnerChoices } from "./salesOwnerDefault";

const SALES = { id: "d1", name: "Air Sales CZ" };
const OPERATIONS = { id: "d2", name: "Sea export" };
const DEPARTMENTS = [SALES, OPERATIONS];
const ME = "u1";
const OTHER = { id: "u2", role: "user", departmentId: null };
const me = (role: string, departmentId: string | null) => [{ id: ME, role, departmentId }, OTHER];
const USERS = me("user", null);

describe("Add customer's Sales owner to start with (mock council R12)", () => {
  it("is the adder when they sit in Sales", () => {
    expect(defaultSalesOwner(ME, me("user", SALES.id), DEPARTMENTS)).toBe(ME);
  });

  it("is a manager or an admin who adds it, whatever their department", () => {
    expect(defaultSalesOwner(ME, me("manager", OPERATIONS.id), DEPARTMENTS)).toBe(ME);
    expect(defaultSalesOwner(ME, me("admin", null), DEPARTMENTS)).toBe(ME);
  });

  it("is nobody for a user outside Sales, or in no department", () => {
    expect(defaultSalesOwner(ME, me("user", OPERATIONS.id), DEPARTMENTS)).toBeNull();
    expect(defaultSalesOwner(ME, me("user", null), DEPARTMENTS)).toBeNull();
    expect(defaultSalesOwner(ME, me("user", SALES.id), [])).toBeNull();
  });

  it("is nobody for an adder who is none of the company's users (a superadmin working as it)", () => {
    expect(defaultSalesOwner("sa", USERS, DEPARTMENTS)).toBeNull();
    expect(defaultSalesOwner(null, USERS, DEPARTMENTS)).toBeNull();
  });

  it("is not known - not nobody - while the lists that tell it could not be read (OR30-1252)", () => {
    expect(defaultSalesOwner(ME, null, DEPARTMENTS)).toBeUndefined();
    expect(defaultSalesOwner(ME, me("user", SALES.id), null)).toBeUndefined();
    // Where the departments decide nothing, it is known without them.
    expect(defaultSalesOwner(ME, me("manager", SALES.id), null)).toBe(ME);
    expect(defaultSalesOwner(ME, me("user", null), null)).toBeNull();
  });

  it("tells a Sales department by its name, as the server does", () => {
    for (const name of ["Sales", " sales CZ ", "Air Sales", "Sales & Marketing"]) expect(isSalesDepartment(name)).toBe(true);
    for (const name of ["Salesforce admin", "Wholesales", "Sea export", "", null, undefined]) expect(isSalesDepartment(name)).toBe(false);
  });
});

describe("whom Add customer's Sales owner offers (system-21 mock council review)", () => {
  it("is every user of the company for a manager", () => {
    expect(salesOwnerChoices(ME, true, USERS)).toEqual(USERS);
  });

  it("is only the adder for anyone else - nobody stays a choice by clearing it", () => {
    expect(salesOwnerChoices(ME, false, USERS)).toEqual([USERS[0]]);
    // An adder who is none of the company's users (or not known yet) is offered nobody but nobody.
    expect(salesOwnerChoices("sa", false, USERS)).toEqual([]);
    expect(salesOwnerChoices(undefined, false, USERS)).toEqual([]);
  });
});
