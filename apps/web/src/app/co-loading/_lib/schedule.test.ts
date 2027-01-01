import { describe, expect, it } from "vitest";
import { allSchedules, schedulesText, bookableSailings, missingDaysWords, SCHEDULE_NOTE, SCHEDULE_NOTE_IMPORT, scheduleFileName, scheduleNote, scheduleOf, scheduleText, scheduleView } from "./schedule";
import { buildSchedulePdf } from "./schedulePdf";
import { arrivalWords, transitWords } from "./sailings";

// Owl Council 2, S11 (dates only) and S7: the schedule to send, with the arrival from transit days.

const fmt = (d: string) => d.split("-").reverse().join(".");
const sailing = (vessel: string, departureDate: string | null, more = {}) => ({
  vessel,
  voyage: "",
  pol: "Shanghai (CNSHA)",
  pod: "Hamburg (DEHAM)",
  hub: "Praha (CZPRG)",
  stage: "open",
  cutoffDate: departureDate ? `${departureDate.slice(0, 8)}01` : null,
  departureDate,
  etaPort: departureDate ? "2026-12-21" : null,
  availableAtHub: departureDate ? "2026-12-24" : null,
  ...more,
});
const today = "2026-11-26";

describe("the sailings a customer can still book", () => {
  it("are open, leave from today, their cut-off not passed, soonest first, six at most", () => {
    const all = [
      sailing("WEEK 52", "2026-12-24"),
      sailing("WEEK 50", "2026-12-10"),
      sailing("CLOSED", "2026-12-12", { stage: "closed" }),
      sailing("GONE", "2026-11-20"),
      sailing("CUT", "2026-12-05", { cutoffDate: "2026-11-25" }),
      sailing("UNDATED", null),
      ...Array.from({ length: 6 }, (_, i) => sailing(`LATER ${i}`, `2027-01-1${i}`)),
    ];
    expect(bookableSailings(all, today).map((s) => s.vessel)).toEqual(["WEEK 50", "WEEK 52", "LATER 0", "LATER 1", "LATER 2", "LATER 3"]);
  });
});

