import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import { describe, expect, it } from "vitest";
import {
  DAY_FORMATS,
  approveText,
  countText,
  datesProblem,
  directionsText,
  newestVersionText,
  notOfferedMark,
  portsAndDirectionsProblem,
  portsText,
  pricingNote,
  sameTariffFields,
  tariffFileProblem,
  tariffForText,
} from "./railTariffs";
import { TARIFF_PAGES, tariffSectionOf } from "./tariffPages";

describe("what a tariff is for", () => {
  it("names the ports, and shows a code it does not know as it is", () => {
    expect(portsText(["DEHAM", "DEBRV", "DEWVN"])).toBe("Hamburg, Bremerhaven, Wilhelmshaven");
    expect(portsText(["SIKOP", "PLGDN"])).toBe("Koper, PLGDN");
  });

  it("says import, export or both, whatever the order", () => {
    expect(directionsText(["import"])).toBe("Import");
    expect(directionsText(["export"])).toBe("Export");
    expect(directionsText(["export", "import"])).toBe("Import & export");
    expect(directionsText([])).toBe("");
  });

  it("joins both for a tariff picker", () => {
    expect(tariffForText({ ports: ["BEANR", "NLRTM"], directions: ["import", "export"] })).toBe("Antwerp, Rotterdam · Import & export");
    expect(tariffForText({ ports: [], directions: [] })).toBe("");
  });

  it("needs at least one port and one direction", () => {
    expect(portsAndDirectionsProblem({ ports: [], directions: ["import"] })).toBe("Choose at least one port");
    expect(portsAndDirectionsProblem({ ports: ["DEHAM"], directions: [] })).toBe("Choose import, export or both");
    expect(portsAndDirectionsProblem({ ports: ["DEHAM"], directions: ["export"] })).toBeNull();
  });
});

describe("an approved version's new dates", () => {
  const saved = { validFrom: "2026-05-01", validTo: "2026-05-31" };

  it("needs a start, and an end that is not before it", () => {
    expect(datesProblem({ validFrom: null, validTo: "2026-05-31" }, saved)).toBe("Pick the start date");
    expect(datesProblem({ validFrom: "2026-05-01", validTo: "2026-04-30" }, saved)).toBe("The end date is before the start date");
  });

  it("saves a one-day version, no end, or a changed end, but not the dates as they are", () => {
    expect(datesProblem({ validFrom: "2026-05-01", validTo: "2026-05-01" }, saved)).toBeNull();
    expect(datesProblem({ validFrom: "2026-05-01", validTo: null }, saved)).toBeNull();
    expect(datesProblem({ validFrom: "2026-05-01", validTo: "2026-06-30" }, saved)).toBeNull();
    expect(datesProblem(saved, saved)).toBe("Nothing changed yet");
  });
});

describe("a version as its page says it", () => {
  it("ends, starts later or prices; only an approved one says so", () => {
    const v = { status: "active" as const, validFrom: "2027-01-01", validTo: "2027-06-30" };
    expect(pricingNote(v, "2026-12-31")).toBe("starts later");
    expect(pricingNote(v, "2027-06-30")).toBeNull();
    expect(pricingNote(v, "2027-07-01")).toBe("ended");
    expect(pricingNote({ ...v, status: "draft" }, "2027-07-01")).toBeNull();
    expect(pricingNote({ ...v, status: "superseded" }, "2027-07-01")).toBeNull();
  });

  it("says before approving which versions end, start later, are replaced or stop it", () => {
    const open = approveText({ validFrom: "2027-01-01", validTo: null });
    expect(open).toContain("from 01.01.2027 with no end date");
    expect(open).toContain("one that starts on that day or later is replaced");
    const ended = approveText({ validFrom: "2027-01-01", validTo: "2027-06-30" });
    expect(ended).toContain("one that runs on after 30.06.2027 starts the day after it");
    expect(ended).toContain("one outside them stays as it is");
    expect(ended).toContain("the approval is refused");
  });

  it("counts one error as one", () => {
    expect([countText(1, "error"), countText(0, "error"), countText(1250, "warning")]).toEqual(["1 error", "0 errors", "1,250 warnings"]);
  });

  it("tells tariffs of one name apart by their newest version", () => {
    const v = { versionNo: 3, createdAt: "2026-12-02T10:05:00", validFrom: "2027-01-01", validTo: null };
    expect(newestVersionText([v, { ...v, versionNo: 2 }])).toBe("v3 uploaded 02.12.2026 10:05, valid from 01.01.2027");
    expect(newestVersionText([{ ...v, validFrom: null }])).toBe("v3 uploaded 02.12.2026 10:05, no dates");
    expect(newestVersionText([])).toBe("no versions");
  });
});

describe("a tariff's name and what it is for, edited", () => {
  it("is unchanged when the same ticks were made in another order", () => {
    const saved = { name: "Rail 2027", fields: { ports: ["DEHAM", "SIKOP"], directions: ["import"] } };
    expect(sameTariffFields({ name: "Rail 2027 ", fields: { ports: ["SIKOP", "DEHAM"], directions: ["import"] } }, saved)).toBe(true);
    expect(sameTariffFields({ ...saved, name: "Rail 2028" }, saved)).toBe(false);
    expect(sameTariffFields({ ...saved, fields: { ports: ["DEHAM"], directions: ["import"] } }, saved)).toBe(false);
  });
});

describe("a supplier whose prices are not offered", () => {
  it("is marked with why; one in use and approved is not", () => {
    expect(notOfferedMark({ inUse: true, approvalStatus: "" })).toBeNull();
    expect(notOfferedMark({ inUse: false, approvalStatus: "" })).toBe("Not in use");
    expect(notOfferedMark({ inUse: true, approvalStatus: "pending" })).toBe("Waiting for approval");
    expect(notOfferedMark({ inUse: true, approvalStatus: "declined" })).toBe("Declined");
  });
});

describe("a chosen file", () => {
  it("a little over the limit is not said to be exactly the limit", () => {
    expect(tariffFileProblem({ name: "a.xlsx", size: 10 * 1024 * 1024 })).toBeNull();
    expect(tariffFileProblem({ name: "a.xlsx", size: 10 * 1024 * 1024 + 1 })).toBe("The file is 10.01 MB; the limit is 10 MB.");
  });
});

describe("a typed date", () => {
  dayjs.extend(customParseFormat);
  // As antd's picker reads it: strictly, by the first format that fits.
  const read = (text: string) => DAY_FORMATS.map((f) => dayjs(text, f, true)).find((d) => d.isValid())?.format("YYYY-MM-DD");

  it("is read with or without its zeros", () => {
    for (const text of ["01.03.2027", "1.3.2027", "1. 3. 2027", "01.3.2027", "1.03.2027"]) expect(read(text)).toBe("2027-03-01");
    expect(read("31.2.2027")).toBeUndefined();
  });
});

describe("the section an address belongs to", () => {
  it("is the one its supplier is listed in", () => {
    expect(tariffSectionOf("/tariffs/collections/abc")).toBe(TARIFF_PAGES.collections);
    expect(tariffSectionOf("/tariffs")).toBeNull();
  });
});
