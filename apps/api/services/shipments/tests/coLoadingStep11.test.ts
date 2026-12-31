import { describe, expect, it } from "vitest";
import { arrivalOf, hubDayOf, transitProblem } from "../lib/coLoadingSettings";
import { serviceFillers } from "../lib/coLoadingFillers";

// Owl Council 2, step 11: a sailing's arrival from the service's transit days (S7), and who fills the
// box and who is missing (S12).

describe("a sailing's arrival (S7)", () => {
  it("is the departure plus the days at sea, and the days to the hub after that, moved off a Czech public holiday (Test Council S2-09)", () => {
    // ETA Monday 21.12 + 3 days is Christmas Eve, a public holiday (it was given as the hub day): the next
    // working day is Monday 28.12, after the two Christmas days and the weekend.
    expect(arrivalOf("2026-12-03", { transitDays: 18, hubDays: 3 })).toEqual({ etaPort: "2026-12-21", availableAtHub: "2026-12-28" });
    // Over a month's and a year's end: the ETA on a Sunday, two days later a Tuesday, a working day.
    expect(arrivalOf("2026-12-20", { transitDays: 14, hubDays: 2 })).toEqual({ etaPort: "2027-01-03", availableAtHub: "2027-01-05" });
    expect(arrivalOf("2026-12-03", { transitDays: 18, hubDays: null })).toEqual({ etaPort: "2026-12-21", availableAtHub: null });
  });

  it("never gives the hub day on a weekend: the days at sea stay calendar days, the vessel sails every day", () => {
    // ETA Friday 27.11 + 1 day = Saturday 28.11: Monday 30.11.
    expect(arrivalOf("2026-11-09", { transitDays: 18, hubDays: 1 })).toEqual({ etaPort: "2026-11-27", availableAtHub: "2026-11-30" });
    // ETA on a Saturday with no days to the hub: the next working day.
    expect(arrivalOf("2026-11-10", { transitDays: 18, hubDays: 0 })).toEqual({ etaPort: "2026-11-28", availableAtHub: "2026-11-30" });
    // ETA Friday 4.12 + 0: that working day itself.
    expect(arrivalOf("2026-11-16", { transitDays: 18, hubDays: 0 })).toEqual({ etaPort: "2026-12-04", availableAtHub: "2026-12-04" });
  });

  it("counts the days to the hub as calendar days, as every service's figure means, and only then moves the day (Review money minor 7)", () => {
    // ETA Thursday 26.11 + 3 days is Sunday 29.11, so Monday 30.11. Counted in working days it was Tuesday 1.12.
    expect(arrivalOf("2026-11-08", { transitDays: 18, hubDays: 3 })).toEqual({ etaPort: "2026-11-26", availableAtHub: "2026-11-30" });
    // ETA Friday 27.11 + 2 days is Sunday 29.11, so Monday 30.11 (working days: Tuesday 1.12).
    expect(hubDayOf("2026-11-27", 2)).toBe("2026-11-30");
    // ETA Monday 16.11 + 1 day is 17.11, a public holiday: Wednesday 18.11.
    expect(hubDayOf("2026-11-16", 1)).toBe("2026-11-18");
    // A week of calendar days from a Monday is the next Monday (working days: the Wednesday after).
    expect(hubDayOf("2026-11-23", 7)).toBe("2026-11-30");
  });

  it("is not known without a departure date or days at sea", () => {
    expect(arrivalOf(null, { transitDays: 18, hubDays: 3 })).toEqual({ etaPort: null, availableAtHub: null });
    expect(arrivalOf("2026-12-03", { transitDays: null, hubDays: 3 })).toEqual({ etaPort: null, availableAtHub: null });
    expect(arrivalOf("2026-12-03", null)).toEqual({ etaPort: null, availableAtHub: null });
  });

  it("takes whole days within reason, the days at sea before the days to the hub", () => {
    expect(transitProblem(18, 3)).toBeNull();
    expect(transitProblem(null, null)).toBeNull();
    expect(transitProblem(0, 0)).toBeNull();
    expect(transitProblem(-1, null)).toMatch(/Days at sea/);
    expect(transitProblem(121, null)).toMatch(/0 to 120/);
    expect(transitProblem(18.5, null)).toMatch(/whole number/);
    expect(transitProblem(18, 61)).toMatch(/Days to the hub/);
    expect(transitProblem(null, 3)).toMatch(/days at sea first/);
  });
});