describe("the schedule", () => {
  it("says both cut-offs with their hour, the documents' only where a sailing has one, and leaves out one past its hour", () => {
    const two = scheduleOf("X", [sailing("WEEK 50", "2026-12-10", { cutoffTime: "14:00", docsCutoffDate: "2026-12-02", docsCutoffTime: "12:00" }), sailing("WEEK 51", "2026-12-17")], "2026-11-26", (d) => d);
    expect(two.withDocuments).toBe(true);
    expect(two.rows.map((r) => [r.cutoff, r.documents])).toEqual([["2026-12-01 14:00", "2026-12-02 12:00"], ["2026-12-01", "—"]]);
    expect(scheduleText(two)).toContain("WEEK 50: cargo in by 2026-12-01 14:00, documents by 2026-12-02 12:00, departure 2026-12-10");
    expect(bookableSailings([sailing("PAST", "2026-12-10", { cutoffDate: "2026-11-26", cutoffTime: "00:00" })], "2026-11-26")).toEqual([]);
  });

  it("gives each sailing's cut-off, departure, ETA and the day at the hub - no room, no money", () => {
    const s = scheduleOf("Import from Shanghai", [sailing("WEEK 50", "2026-12-10")], today, fmt);
    expect(s).toEqual({
      language: "en",
      service: "Import from Shanghai",
      title: "Import from Shanghai — sailing schedule",
      route: "Shanghai (CNSHA) → Hamburg (DEHAM) → Praha (CZPRG)",
      rowRoutes: false,
      madeOn: "26.11.2026",
      withDocuments: false,
      note: SCHEDULE_NOTE,
      rows: [{ sailing: "WEEK 50", route: "Shanghai (CNSHA) → Hamburg (DEHAM) → Praha (CZPRG)", cutoff: "01.12.2026", documents: "—", departure: "10.12.2026", eta: "21.12.2026", atHub: "24.12.2026" }],
    });
    expect(scheduleText(s).split("\n")).toEqual([
      "Import from Shanghai — sailing schedule",
      "Shanghai (CNSHA) → Hamburg (DEHAM) → Praha (CZPRG)",
      "As of 26.11.2026",
      "",
      "WEEK 50: cargo in by 01.12.2026, departure 10.12.2026, ETA 21.12.2026, available at the hub 24.12.2026",
      "",
      "Planned dates; they may change with the carrier. “Cargo in by” is when the cargo must be at our warehouse.",
    ]);
    expect(scheduleText(scheduleOf("X", [], today, fmt))).toContain("No sailing open for booking at the moment.");
    expect(scheduleFileName("Import from Shanghai", today)).toBe("Import_from_Shanghai_schedule_2026-11-26");
    expect(buildSchedulePdf(s).getNumberOfPages()).toBe(1);
  });

  it("says the route once when every sailing takes it, else on each row - never the first sailing's over the others", () => {
    const same = scheduleOf("X", [sailing("WEEK 50", "2026-12-10"), sailing("WEEK 51", "2026-12-17")], today, fmt);
    expect(same.route).toBe("Shanghai (CNSHA) → Hamburg (DEHAM) → Praha (CZPRG)");
    expect(same.rowRoutes).toBe(false);
    expect(scheduleText(same)).toContain("\nWEEK 51: cargo in by");

    const differ = scheduleOf("X", [sailing("WEEK 50", "2026-12-10"), sailing("WEEK 51", "2026-12-17", { pod: "Rotterdam (NLRTM)" })], today, fmt);
    expect(differ.route).toBe("");
    expect(differ.rowRoutes).toBe(true);
    expect(differ.rows.map((r) => r.route)).toEqual(["Shanghai (CNSHA) → Hamburg (DEHAM) → Praha (CZPRG)", "Shanghai (CNSHA) → Rotterdam (NLRTM) → Praha (CZPRG)"]);
    const lines = scheduleText(differ).split("\n");
    expect(lines.slice(0, 2)).toEqual(["X — sailing schedule", "As of 26.11.2026"]);
    expect(lines).toContain("WEEK 50 (Shanghai (CNSHA) → Hamburg (DEHAM) → Praha (CZPRG)): cargo in by 01.12.2026, departure 10.12.2026, ETA 21.12.2026, available at the hub 24.12.2026");
    expect(lines).toContain("WEEK 51 (Shanghai (CNSHA) → Rotterdam (NLRTM) → Praha (CZPRG)): cargo in by 01.12.2026, departure 17.12.2026, ETA 21.12.2026, available at the hub 24.12.2026");
    expect(buildSchedulePdf(differ).getNumberOfPages()).toBe(1);
  });

  it("gives the carrier's ETA, or the ATA, with the hub day from it once the Master Job holds one - else the planned one", () => {
    const s = scheduleOf(
      "X",
      [
        sailing("WEEK 50", "2026-12-10", { masterJobArrival: { estimatedArrival: "2026-12-29", actualArrival: null, availableAtHub: "2027-01-04" } }),
        sailing("WEEK 51", "2026-12-17", { masterJobArrival: { estimatedArrival: "2026-12-29", actualArrival: null, availableAtHub: null } }),
        sailing("WEEK 52", "2026-12-24"),
      ],
      today,
      fmt,
    );
    expect(s.rows.map((r) => [r.eta, r.atHub])).toEqual([["29.12.2026", "04.01.2027"], ["29.12.2026", "—"], ["21.12.2026", "24.12.2026"]]);
    // Moved to a day after the carrier's ETA: that ETA is of the old departure, the planned one is told.
    const moved = scheduleOf("X", [sailing("WEEK 50", "2026-12-20", { masterJobArrival: { estimatedArrival: "2026-12-19", actualArrival: null, availableAtHub: "2026-12-22" } })], today, fmt);
    expect(moved.rows.map((r) => [r.eta, r.atHub])).toEqual([["21.12.2026", "24.12.2026"]]);
    const old = { estimatedArrival: "2026-12-19", actualArrival: null, availableAtHub: "2026-12-22" };
    expect(arrivalWords({ departureDate: "2026-12-20", etaPort: "2027-01-10", masterJobArrival: old }, fmt)).toBe("planned ETA 10.01.2027");
    expect(arrivalWords({ departureDate: "2026-12-10", etaPort: "2027-01-10", masterJobArrival: old }, fmt)).toBe("carrier's ETA 19.12.2026 · at hub 22.12.2026");
    expect(arrivalWords({ departureDate: "2026-12-20", masterJobArrival: { ...old, actualArrival: "2026-12-19" } }, fmt)).toBe("ATA 19.12.2026 · at hub 22.12.2026");
    // A sailing in a list says the same: its Master Job's arrival comes with it.
    expect(arrivalWords({ etaPort: "2026-12-21", masterJobArrival: { estimatedArrival: "2026-12-29", actualArrival: null, availableAtHub: null } }, fmt)).toBe("carrier's ETA 29.12.2026");
  });

  it("says the sailings are being read, or could not be read, never 'no sailing open' before it knows (Test Council S2-10)", () => {
    const none = scheduleOf("X", [], today, fmt);
    expect(scheduleView({ isLoading: true, isError: false }, none)).toBe("loading");
    expect(scheduleView({ isLoading: false, isError: true }, none)).toBe("failed");
    expect(scheduleView({ isLoading: false, isError: false }, none)).toBe("empty");
    const some = scheduleOf("X", [sailing("WEEK 50", "2026-12-10")], today, fmt);
    expect(scheduleView({ isLoading: false, isError: false }, some)).toBe("rows");
    // A list read before stays while it is read again, or when the new read fails.
    expect(scheduleView({ isLoading: false, isError: true }, some)).toBe("rows");
  });

  it("says why a date is a dash: no days at sea, or only no days to the hub", () => {
    const rowsOf = (more: object) => scheduleOf("X", [sailing("WEEK 50", "2026-12-10", more)], today, fmt).rows;
    const noHub = "No days to the hub are set on the service, so no sailing says when it is available at the hub — a manager sets them with “Transit days”.";
    const noSea = "No transit days are set on the service, so a sailing without the carrier's ETA has none — a manager sets them with “Transit days”.";
    expect(missingDaysWords({ transitDays: 18, hubDays: null }, rowsOf({ availableAtHub: null }))).toEqual([noHub]);
    expect(missingDaysWords({ transitDays: null, hubDays: null }, rowsOf({ etaPort: null, availableAtHub: null }))).toEqual([noSea]);
    // No days at all, the carrier's ETA known: only the day at the hub is missing.
    expect(missingDaysWords({ transitDays: null, hubDays: null }, rowsOf({ availableAtHub: null }))).toEqual([noHub]);
    expect(missingDaysWords({ transitDays: 18, hubDays: 3 }, rowsOf({}))).toEqual([]);
    expect(missingDaysWords({ transitDays: null, hubDays: null }, [])).toEqual([]);
  });

  it("keeps Czech letters in the PDF's file name, without their accents, as the load list does (Test Council S2-11)", () => {
    expect(scheduleFileName("Import ze Šanghaje", "2026-11-27")).toBe("Import_ze_Sanghaje_schedule_2026-11-27");
    expect(scheduleFileName("Žďár – Ningbo (týdně)", "2026-11-27")).toBe("Zdar_Ningbo_tydne_schedule_2026-11-27");
    // A name with no letters left gives no stray underscore.
    expect(scheduleFileName("✈︎", "2026-11-27")).toBe("schedule_2026-11-27");
  });

  it("says the arrival and the transit in words", () => {
    // Worked out from a sailing to come: planned (Test Council S2-12).
    expect(arrivalWords({ etaPort: "2026-12-21", availableAtHub: "2026-12-28" }, fmt)).toBe("planned ETA 21.12.2026 · at hub 28.12.2026");
    expect(arrivalWords({ etaPort: "2026-12-21", availableAtHub: null }, fmt)).toBe("planned ETA 21.12.2026");
    expect(arrivalWords({}, fmt)).toBe("");
    // The days to the hub are calendar days again, as every service's figure means (Review money minor 7).
    expect(transitWords({ transitDays: 18, hubDays: 3 })).toBe("18 days at sea · 3 days to the hub");
    expect(transitWords({ transitDays: 18, hubDays: 1 })).toBe("18 days at sea · 1 day to the hub");
    expect(transitWords({ transitDays: 1, hubDays: null })).toBe("1 day at sea");
    expect(transitWords({ transitDays: null, hubDays: null })).toBe("");
  });
});

