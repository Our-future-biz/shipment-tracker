import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("./encoreApi.stub"));

import { matchUser, requireUserEmail, userByEmail } from "../personPick";

const users = [
  { id: "u1", email: "lukas@ourfuture.biz", displayName: "Lukáš" },
  { id: "u2", email: "martin@ourfuture.biz", displayName: "Martin" },
  { id: "u3", email: "marek@ourfuture.biz", displayName: "Marek" },
  { id: "u4", email: "petr.novak@ourfuture.biz", displayName: "Petr" },
  { id: "u5", email: "petr.svoboda@ourfuture.biz", displayName: "Petr" },
];

describe("a picked person", () => {
  it("is stored as the user's e-mail, lower-cased", () => {
    expect(requireUserEmail(" Lukas@OurFuture.biz ", "Person In Charge", users)).toBe("lukas@ourfuture.biz");
    expect(requireUserEmail("", "Person In Charge", users)).toBe("");
    expect(requireUserEmail(undefined, "Person In Charge", users)).toBe("");
  });

  it("is refused when it is not the e-mail of a user of the company", () => {
    expect(() => requireUserEmail("Lukáš", "Person In Charge", users)).toThrow("Person In Charge: pick a user of the company");
    expect(() => requireUserEmail("someone@else.com", "Holiday Cover", users)).toThrow("Holiday Cover: pick a user of the company");
  });

  // Test Council S4-Q4: only the web kept a hand out of the pickers; a request naming one stored it, and the hand
  // was tagged in chat and bell lines its floor-mode account can never open.
  it("is refused when it is a warehouse account, naming the field and the hand", () => {
    const withHand = [...users, { id: "u6", email: "karel.sklad@ourfuture.biz", displayName: "Karel", role: "warehouse" }];
    expect(() => requireUserEmail("karel.sklad@ourfuture.biz", "Person In Charge", withHand)).toThrow(
      "Person In Charge: Karel has a warehouse account, which works in the warehouse only - pick another user of the company",
    );
    expect(() => requireUserEmail(" KAREL.SKLAD@ourfuture.biz ", "Holiday Cover", withHand)).toThrow(/^Holiday Cover: Karel has a warehouse account/);
    // Every other role is picked as before.
    const staff = ["superadmin", "admin", "manager", "user"].map((role, i) => ({ id: `s${i}`, email: `${role}@ourfuture.biz`, displayName: role, role }));
    for (const u of staff) expect(requireUserEmail(u.email, "Person In Charge", staff)).toBe(u.email);
  });

  it("is found by e-mail only through userByEmail", () => {
    expect(userByEmail("MARTIN@ourfuture.biz", users)?.id).toBe("u2");
    expect(userByEmail("Martin", users)).toBeNull();
  });
});

describe("an old typed value", () => {
  it("means the one user with that name, e-mail or e-mail name, without regard to case or accents", () => {
    expect(matchUser("Lukáš", users)?.email).toBe("lukas@ourfuture.biz");
    expect(matchUser("lukas", users)?.email).toBe("lukas@ourfuture.biz");
    expect(matchUser(" martin ", users)?.email).toBe("martin@ourfuture.biz");
    expect(matchUser("petr.novak", users)?.email).toBe("petr.novak@ourfuture.biz");
  });

  it("means nobody when it fits no user or more than one", () => {
    expect(matchUser("Petr", users)).toBeNull();
    expect(matchUser("Pepa", users)).toBeNull();
    expect(matchUser("", users)).toBeNull();
  });

  // The people-normalize backfills (and an old quote's owner) take what matchUser gives: a hand matched there was
  // stored as Person in Charge, an owner or an author, as requireUserEmail refuses it to be picked.
  it("never means a warehouse account: a name, e-mail name or e-mail that fits a hand stays unmatched", () => {
    const hand = { id: "u6", email: "karel.sklad@ourfuture.biz", displayName: "Karel", role: "warehouse" };
    const withHand = [...users, hand];
    for (const typed of ["Karel", " karel ", "karel.sklad", "KAREL.SKLAD@ourfuture.biz", "karel.sklad@ourfuture.biz"]) {
      expect(matchUser(typed, withHand), typed).toBeNull();
    }
    // A name a hand shares with one office user is not given to the office user: the old record may mean the hand.
    const sameName = [...withHand, { id: "u7", email: "karel.novy@ourfuture.biz", displayName: "Karel", role: "user" }];
    expect(matchUser("Karel", sameName)).toBeNull();
    expect(matchUser("karel.novy", sameName)?.email).toBe("karel.novy@ourfuture.biz");
    // Every other role is matched as before.
    for (const role of ["superadmin", "admin", "manager", "user"]) expect(matchUser("Karel", [...users, { ...hand, role }])?.id, role).toBe("u6");
  });
});