describe("who fills the box (S12)", () => {
  const row = (customer: string, freightTons: number, counted = true) => ({ customer, freightTons, counted });
  const sailing = (departureDate: string, rows: ReturnType<typeof row>[]) => ({ departureDate, rows });
  const today = "2026-11-26";

  it("adds up each customer's W/M over the last eight sailings that left, most first, with its share", () => {
    const sailings = [
      sailing("2026-11-20", [row("Alfa s.r.o.", 6), row("Beta GmbH", 2), row("Gama", 9, false)]),
      sailing("2026-11-13", [row(" alfa  S.R.O. ", 4)]),
      // Not left yet: not counted.
      sailing("2026-12-04", [row("Delta", 20)]),
      sailing("2026-10-02", [row("Beta GmbH", 8)]),
    ];
    const got = serviceFillers(sailings, today);
    expect(got).toMatchObject({ sailings: 3, from: "2026-10-02", to: "2026-11-20", totalWm: 20 });
    expect(got.customers).toEqual([
      { customerId: null, customer: "Alfa s.r.o.", wm: 10, sharePct: 50, shipments: 2, sailings: 2, lastDeparture: "2026-11-20", notSeen: false },
      { customerId: null, customer: "Beta GmbH", wm: 10, sharePct: 50, shipments: 2, sailings: 2, lastDeparture: "2026-11-20", notSeen: false },
    ]);
  });

  it("counts a renamed company once, under its name now, its invoiced shipments keeping the old one", () => {
    const linked = (customerId: string, customer: string, freightTons: number) => ({ ...row(customer, freightTons), customerId });
    const sailings = [
      { departureDate: "2026-11-20", rows: [linked("c1", "New Alfa s.r.o.", 6), row("new alfa s.r.o.", 1)] },
      { departureDate: "2026-11-13", rows: [linked("c1", "Alfa s.r.o.", 3)] },
    ];
    const one = { customerId: "c1", customer: "New Alfa s.r.o.", wm: 10, shipments: 3, sailings: 2 };
    expect(serviceFillers(sailings, today, new Map([["c1", "New Alfa s.r.o."]])).customers).toMatchObject([one]);
    // Its name now not read, or the company deleted: the newest its shipments hold.
    expect(serviceFillers(sailings, today).customers).toMatchObject([one]);
  });

  it("keeps two companies of the same name apart", () => {
    const rows = ["c1", "c2"].map((customerId) => ({ ...row("Alfa", 2), customerId }));
    expect(serviceFillers([{ departureDate: "2026-11-20", rows }], today).customers.map((c) => c.customerId)).toEqual(["c1", "c2"]);
  });

  it("names those whose last sailing left more than four weeks ago", () => {
    const got = serviceFillers([sailing("2026-11-20", [row("Alfa", 1)]), sailing("2026-10-20", [row("Beta", 3)]), sailing("2026-10-29", [row("Gama", 1)])], today);
    expect(got.customers.map((c) => [c.customer, c.notSeen])).toEqual([
      ["Beta", true],
      ["Alfa", false],
      // 28 days ago exactly is not more than four weeks.
      ["Gama", false],
    ]);
  });

  it("does not name one with a counted shipment on a sailing still to come, and leaves the shares alone (CO31-0683)", () => {
    const left = sailing("2026-10-20", [{ ...row("Alfa", 1), customerId: "c1" }, row("Beta", 3), row("Gama", 2), row("Delta", 4)] as ReturnType<typeof row>[]);
    const ahead = { departureDate: null, cutoffDate: "2026-11-01", stage: "open", rows: [{ ...row("Alfa", 9), customerId: "c1" }, row(" beta ", 9), row("Gama", 9, false)] };
    const got = serviceFillers([left, ahead], today);
    // Gama's shipment is cancelled; the sailing late by its cut-off has not left.
    expect(got.customers.filter((c) => c.notSeen).map((c) => c.customer)).toEqual(["Delta", "Gama"]);
    const shares = (from: ReturnType<typeof serviceFillers>) => ({ ...from, customers: from.customers.map((c) => ({ ...c, notSeen: null })) });
    expect(shares(got)).toEqual(shares(serviceFillers([left], today)));
    // Set to Departed today or past its date, it is one that left.
    expect(serviceFillers([left, { ...ahead, departureDate: "2026-10-21" }], today).customers.find((c) => c.customer === "Alfa")?.notSeen).toBe(true);
  });

  it("counts for a customer only what sailed: not a Short-shipped shipment (owner, 31 Dec 2026)", () => {
    const behind = (customer: string, freightTons: number) => ({ ...row(customer, freightTons), loadState: "short_shipped" });
    const got = serviceFillers(
      [
        { departureDate: "2026-11-20", rows: [row("Alfa", 6), behind("Alfa", 4), behind("Beta", 5), behind("Only behind", 9)] },
        { departureDate: "2026-10-20", rows: [row("Beta", 2), row("Gama", 2), behind("Gama", 1)] },
      ],
      today,
    );
    expect(got).toMatchObject({ sailings: 2, totalWm: 10 });
    expect(got.customers.map((c) => [c.customer, c.wm, c.sharePct, c.shipments, c.lastDeparture, c.notSeen])).toEqual([
      ["Alfa", 6, 60, 1, "2026-11-20", false],
      // Its cargo left behind last week waits for the next sailing: nobody to call as missing.
      ["Beta", 2, 20, 1, "2026-10-20", false],
      ["Gama", 2, 20, 1, "2026-10-20", true],
    ]);
  });

  describe("a name typed by hand that a company had before it was renamed (CO31-0674)", () => {
    const linked = { ...row("New Alfa", 6), customerId: "c1" };
    const alfa = { id: "c1", companyName: "New Alfa", formerNames: ["Alfa s.r.o."] };
    const of = (rows: ReturnType<typeof row>[], companies: Parameters<typeof serviceFillers>[3]) =>
      serviceFillers([sailing("2026-11-20", rows)], today, new Map(), companies).customers.map((c) => [c.customerId, c.customer, c.wm]);

    it("joins that company, on the shipments by its id or not", () => {
      expect(of([linked, row(" alfa  S.R.O.", 4)], [alfa])).toEqual([["c1", "New Alfa", 10]]);
      expect(of([row("New Alfa", 6), row("Alfa s.r.o.", 4)], [alfa])).toEqual([["c1", "New Alfa", 10]]);
    });

    it("is the company's that has the name now, before one that had it", () => {
      const now = { id: "c2", companyName: "Alfa s.r.o.", formerNames: [] };
      expect(of([linked, row("Alfa s.r.o.", 4)], [alfa, now])).toEqual([["c1", "New Alfa", 6], ["c2", "Alfa s.r.o.", 4]]);
    });

    it("is neither's when two companies had it, and stands by itself when the names could not be read", () => {
      const apart = [["c1", "New Alfa", 6], [null, "Alfa s.r.o.", 4]];
      expect(of([linked, row("Alfa s.r.o.", 4)], [alfa, { id: "c3", companyName: "Omega", formerNames: ["ALFA s.r.o."] }])).toEqual(apart);
      expect(of([linked, row("Alfa s.r.o.", 4)], [])).toEqual(apart);
    });

    it("is found booked under the old name too", () => {
      const got = serviceFillers([sailing("2026-10-20", [linked]), { departureDate: "2026-12-04", rows: [row("Alfa s.r.o.", 1)] }], today, new Map(), [alfa]);
      expect(got.customers).toMatchObject([{ customerId: "c1", notSeen: false }]);
    });
  });

  it("leaves a box that most likely never sailed out before the last eight are picked (Test Council S2-07)", () => {
    const eight = Array.from({ length: 8 }, (_, i) => ({ departureDate: `2026-0${i + 1}-10`, stage: "departed", rows: [row(`C${i}`, 1)] }));
    // The newest one is a blank box: never set to Departed, nothing counted on it (a cancelled shipment is not counted).
    const blank = { departureDate: "2026-11-20", stage: "open", rows: [row("Gone", 5, false)] };
    const got = serviceFillers([...eight, blank], today);
    expect(got).toMatchObject({ sailings: 8, from: "2026-01-10", to: "2026-08-10" });
    // One with cargo on it that left by its date counts, stage or not.
    expect(serviceFillers([...eight, { ...blank, rows: [row("Alfa", 2)] }], today)).toMatchObject({ sailings: 8, from: "2026-02-10", to: "2026-11-20" });
  });

  it("counts a sailing as left as the trend and the months do: not one of today still Open, one set to Departed with no date too", () => {
    const own = (customer: string, more: object) => ({ departureDate: null, stage: "departed", rows: [row(customer, 1)], ...more });
    const got = serviceFillers(
      [
        own("Today", { departureDate: today, stage: "open" }),
        own("Gone today", { departureDate: today }),
        own("No date", { cutoffDate: "2026-11-10", createdAt: new Date("2026-10-01T08:00:00Z") }),
        own("No date, long ago", { createdAt: new Date("2026-05-01T08:00:00Z") }),
        own("Dated", { departureDate: "2026-11-05" }),
      ],
      today,
    );
    expect(got).toMatchObject({ sailings: 4, from: "2026-11-05", to: today });
    expect(new Map(got.customers.map((c) => [c.customer, [c.lastDeparture, c.notSeen]]))).toEqual(
      new Map([
        ["Dated", ["2026-11-05", false]],
        ["Gone today", [today, false]],
        ["No date", ["", false]],
        ["No date, long ago", ["", true]],
      ]),
    );
  });

  it("counts only the last eight sailings", () => {
    const many = Array.from({ length: 10 }, (_, i) => sailing(`2026-0${(i % 9) + 1}-1${i % 2}`, [row(`C${i}`, 1)]));
    expect(serviceFillers(many, today).sailings).toBe(8);
    expect(serviceFillers([], today)).toEqual({ sailings: 0, from: "", to: "", totalWm: 0, customers: [] });
  });
});
