import { describe, expect, it } from "vitest";
import { companyPersonEmail, isUnlinkedPerson, offeredUsers, personTrouble, quoteOwnerShown, sortedUsers, userByEmail, userMatches, warehouseRoleWarning } from "./people";

const users = [
  { id: "u1", email: "lukas@ourfuture.biz", displayName: "Lukáš" },
  { id: "u2", email: "martin@ourfuture.biz", displayName: "Martin" },
  { id: "u3", email: "marek@ourfuture.biz", displayName: "Marek" },
];

describe("people", () => {
  it("finds a user by e-mail in any case", () => {
    expect(userByEmail(" LUKAS@ourfuture.biz", users)?.id).toBe("u1");
    expect(userByEmail("Lukáš", users)).toBeNull();
    expect(userByEmail("", users)).toBeNull();
  });

  it("tells an old name or free text from a picked user", () => {
    expect(isUnlinkedPerson("Lukáš", users)).toBe(true);
    expect(isUnlinkedPerson("martin@ourfuture.biz", users)).toBe(false);
    expect(isUnlinkedPerson("", users)).toBe(false);
  });

  it("matches what was typed against the name and the e-mail, ignoring accents", () => {
    expect(userMatches(users[0]!, "lukas")).toBe(true);
    expect(userMatches(users[0]!, "Lukáš")).toBe(true);
    expect(userMatches(users[1]!, "martin@our")).toBe(true);
    expect(userMatches(users[2]!, "martin")).toBe(false);
  });

  it("lists users by name", () => {
    expect(sortedUsers(users).map((u) => u.displayName)).toEqual(["Lukáš", "Marek", "Martin"]);
  });

  // Test Council S4-Q4: a warehouse hand picked as Person in Charge was tagged in lines they can never open.
  it("does not offer a warehouse account in a picker or a tag list, but still knows it by e-mail", () => {
    const withHand = [...users, { id: "u4", email: "petr@ourfuture.biz", displayName: "Petr", role: "warehouse" }, { id: "u6", email: "agent@agency.example", displayName: "Agent", role: "agent" }, { id: "u5", email: "eva@ourfuture.biz", displayName: "Eva", role: "user" }];
    expect(offeredUsers(withHand).map((u) => u.id)).toEqual(["u1", "u2", "u3", "u5"]);
    expect(sortedUsers(withHand).map((u) => u.displayName)).toEqual(["Eva", "Lukáš", "Marek", "Martin"]);
    // Stored before, or a stamp's name: still a user, never marked as "not a user".
    expect(userByEmail("petr@ourfuture.biz", withHand)?.id).toBe("u4");
    expect(isUnlinkedPerson("petr@ourfuture.biz", withHand)).toBe(false);
    // Named on a job they are marked all the same: somebody who can open it is to be picked.
    expect(["petr@ourfuture.biz", "eva@ourfuture.biz", "Petr", ""].map((v) => personTrouble(v, withHand))).toEqual(["has a warehouse account, which can't open this", null, "is not a user", null]);
    expect(personTrouble("petr@ourfuture.biz", withHand, true)).toBeNull();
    // The list handed in is not changed.
    expect(withHand).toHaveLength(6);
  });
});

// Test run of system-29, #38: the Quote card named an owner who had left the company.
describe("a person of the company by e-mail or name", () => {
  const users = [
    { id: "1", email: "jana@cto.cz", displayName: "Jana Nováková" },
    { id: "2", email: "petr@cto.cz", displayName: "Petr Malý" },
    { id: "3", email: "petr2@cto.cz", displayName: "Petr Malý" },
    { id: "4", email: "noname@cto.cz", displayName: "" },
  ];

  it("is their e-mail; nobody for one who has left, for nothing and for a name two have", () => {
    expect(companyPersonEmail("JANA@cto.cz", users)).toBe("jana@cto.cz");
    expect(companyPersonEmail("jana novakova", users)).toBe("jana@cto.cz");
    expect(companyPersonEmail("left@cto.cz", users)).toBe("");
    expect(companyPersonEmail("Petr Malý", users)).toBe("");
    expect(companyPersonEmail("", users)).toBe("");
    expect(companyPersonEmail(undefined, users)).toBe("");
  });

  it("is the quote's owner as the shipment names them: one who has left only while the shipment does too", () => {
    expect(quoteOwnerShown("left@cto.cz", "", users)).toBe("");
    expect(quoteOwnerShown("left@cto.cz", "LEFT@cto.cz", users)).toBe("left@cto.cz");
    expect(quoteOwnerShown("left@cto.cz", "petr@cto.cz", users)).toBe("");
    expect(quoteOwnerShown("Jana Nováková", "petr@cto.cz", users)).toBe("jana@cto.cz");
    expect(quoteOwnerShown(undefined, "", users)).toBe("");
  });
});

// Test run MJ31, fault 12: the role was changed without a word on the jobs that still name the person.
describe("warehouseRoleWarning", () => {
  it("says where the person is still named, jobs and master jobs", () => {
    expect(warehouseRoleWarning({ handledBy: 2, covers: 1, masterHandledBy: 1, masterCovers: 3 })).toBe(
      "This person is named on 2 active jobs in Handled By, 1 active job in Holiday Cover, 1 master job in Handled By, 3 master jobs in Holiday Cover. A warehouse account cannot open them: a manager names somebody else there",
    );
    expect(warehouseRoleWarning({ handledBy: 0, covers: 0, masterHandledBy: 1 })).toContain("named on 1 master job in Handled By.");
  });
  it("is nothing when no job names them", () => {
    expect(warehouseRoleWarning({ handledBy: 0, covers: 0 })).toBeNull();
  });
});
