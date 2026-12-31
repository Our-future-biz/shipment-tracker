import { describe, expect, it } from "vitest";
import { agentAccess, codeMail, hashCode, maskedEmail, newCode, passwordLinkMail, passwordLinkUrl } from "../lib/agentAccess";

const at = new Date("2026-12-31T10:00:00Z");
const row = { role: "agent", passwordHash: "x", passwordOwnAt: at, lastSignedInAt: at };

describe("a handling agent's access", () => {
  it("says whose the password is, and nothing of anybody but an agent", () => {
    expect(agentAccess(row, null)).toEqual({ password: "own", linkExpiresAt: null, lastSignedInAt: at.toISOString() });
    expect(agentAccess({ ...row, passwordOwnAt: null }, null)?.password).toBe("ours");
    expect(agentAccess({ ...row, passwordHash: "", passwordOwnAt: null, lastSignedInAt: null }, at)).toEqual({ password: "none", linkExpiresAt: at.toISOString(), lastSignedInAt: null });
    expect(agentAccess({ ...row, role: "user" }, null)).toBeNull();
  });

  it("makes codes of six digits, hashed with the page's token", () => {
    for (let i = 0; i < 200; i++) expect(newCode()).toMatch(/^\d{6}$/);
    expect(hashCode("a", "000001")).not.toBe(hashCode("b", "000001"));
  });

  it("hides the mailbox's name, and puts the link and the code in the e-mails", () => {
    expect(maskedEmail("wei@agency.example")).toBe("w***@agency.example");
    expect(maskedEmail("nothing")).toBe("***");
    const url = passwordLinkUrl("https://app.example", "tok");
    expect(url).toBe("https://app.example/set-password/tok");
    expect(passwordLinkMail("a@b.example", "Firma", url).text).toContain(url);
    expect(codeMail("a@b.example", "012345").text).toContain("012345");
  });
});
