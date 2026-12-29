import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  canManageServices,
  checkServiceInput,
  CO_LOADING_FREQUENCIES,
  CO_LOADING_SERVICE_NAMES,
  closedServiceError,
  CO_LOADING_MANAGER_ROLES,
  NAME_MAX,
  NOTE_MAX,
  serviceEditProblem,
  servicesSeenBy,
} from "../lib/coLoadingService";
import { LINK_REASON_MAX, MOVE_REASON_MAX, VESSEL_MAX, VOYAGE_MAX } from "../lib/coLoadingSailing";
import { REMOVAL_REASON_MAX, SCREENING_REASON_MAX } from "../lib/coLoadingLoadState";
import { TYPED_NAME_MAX } from "../lib/coLoadingScreening";
import { SCREENING_LISTS_MAX, SCREENING_NOTE_MAX } from "../../../lib/screening";

describe("a Co-Loading service", () => {
  it("is saved trimmed, the optional fields empty when left out", () => {
    expect(checkServiceInput({ name: "  Import   from Ningbo ", serviceName: " ISHA ", frequency: "bi_weekly", direction: "import", mode: "sea_lcl", origin: " Ningbo (CNNGB) " })).toEqual({
      values: { name: "Import from Ningbo", serviceName: "ISHA", frequency: "bi_weekly", direction: "import", mode: "sea_lcl", origin: "Ningbo (CNNGB)", destination: "", note: "" },
    });
  });

  it("takes a note of 1,000 characters, Czech ones too, and refuses a longer one in words (COL-0037)", () => {
    const service = { name: "A", serviceName: "ISHA", frequency: "weekly", direction: "import", mode: "air" };
    const czech = "Příliš žluťoučký kůň úpěl ďábelské ódy. ".repeat(25).slice(0, NOTE_MAX);
    expect(Buffer.byteLength(czech)).toBeGreaterThan(NOTE_MAX);
    expect(checkServiceInput({ ...service, note: czech })).toMatchObject({ values: { note: czech.trim() } });
    expect(checkServiceInput({ ...service, note: `${czech}x` })).toEqual({ error: "The note can be at most 1,000 characters." });
  });

  it("lets the API take every Co-Loading text its rule counts in characters, however many bytes each character is (COL-0037)", () => {
    // Encore's MaxLen counts bytes: a Czech letter is two, so a limit of as many bytes as characters refuses Czech text the rule takes.
    const source = (file: string) => readFileSync(new URL(`../controllers/${file}`, import.meta.url), "utf8");
    // `field` as declared: "note?" for an optional one.
    const maxLen = (file: string, field: string) => [...source(file).matchAll(new RegExp(`\\b${field.replace("?", "\\?")}: string & MaxLen<(\\d+)>`, "g"))].map((m) => Number(m[1]));
    const fields: [string, string, number][] = [
      ["coLoadingService.controller.ts", "note?", NOTE_MAX],
      // One box cost's note, a default of the service's: the box costs' own rule (lib/coLoadingBoxCosts) takes 200 characters.
      ["coLoadingService.controller.ts", "note", 200],
      ["coLoadingSailing.controller.ts", "reason?", Math.max(LINK_REASON_MAX, REMOVAL_REASON_MAX)],
      ["coLoadingSailing.controller.ts", "reason", MOVE_REASON_MAX],
      ["coLoadingSailing.controller.ts", "screeningReason?", SCREENING_REASON_MAX],
      // As created ("vessel", "voyage?"), as edited ("vessel?", "voyage?") and as the form showed them ("vessel", "voyage").
      ["coLoadingSailing.controller.ts", "vessel", VESSEL_MAX],
      ["coLoadingSailing.controller.ts", "vessel?", VESSEL_MAX],
      ["coLoadingSailing.controller.ts", "voyage", VOYAGE_MAX],
      ["coLoadingSailing.controller.ts", "voyage?", VOYAGE_MAX],
      ["coLoadingScreening.controller.ts", "name", TYPED_NAME_MAX],
      ["coLoadingScreening.controller.ts", "lists", SCREENING_LISTS_MAX],
      ["coLoadingScreening.controller.ts", "note?", SCREENING_NOTE_MAX],
    ];
    for (const [file, field, chars] of fields) {
      const limits = maxLen(file, field);
      expect(limits.length, `${file} ${field}`).toBeGreaterThan(0);
      for (const bytes of limits) expect(bytes, `${file} ${field}`).toBeGreaterThanOrEqual(4 * chars);
    }
  });

  it("needs a name, a Service Name, a frequency, a direction and a mode it knows", () => {
    expect(checkServiceInput({ name: "  ", serviceName: "ISHA", frequency: "weekly", direction: "import", mode: "air" })).toEqual({ error: "Give the service a name." });
    expect(checkServiceInput({ name: "x".repeat(NAME_MAX + 1), serviceName: "ISHA", frequency: "weekly", direction: "import", mode: "air" })).toHaveProperty("error");
    expect(checkServiceInput({ name: "A", serviceName: "", frequency: "weekly", direction: "import", mode: "air" })).toEqual({ error: "Pick the Service Name." });
    expect(checkServiceInput({ name: "A", serviceName: "SHA", frequency: "weekly", direction: "import", mode: "air" })).toEqual({ error: "Pick the Service Name." });
    expect(checkServiceInput({ name: "A", serviceName: "ISHA", frequency: "weekly", direction: "both", mode: "air" })).toEqual({ error: "Pick Import or Export." });
    expect(checkServiceInput({ name: "A", serviceName: "ISHA", frequency: "weekly", direction: "export", mode: "ship" })).toEqual({ error: "Pick the mode of transport." });
    expect(checkServiceInput({ name: "A", serviceName: "ISHA", frequency: "", direction: "import", mode: "air" })).toEqual({ error: "Pick the frequency." });
    expect(checkServiceInput({ name: "A", serviceName: "ISHA", frequency: "monthly", direction: "import", mode: "air" })).toEqual({ error: "Pick the frequency." });
    expect(CO_LOADING_FREQUENCIES).toEqual(["weekly", "bi_weekly", "ad_hoc"]);
    // The shipments' Service Name list, the same two.
    expect(CO_LOADING_SERVICE_NAMES).toEqual(["ISHA", "Domestic"]);
    expect(checkServiceInput({ name: "Road", serviceName: "Domestic", frequency: "ad_hoc", direction: "import", mode: "road" })).toHaveProperty("values");
  });

});

