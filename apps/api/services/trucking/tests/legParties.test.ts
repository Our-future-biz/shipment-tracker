import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
import { legItem, partnerIdsOf } from "../lib/ltlView";
import type { TruckingLegRecord } from "../schemas/truckingConsignment.schema";

// A consignment's page names each leg's haulier itself: the browser asks nothing more for it (rules/frontend-web.md,
// "Related data comes from the backend").

const PARTNER = "00000000-0000-0000-0000-0000000000b1";
const HAULIER = "00000000-0000-0000-0000-0000000000b2";
const leg = (over: Partial<TruckingLegRecord>) =>
  ({ id: "l1", consignmentId: "c1", seq: 3, kind: "DELIVERY", status: "OPEN", fromText: "Hub", toText: "Brno", tripId: null, haulierCustomerId: null, depotSiteId: null, buy: null, costShareCzk: null, ...over }) as TruckingLegRecord;
const trips = new Map([["t1", { ref: "TCZ2026000007", haulierName: "Bravo Trans" }]]);

describe("the haulier a leg names", () => {
  it("a partner delivery carries the partner's name from the Customer Database", () => {
    expect(legItem(leg({ haulierCustomerId: PARTNER }), { trips, partners: new Map([[PARTNER, "Delta Partner s.r.o."]]) })).toMatchObject({
      haulierCustomerId: PARTNER,
      haulierName: "Delta Partner s.r.o.",
      tripRef: null,
    });
  });

  it("a leg on a trip carries the trip's ref and haulier", () => {
    expect(legItem(leg({ tripId: "t1", haulierCustomerId: HAULIER, kind: "PICKUP" }), { trips, partners: new Map() })).toMatchObject({ tripRef: "TCZ2026000007", haulierName: "Bravo Trans" });
  });

  it("names nobody with no haulier, and no name when the Customer Database did not answer", () => {
    expect(legItem(leg({}), { trips, partners: new Map() }).haulierName).toBeNull();
    expect(legItem(leg({ haulierCustomerId: PARTNER }), { trips, partners: null })).toMatchObject({ haulierCustomerId: PARTNER, haulierName: null });
  });

  it("asks the Customer Database only for the partners not on a trip, each once", () => {
    const legs = [leg({ id: "a", haulierCustomerId: PARTNER }), leg({ id: "b", haulierCustomerId: PARTNER }), leg({ id: "c", tripId: "t1", haulierCustomerId: HAULIER }), leg({ id: "d" })];
    expect(partnerIdsOf(legs)).toEqual([PARTNER]);
  });
});
