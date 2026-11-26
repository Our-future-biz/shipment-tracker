import { describe, expect, it } from "vitest";
import { bookableSailings, scheduleFileName, scheduleOf, scheduleText } from "./schedule";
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
  it("gives each sailing's cut-off, departure, ETA and the day at the hub - no room, no money", () => {
    const s = scheduleOf("Import from Shanghai", [sailing("WEEK 50", "2026-12-10")], today, fmt);
    expect(s).toEqual({
      title: "Import from Shanghai — sailing schedule",
      route: "Shanghai (CNSHA) → Hamburg (DEHAM) → Praha (CZPRG)",
      madeOn: "26.11.2026",
      rows: [{ sailing: "WEEK 50", cutoff: "01.12.2026", departure: "10.12.2026", eta: "21.12.2026", atHub: "24.12.2026" }],
    });
    expect(scheduleText(s).split("\n")).toEqual([
      "Import from Shanghai — sailing schedule",
      "Shanghai (CNSHA) → Hamburg (DEHAM) → Praha (CZPRG)",
      "As of 26.11.2026",
      "",
      "WEEK 50: cut-off 01.12.2026, departure 10.12.2026, ETA 21.12.2026, available at the hub 24.12.2026",
      "",
      "Planned dates; they may change with the carrier. The cut-off is the day the cargo must be at our warehouse.",
    ]);
    expect(scheduleText(scheduleOf("X", [], today, fmt))).toContain("No sailing open for booking at the moment.");
    expect(scheduleFileName("Import from Shanghai", today)).toBe("Import_from_Shanghai_schedule_2026-11-26");
    expect(buildSchedulePdf(s).getNumberOfPages()).toBe(1);
  });

  it("says the arrival and the transit in words", () => {
    expect(arrivalWords({ etaPort: "2026-12-21", availableAtHub: "2026-12-24" }, fmt)).toBe("ETA 21.12.2026 · at hub 24.12.2026");
    expect(arrivalWords({ etaPort: "2026-12-21", availableAtHub: null }, fmt)).toBe("ETA 21.12.2026");
    expect(arrivalWords({}, fmt)).toBe("");
    expect(transitWords({ transitDays: 18, hubDays: 3 })).toBe("18 days at sea · 3 to the hub");
    expect(transitWords({ transitDays: 1, hubDays: null })).toBe("1 day at sea");
    expect(transitWords({ transitDays: null, hubDays: null })).toBe("");
  });
});
