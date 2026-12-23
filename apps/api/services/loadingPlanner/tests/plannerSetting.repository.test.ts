import { drizzle } from "drizzle-orm/node-postgres";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The settings' statements, built for real and handed to a stand-in for the database that records
// them. What Postgres makes of them is not checked here.
const asked = vi.hoisted(() => ({ statements: [] as { text: string; values: unknown[] }[] }));
vi.mock("../db/db", () => ({
  db: drizzle({
    query: async (query: { text: string }, values: unknown[]) => {
      asked.statements.push({ text: query.text, values });
      return { rows: [] };
    },
  } as never),
}));

import { DEFAULT_SETTINGS } from "../lib/clearance";
import { plannerSettingRepository } from "../repositories/plannerSetting.repository";

const COMPANY = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const last = () => asked.statements.at(-1)!;

beforeEach(() => {
  asked.statements = [];
});

describe("saving the settings (LP30-2314)", () => {
  it("changes the company's row only while it is the version the editor started from", async () => {
    await expect(plannerSettingRepository.save(COMPANY, DEFAULT_SETTINGS, USER, new Date("2026-12-23T08:00:00.123Z"))).resolves.toBeNull();
    expect(last().text).toMatch(/^update "planner_setting" set .* where .*"company_id" = \$\d+ and .*"updated_at"/);
    expect(last().values).toContain(COMPANY);
  });

  it("writes the first settings only while there are none", async () => {
    await expect(plannerSettingRepository.save(COMPANY, DEFAULT_SETTINGS, USER, null)).resolves.toBeNull();
    expect(last().text).toMatch(/^insert into "planner_setting" .*on conflict .*do nothing/);
  });

  it("lays them over whatever there is for a screen that does not say its version", async () => {
    await plannerSettingRepository.save(COMPANY, DEFAULT_SETTINGS, USER);
    expect(last().text).toMatch(/on conflict \("company_id"\) do update set /);
  });
});
