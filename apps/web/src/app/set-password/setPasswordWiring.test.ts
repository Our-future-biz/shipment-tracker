import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = (file: string) => readFileSync(join(__dirname, file), "utf8");

describe("a handling agent's own password", () => {
  it("is set on a page open without a sign-in, whose address goes to no other site", () => {
    expect(source("../AppShell.tsx")).toMatch(/OPEN_PATHS = \[[^\]]*"\/set-password\/"/);
    expect(source("../../../next.config.ts")).toMatch(/source: "\/set-password\/:path\*",\s*headers: \[\{ key: "Referrer-Policy", value: "no-referrer" \}\]/);
    expect(source("../../hooks/usePasswordLink.ts")).not.toMatch(/[^c]api\.auth/);
  });

  it("is never typed by us: neither for a new account nor in the edit dialog", () => {
    const manager = source("../settings/_components/UsersManager.tsx");
    expect(manager).toMatch(/addRole === AGENT_ROLE \? \(\s*<div[^\n]*The agent sets its own password/);
    expect(manager).toMatch(/isAgentAccount\(editTarget\) \? \(\s*<div[^\n]*The agent changes its own password/);
    expect(manager).toMatch(/v\.role === AGENT_ROLE \? \{ agentCustomerId: v\.agentCustomerId \} : \{ password: v\.password/);
  });

  it("asks what becomes of the accounts of an agent replaced, only after the change is saved", () => {
    const dialog = source("../co-loading/_components/HandlingAgentSection.tsx");
    expect(dialog.indexOf("setReplaced({ customerId: shown")).toBeGreaterThan(dialog.indexOf("await save.mutateAsync"));
  });
});
