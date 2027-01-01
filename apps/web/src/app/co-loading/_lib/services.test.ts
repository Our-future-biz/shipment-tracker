import { describe, expect, it } from "vitest";
import { canManageServices, closedLine, isServiceShipment, routeOf, sameLaneWords, searchServices, serviceNowWords, tileLine, tilesInOrder } from "./services";
import * as services from "./services";

const shanghai = { name: "Import from Shanghai", serviceName: "ISHA", frequency: "weekly", direction: "import", mode: "sea_lcl", origin: "Shanghai (CNSHA)", destination: "", note: "" };
const ningbo = { name: "Import from Ningbo", serviceName: "", frequency: "", direction: "import", mode: "sea_fcl", origin: "Ningbo (CNNGB)", destination: "Hamburg (DEHAM)", note: "Weekly, Thursday cut-off" };
const air = { name: "Export to Chicago", serviceName: "Domestic", frequency: "ad_hoc", direction: "export", mode: "air", origin: "", destination: "Chicago (USCHI)", note: "" };

describe("Co-Loading's services", () => {
  it("have their handling agent at the far end: the origin of an import, the destination of an export", () => {
    expect([shanghai, air].map((s) => services.agentEnd(s.direction))).toEqual(["origin", "destination"]);
  });

  it("say their direction, mode and route on the tile", () => {
    expect(tileLine(shanghai)).toBe("ISHA · Weekly · Import · Sea LCL · From Shanghai (CNSHA)");
    expect(tileLine(ningbo)).toBe("Import · Sea FCL · Ningbo (CNNGB) → Hamburg (DEHAM)");
    expect(tileLine(air)).toBe("Domestic · Ad-hoc · Export · Air · To Chicago (USCHI)");
    expect(routeOf({ origin: "", destination: "" })).toBe("");
  });

  it("are searched by every word typed, in any field, whatever the case", () => {
    const all = [shanghai, ningbo, air];
    expect(searchServices(all, "")).toEqual(all);
    expect(searchServices(all, "  shanghai ")).toEqual([shanghai]);
    expect(searchServices(all, "import fcl")).toEqual([ningbo]);
    expect(searchServices(all, "thursday")).toEqual([ningbo]);
    expect(searchServices(all, "EXPORT")).toEqual([air]);
    // By its Service Name too.
    expect(searchServices(all, "isha")).toEqual([shanghai]);
    // And by how often it runs.
    expect(searchServices(all, "ad-hoc")).toEqual([air]);
    expect(searchServices(all, "weekly lcl")).toEqual([shanghai]);
    expect(searchServices(all, "import rotterdam")).toEqual([]);
    // Without its diacritics, either way.
    const weekly = { ...shanghai, note: "týdenní" };
    expect(searchServices([weekly, ningbo], "tydenni")).toEqual([weekly]);
    expect(searchServices(all, "Shánghai")).toEqual([shanghai]);
  });
});

describe("a service changed by a colleague while it is edited", () => {
  it("says the changed field as it is now, in the form's words", () => {
    expect(serviceNowWords(shanghai, "name")).toBe("Name is now Import from Shanghai");
    expect(serviceNowWords(shanghai, "frequency")).toBe("Frequency is now Weekly");
    expect(serviceNowWords(shanghai, "mode")).toBe("Mode is now Sea LCL");
    expect(serviceNowWords(shanghai, "note")).toBe("Note is now empty");
  });
});

