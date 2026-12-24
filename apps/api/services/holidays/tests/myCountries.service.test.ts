import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({ get: vi.fn(), change: vi.fn() }));
vi.mock("../repositories/holidayCountryPref.repository", () => ({ holidayCountryPrefRepository: repo }));
vi.mock("encore.dev/api", () => ({ APIError: { invalidArgument: (m: string) => Object.assign(new Error(m), { code: "invalid_argument" }) } }));

import { cleanCountries, mergedCountries, myCountriesService } from "../services/myCountries.service";

let kept: string[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  kept = [];
  repo.change.mockImplementation(async (_company: string, _user: string, next: (kept: string[]) => string[]) => (kept = next(kept)));
});

describe("my countries", () => {
  it("keeps each country once, trimmed and in order, and drops empty ones", async () => {
    expect(cleanCountries([" Germany", "Austria", "Germany ", ""])).toEqual(["Austria", "Germany"]);
    await expect(myCountriesService.set("c1", "u1", ["Slovakia", "Austria"])).resolves.toEqual(["Austria", "Slovakia"]);
    expect(kept).toEqual(["Austria", "Slovakia"]);
  });

  it("keeps an empty list: a user who never picked", async () => {
    await myCountriesService.set("c1", "u1", []);
    expect(kept).toEqual([]);
  });

  it("refuses a name too long", async () => {
    await expect(myCountriesService.set("c1", "u1", ["x".repeat(101)])).rejects.toMatchObject({ code: "invalid_argument" });
    expect(repo.change).not.toHaveBeenCalled();
  });

  it("keeps a country under one name, whatever it was picked as", () => {
    expect(cleanCountries(["Deutschland", "Germany", "SI", "*all countries"])).toEqual(["*all countries", "Germany", "Slovenia"]);
  });

  it("adds a page's change to what was picked elsewhere since", async () => {
    kept = ["Austria", "Germany", "Poland"]; // Poland picked in another tab
    await expect(myCountriesService.set("c1", "u1", ["Germany", "Italy"], ["Austria", "Germany"])).resolves.toEqual(["Germany", "Italy", "Poland"]);
    expect(mergedCountries(["Germany"], ["Austria", "Germany"], ["Austria"])).toEqual(["*no other country"]);
    expect(mergedCountries(["*all countries"], ["Germany"], ["Austria"])).toEqual(["Austria"]);
    expect(mergedCountries(["Austria"], ["Austria"], ["*no other country"])).toEqual(["*no other country"]);
    // The last one it knew of taken out, or a first one picked, on a page that has not seen France.
    expect(mergedCountries(["France", "Germany"], ["Germany"], ["*no other country"])).toEqual(["France"]);
    expect(mergedCountries(["France"], ["*no other country"], ["Austria"])).toEqual(["Austria", "France"]);
    expect(mergedCountries(["*no other country"], ["Germany"], ["Austria", "Germany"])).toEqual(["Austria"]);
    expect(mergedCountries(["France"], ["Germany"], ["*all countries"])).toEqual(["*all countries"]);
  });
});
