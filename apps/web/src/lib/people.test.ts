import { describe, expect, it } from "vitest";
import { isUnlinkedPerson, offeredUsers, sortedUsers, userByEmail, userMatches } from "./people";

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
    const withHand = [...users, { id: "u4", email: "petr@ourfuture.biz", displayName: "Petr", role: "warehouse" }, { id: "u5", email: "eva@ourfuture.biz", displayName: "Eva", role: "user" }];
    expect(offeredUsers(withHand).map((u) => u.id)).toEqual(["u1", "u2", "u3", "u5"]);
    expect(sortedUsers(withHand).map((u) => u.displayName)).toEqual(["Eva", "Lukáš", "Marek", "Martin"]);
    // Stored before, or a stamp's name: still a user, never marked as "not a user".
    expect(userByEmail("petr@ourfuture.biz", withHand)?.id).toBe("u4");
    expect(isUnlinkedPerson("petr@ourfuture.biz", withHand)).toBe(false);
    // The list handed in is not changed.
    expect(withHand).toHaveLength(5);
  });
});