describe("closing a Co-Loading service", () => {
  const open = { name: "Import from Shanghai", closedAt: null };
  const closed = { name: "TEST Import from Ningbo", closedAt: new Date("2026-11-23T08:00:00Z") };

  it("is for managers and higher, as making one is", () => {
    for (const role of ["superadmin", "admin", "manager"]) expect(canManageServices(role)).toBe(true);
    for (const role of ["user", "", "Manager"]) expect(canManageServices(role)).toBe(false);
    expect(CO_LOADING_MANAGER_ROLES).toEqual(["superadmin", "admin", "manager"]);
  });

  it("hides its tile from users, while managers still see it to reopen it", () => {
    expect(servicesSeenBy([open, closed], "user")).toEqual([open]);
    for (const role of ["superadmin", "admin", "manager"]) expect(servicesSeenBy([open, closed], role)).toEqual([open, closed]);
  });

  it("lets nothing new into it until it is reopened", () => {
    expect(closedServiceError(open)).toBeNull();
    expect(closedServiceError(closed)).toBe('"TEST Import from Ningbo" is closed. Nothing new can be put in it until a manager reopens it.');
    expect(closedServiceError({ ...closed, closedAt: null })).toBeNull();
  });
});

describe("editing a Co-Loading service", () => {
  const lane = { serviceName: "ISHA", direction: "import", mode: "sea_lcl" };

  it("changes anything while the service has no sailings", () => {
    expect(serviceEditProblem(lane, { serviceName: "Domestic", direction: "export", mode: "air" }, 0)).toBeNull();
  });

  it("keeps the Service Name, direction and mode once it has sailings", () => {
    expect(serviceEditProblem(lane, { ...lane, serviceName: "Domestic" }, 2)).toMatch(/can't change once the service has sailings/);
    expect(serviceEditProblem(lane, { ...lane, direction: "export" }, 1)).not.toBeNull();
    expect(serviceEditProblem(lane, { ...lane, mode: "sea_fcl" }, 1)).not.toBeNull();
  });

  it("lets its name and the rest change with sailings, and reads the Service Name as the lane does", () => {
    expect(serviceEditProblem(lane, lane, 5)).toBeNull();
    expect(serviceEditProblem(lane, { ...lane, serviceName: " isha " }, 5)).toBeNull();
  });
});
