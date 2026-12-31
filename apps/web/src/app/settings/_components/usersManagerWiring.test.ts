import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = (file: string) => readFileSync(join(__dirname, file), "utf8");

describe("an agent's company in the users list", () => {
  const manager = source("UsersManager.tsx");

  // It was looked up in the company the superadmin works as: "Company not found", and a pick the server refuses.
  it("is neither looked up nor picked for the users of another company than the one worked as", () => {
    expect(source("../../platform/companies/[companyId]/page.tsx")).toMatch(/otherCompany=\{!isOwnCompany\}/);
    expect(manager.match(/<AgentCompanyName /g)).toHaveLength(1);
    expect(manager).toMatch(/\{otherCompany \? "[^"]+" : <AgentCompanyName /);
    expect(manager.match(/<AgentCompanySelect /g)).toHaveLength(1);
    expect(manager).toMatch(/const agentCompanyField = otherCompany \? \(\s*<div[^\n]*switch to this company in the header first\.<\/div>\s*\) : \(\s*<Form\.Item name="agentCustomerId"/);
  });

  it("is picked among the approved handling agents, as the server takes no other", () => {
    expect(manager).toMatch(/<AgentCompanySelect handlingAgents \/>/);
  });
});