describe("closing a Co-Loading service", () => {
  it("is for managers and higher, as New Service is", () => {
    for (const role of ["superadmin", "admin", "manager"]) expect(canManageServices(role)).toBe(true);
    for (const role of ["user", "", null, undefined]) expect(canManageServices(role)).toBe(false);
  });

  it("says when and by whom it was closed", () => {
    const fmt = (iso: string) => iso.slice(0, 10);
    expect(closedLine({ closedAt: "2026-11-23T08:00:00.000Z", closedByName: "Lukas Slavik" }, fmt)).toBe("Closed on 2026-11-23 by Lukas Slavik");
    expect(closedLine({ closedAt: "2026-11-23T08:00:00.000Z", closedByName: "" }, fmt)).toBe("Closed on 2026-11-23");
    // Just after midnight in Prague is the new day there, whatever the computer's own zone.
    expect(closedLine({ closedAt: "2026-11-23T23:30:00.000Z", closedByName: "" }, fmt)).toBe("Closed on 2026-11-24");
    expect(closedLine({ closedAt: null, closedByName: "" }, fmt)).toBe("");
  });

  it("puts a manager's closed tiles after the open ones", () => {
    const a = { id: "a", closedAt: null };
    const b = { id: "b", closedAt: "2026-11-23T08:00:00.000Z" };
    const c = { id: "c", closedAt: null };
    expect(tilesInOrder([a, b, c]).map((s) => s.id)).toEqual(["a", "c", "b"]);
  });
});

describe("a Co-Loading service's shipments", () => {
  it("are the ones with its Service Name, however it is written", () => {
    expect(isServiceShipment("ISHA", "ISHA")).toBe(true);
    expect(isServiceShipment(" isha ", "ISHA")).toBe(true);
    expect(isServiceShipment("Domestic", "ISHA")).toBe(false);
    expect(isServiceShipment("", "ISHA")).toBe(false);
    expect(isServiceShipment(null, "ISHA")).toBe(false);
  });

  it("are none for a service without a Service Name", () => {
    expect(isServiceShipment("", "")).toBe(false);
    expect(isServiceShipment("ISHA", " ")).toBe(false);
  });
});

describe("the trial notice is gone", () => {
  it("exports no trialNotice", () => {
    expect("trialNotice" in services).toBe(false);
  });
});

describe("two open services of one lane (Test Council S1-13)", () => {
  it("names the other one on the tile, and says nothing for a service alone on its lane", () => {
    expect(sameLaneWords({ sameLaneAs: "Shanghai second box" }, true)).toBe('"Shanghai second box" is open too and takes the same shipments: both count them as waiting. Close one of the two.');
    expect(sameLaneWords({}, true)).toBe("");
  });

  it("does not tell a user to close one, who cannot", () => {
    expect(sameLaneWords({ sameLaneAs: "Shanghai second box" }, false)).toMatch(/A manager can close one of the two\.$/);
  });
});

describe("a closed service's words", () => {
  it("say what can still be done, to a manager and to a user", () => {
    expect(services.closedServiceWords(true)).toMatch(/until you reopen it\. The Service and Money sections of Settings still work/);
    expect(services.closedServiceWords(false)).toMatch(/until a manager reopens it\./);
    expect(services.closedServiceWords(false)).not.toMatch(/Money|box costs/i);
    expect(services.closedSailingWords(true)).toMatch(/Box costs, customers told and screenings can still be recorded\.$/);
    expect(services.closedSailingWords(false)).not.toMatch(/box costs/i);
  });
});

describe("the Service Name, direction and mode in Edit service", () => {
  it("wait for the sailings, stay locked when those could not be read, and open for a service without any", () => {
    expect(services.laneLock({ isLoading: true, isError: false, sailings: [] })).toBe("reading");
    expect(services.laneLock({ isLoading: false, isError: true, sailings: [] })).toBe("failed");
    expect(services.laneLock({ isLoading: false, isError: false, sailings: [{}] })).toBe("sailings");
    // Read before and a later refresh failed: the sailings are there all the same.
    expect(services.laneLock({ isLoading: false, isError: true, sailings: [{}] })).toBe("sailings");
    expect(services.laneLock({ isLoading: false, isError: false, sailings: [] })).toBeNull();
    // Only a service with sailings is said to have them.
    expect(services.LANE_LOCK_WORDS.reading).not.toMatch(/once the service has sailings/);
    expect(services.LANE_LOCK_WORDS.failed).toMatch(/could not be/);
  });
});
