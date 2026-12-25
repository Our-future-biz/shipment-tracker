import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({ dashboardRows: vi.fn() }));
vi.mock("../repositories/shipment.repository", () => ({ shipmentRepository: repo }));

import { shipmentDashboardService } from "../services/shipmentDashboard.service";

const ROW = {
  id: "s1",
  jobNumber: "CZ1",
  shipper: "A",
  consignee: "B",
  status: "Booked For Further Transport [IMP]",
  estimatedDeparture: null,
  actualDeparture: null,
  estimatedArrival: null,
  actualArrival: null,
  closingDate: null,
  cargoReadinessDate: null,
  pickupDate: null,
  pickedUp: false,
};
const NOON = new Date("2026-10-14T10:00:00Z");
const listed = async (row: object, now = NOON) => {
  repo.dashboardRows.mockResolvedValue([{ ...ROW, ...row }]);
  const { deadlines } = await shipmentDashboardService.get("c1", now);
  return deadlines.flatMap(({ period, items }) => items.map((i) => `${i.field} ${period}`));
};

beforeEach(() => vi.resetAllMocks());

describe("the shipment summary's deadlines", () => {
  it("are seen from the Prague day, whatever the server's zone", async () => {
    // 00:30 in Prague on Monday 19 October (summer time), still Sunday in UTC.
    const night = new Date("2026-10-18T22:30:00Z");
    await expect(listed({ closingDate: "2026-10-18" }, night)).resolves.toEqual(["Closing OVERDUE"]);
    await expect(listed({ closingDate: "2026-10-19" }, night)).resolves.toEqual(["Closing TODAY"]);
    await expect(listed({ closingDate: "2026-10-25" }, night)).resolves.toEqual(["Closing THIS_WEEK"]);
  });

  it("leave out a planned date that has happened, and only that one", async () => {
    const planned = { estimatedDeparture: "2026-10-10", estimatedArrival: "2026-10-12", pickupDate: "2026-10-09" };
    await expect(listed(planned)).resolves.toEqual(["ETD OVERDUE", "ETA OVERDUE", "Pickup OVERDUE"]);
    await expect(listed({ ...planned, actualDeparture: "2026-10-11" })).resolves.toEqual(["ETA OVERDUE", "Pickup OVERDUE"]);
    await expect(listed({ ...planned, actualArrival: "2026-10-13" })).resolves.toEqual(["ETD OVERDUE", "Pickup OVERDUE"]);
    await expect(listed({ ...planned, pickedUp: true })).resolves.toEqual(["ETD OVERDUE", "ETA OVERDUE"]);
  });

  it("still count the shipment whose dates have all happened", async () => {
    repo.dashboardRows.mockResolvedValue([{ ...ROW, estimatedDeparture: "2026-10-10", actualDeparture: "2026-10-10" }]);
    await expect(shipmentDashboardService.get("c1", NOON)).resolves.toMatchObject({ kpis: { totalActive: 1, sailedOrdered: 1 }, deadlines: [] });
  });
});
