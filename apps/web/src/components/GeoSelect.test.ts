import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ api: {} }));

import { codedOption, optionGroups, shownSearch } from "./GeoSelect";

// User council O1 / S10, owner's answer Q3: the code leads, so a long name cut by the list never hides it.
describe("codedOption", () => {
  it("shows the code before the name, and stores the place as Name (CODE)", () => {
    const option = codedOption("CNPVG", "Shanghai Pudong International Apt", "Shanghai Shi, CN");
    expect(option.value).toBe("Shanghai Pudong International Apt (CNPVG)");
    const text = renderToStaticMarkup(option.label as ReactElement).replace(/<[^>]+>/g, "");
    expect(text.indexOf("CNPVG")).toBeLessThan(text.indexOf("Shanghai Pudong"));
    expect(text).toContain("Shanghai Shi, CN");
  });

  it("leads with the country's flag, and leaves no gap for a country not known", () => {
    const flagged = renderToStaticMarkup(codedOption("CNPVG", "Shanghai", "CN", "CN").label as ReactElement);
    expect(flagged.indexOf("🇨🇳")).toBeGreaterThan(-1);
    expect(flagged.indexOf("🇨🇳")).toBeLessThan(flagged.indexOf("CNPVG"));
    expect(renderToStaticMarkup(codedOption("XZABC", "High seas", "", "XZ").label as ReactElement)).not.toContain("aria-hidden");
  });
});

// SA30-0738: "PORT OF HALIFAX, CANADA" stood in the closed box as its search word, "HALIFAX".
describe("shownSearch", () => {
  it("leaves a closed box to the whole stored text, and searches for its word once open", () => {
    expect(shownSearch("HALIFAX", true, false)).toBe("");
    expect(shownSearch("HALIFAX", true, true)).toBe("HALIFAX");
  });

  it("keeps what is typed in any other box", () => {
    expect(shownSearch("Ham", false, false)).toBe("Ham");
  });
});

describe("optionGroups", () => {
  const lists = { airports: ["PRG"], terminals: [], inland: ["CZMEL"], places: ["CZPRG"] };

  it("lists airports and terminals before the places, the empty groups left out", () => {
    expect(optionGroups(lists, false).map((g) => g.label)).toEqual(["Airports (IATA)", "Inland terminals", "Places (UN/LOCODE)"]);
  });

  // User council S22: a door pick-up or delivery place is a city more often than an airport.
  it("lists the places first with placesFirst", () => {
    expect(optionGroups(lists, true).map((g) => g.label)).toEqual(["Places (UN/LOCODE)", "Airports (IATA)", "Inland terminals"]);
  });
});