describe("the schedule's footnote (Council Outlay 19, S5)", () => {
  it("says our warehouse on export and the agent's at origin on import", () => {
    expect(scheduleNote("export")).toBe(SCHEDULE_NOTE);
    expect(scheduleNote(" Import ")).toBe(SCHEDULE_NOTE_IMPORT);
    expect(scheduleNote(undefined)).toBe(SCHEDULE_NOTE);
    expect(scheduleText(scheduleOf("X", [], "2026-11-26", (d) => d, "import")).split("\n").at(-1)).toBe("Planned dates; they may change with the carrier. “Cargo in by” is when the cargo must be at our agent's warehouse at origin.");
  });
});

describe("the schedule in Czech, and of all services (Council Outlay 19, S5)", () => {
  const today = "2026-11-26";
  const fmt = (d: string) => d.split("-").reverse().join(".");
  const services = [
    { id: "imp", name: "Import ze Šanghaje", direction: "import" },
    { id: "exp", name: "Export", direction: "export" },
    { id: "old", name: "Zavřená", direction: "export", closedAt: "2026-11-01" },
    { id: "none", name: "Bez odjezdu", direction: "export" },
  ];
  const all = [{ ...sailing("WEEK 50", "2026-12-10"), serviceId: "imp" }, { ...sailing("WEEK 49", "2026-12-03", { cutoffDate: "2026-11-30" }), serviceId: "exp" }, { ...sailing("WEEK 50", "2026-12-10"), serviceId: "old" }];

  it("is written in Czech whole: the title, each line and the footnote by direction", () => {
    const text = scheduleText(scheduleOf("Import", [sailing("WEEK 50", "2026-12-10")], today, fmt, "import", "cs"));
    expect(text).toContain("Import — harmonogram odjezdů");
    expect(text).toContain("WEEK 50: náklad do 01.12.2026, odjezd 10.12.2026, ETA 21.12.2026, v hubu od 24.12.2026");
    expect(text).toContain("ve skladu našeho agenta");
    expect(text).not.toMatch(/cargo|departure|warehouse|As of/);
    expect(scheduleText(scheduleOf("X", [], today, fmt, "export", "cs"))).toContain("není k rezervaci otevřený žádný odjezd");
  });

  it("puts every open service with something to book under its own name, route and footnote", () => {
    const { toSend, nothing } = allSchedules(services, all, today, fmt, "en");
    expect(toSend.map((s) => s.id)).toEqual(["imp", "exp"]);
    expect(nothing).toEqual(["Bez odjezdu"]);
    const text = schedulesText(toSend.map((s) => s.schedule));
    expect(text.split("\n").slice(0, 4)).toEqual(["Sailing schedule", "As of 26.11.2026", "", "Import ze Šanghaje"]);
    expect(text.match(/As of/g)).toHaveLength(1);
    expect(text.indexOf("agent's warehouse")).toBeLessThan(text.indexOf("\nExport\n"));
    expect(text).toContain("must be at our warehouse");
    // One alone reads as its own.
    expect(schedulesText([toSend[0]!.schedule])).toBe(scheduleText(toSend[0]!.schedule));
    expect(schedulesText([])).toBe("");
  });

  it("goes onto more pages when there are many services", () => {
    const one = allSchedules(services, all, today, fmt, "cs").toSend[0]!.schedule;
    expect(buildSchedulePdf([one, one]).getNumberOfPages()).toBe(1);
    expect(buildSchedulePdf(Array.from({ length: 12 }, () => one)).getNumberOfPages()).toBeGreaterThan(1);
  });
});
