import { describe, expect, it } from "vitest";
import { coveredUntil, supplierCoveredUntil } from "../lib/tariffCoverage";

const v = (validFrom: string, validTo: string | null, status = "active") => ({ status, validFrom, validTo }) as never;
const TODAY = "2026-11-04";

describe("the last day a supplier's tariffs cover (Council Review 5, K12)", () => {
  it("is the end of the version pricing today when nothing follows it", () => {
    expect(coveredUntil([v("2026-10-01", "2026-11-20")], TODAY)).toBe("2026-11-20");
  });

  it("goes on through a version that starts by the next day, however many follow", () => {
    expect(coveredUntil([v("2026-10-01", "2026-11-20"), v("2026-11-21", "2026-12-31"), v("2027-01-01", "2027-03-31")], TODAY)).toBe("2027-03-31");
    // An overlap carries on too; a gap of a day stops it.
    expect(coveredUntil([v("2026-10-01", "2026-11-20"), v("2026-11-15", "2026-12-31")], TODAY)).toBe("2026-12-31");
    expect(coveredUntil([v("2026-10-01", "2026-11-20"), v("2026-11-22", "2026-12-31")], TODAY)).toBe("2026-11-20");
  });

  it("has no end once a version pricing on or following never ends", () => {
    expect(coveredUntil([v("2026-10-01", "2026-11-20"), v("2026-01-01", null)], TODAY)).toBeNull();
    expect(coveredUntil([v("2026-10-01", "2026-11-20"), v("2026-11-21", null)], TODAY)).toBeNull();
  });

  it("leaves out drafts and versions that are not active, and is null when nothing prices today", () => {
    expect(coveredUntil([v("2026-10-01", "2026-11-20"), v("2026-11-21", "2026-12-31", "draft")], TODAY)).toBe("2026-11-20");
    expect(coveredUntil([v("2026-12-01", "2026-12-31")], TODAY)).toBeNull();
  });
});

describe("the last day everything a supplier prices goes on", () => {
  const tariff = (id: string, over: object) => ({ id, mode: "rail", ports: ["DEHAM"], directions: ["import"], freightModes: [], ...over }) as never;
  const of = (tariffId: string, validFrom: string, validTo: string | null) => ({ tariffId, status: "active", validFrom, validTo }) as never;

  it("is the soonest end among its ports and directions, not hidden by one that goes on", () => {
    const tariffs = [tariff("a", {}), tariff("b", { ports: ["SIKOP"] }), tariff("c", { directions: ["export"] })];
    expect(supplierCoveredUntil(tariffs, [of("a", "2026-01-01", null), of("b", "2026-01-01", "2026-12-31"), of("c", "2026-01-01", "2026-11-30")], TODAY)).toBe("2026-11-30");
    expect(supplierCoveredUntil(tariffs, [of("a", "2026-01-01", null)], TODAY)).toBeNull();
  });

  it("goes on through another tariff for the same port and direction", () => {
    const tariffs = [tariff("a", {}), tariff("b", { ports: ["DEHAM", "SIKOP"] })];
    expect(supplierCoveredUntil(tariffs, [of("a", "2026-01-01", "2026-12-31"), of("b", "2027-01-01", "2027-06-30")], TODAY)).toBe("2027-06-30");
  });

  it("counts a collections tariff by its freight, an ocean tariff by itself", () => {
    const collections = [tariff("a", { mode: "collection", ports: [], freightModes: ["sea_lcl"] }), tariff("b", { mode: "collection", ports: [], freightModes: ["sea_lcl", "air"] })];
    expect(supplierCoveredUntil(collections, [of("a", "2026-01-01", null), of("b", "2026-01-01", "2026-12-31")], TODAY)).toBe("2026-12-31");
    const ocean = [tariff("a", { mode: "ocean", ports: [] }), tariff("b", { mode: "ocean", ports: [] })];
    expect(supplierCoveredUntil(ocean, [of("a", "2026-01-01", null), of("b", "2026-01-01", "2026-12-31")], TODAY)).toBe("2026-12-31");
  });
});
