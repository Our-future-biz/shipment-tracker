import { describe, expect, it } from "vitest";
import { accessWords, accountsOfAgent, agentAccountsLine } from "./agentAccess";

const access = (more = {}) => ({ password: "own" as const, linkExpiresAt: null, lastSignedInAt: null, ...more });
const account = (more = {}) => ({ role: "agent", agentCustomerId: "c1", access: access(), ...more });
const now = new Date("2026-12-31T10:00:00Z");

describe("a handling agent's accounts", () => {
  it("are those of its company, and nobody else's", () => {
    const users = [account(), account({ agentCustomerId: "c2" }), account({ role: "user", agentCustomerId: null })];
    expect(accountsOfAgent(users, "c1")).toEqual([users[0]]);
    expect(accountsOfAgent(users, null)).toEqual([]);
  });

  it("are said with the last sign-in of them all, and those that cannot sign in yet", () => {
    expect(agentAccountsLine([])).toBeNull();
    expect(agentAccountsLine([account()])).toBe("1 account, no sign-in recorded yet");
    expect(
      agentAccountsLine([
        account({ access: access({ lastSignedInAt: "2026-12-30T10:00:00.000Z" }) }),
        account({ access: access({ lastSignedInAt: "2026-12-28T10:00:00.000Z" }) }),
        account({ access: access({ password: "none" }) }),
      ]),
    ).toBe("3 accounts, last signed in on 30.12.2026 · 1 without a password yet");
  });

  it("say in the users list what is left to do", () => {
    expect(accessWords(access({ password: "none", linkExpiresAt: "2027-01-02T10:00:00Z" }), now)).toMatchObject({ warn: false, text: expect.stringContaining("the link is valid until") });
    expect(accessWords(access({ password: "none", linkExpiresAt: "2026-12-30T10:00:00Z" }), now)).toMatchObject({ warn: true, text: expect.stringContaining("Make a new link") });
    expect(accessWords(access({ password: "ours" }), now)).toMatchObject({ warn: true, text: expect.stringContaining("typed by us") });
    expect(accessWords(access(), now)).toEqual({ warn: false, text: "No sign-in recorded yet" });
  });
});
