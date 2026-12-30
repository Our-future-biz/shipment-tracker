import { describe, expect, it } from "vitest";
import type { OpsCockpitRow } from "@/hooks/useShipmentsManagersCockpit";
import { customersIn, foldVessels, handledByIn, isVessel, jobKeys, rowKey, rowsIn, sharedBy, type VesselRow } from "./vesselRows";

const tag = (text: string, urgent = true, over = {}) => ({ text, urgent, kind: "cutoff", ...over });
const row = (id: string, masterJob?: OpsCockpitRow["masterJob"], over: Partial<OpsCockpitRow> = {}): OpsCockpitRow => ({
  kind: "job",
  id,
  jobNumber: `CZ${id}`,
  customer: "",
  mode: "sea",
  tradeDirection: "Import",
  status: "",
  handledBy: "jan@firma.cz",
  holidayCover: "",
  area: "details",
  tags: [tag("ETD passed")],
  ...(masterJob ? { masterJob } : {}),
  ...over,
});
const anna = (id = "m1", vessel = "MSC ANNA 512W") => ({ id, number: `MCZ-${id}`, vessel });

describe("one row per vessel", () => {
  it("folds the shipments of one vessel, over its master jobs, where the first of them stood", () => {
    const rows = foldVessels([row("1"), row("2", anna()), row("3"), row("4", anna("m2", "msc  Anna 512w")), row("5", anna())]);
    expect(rows.map(rowKey)).toEqual(["job:1", "vessel:v:msc anna 512w", "job:3"]);
    const vessel = rows[1] as VesselRow;
    expect(vessel.title).toBe("MSC ANNA 512W");
    expect(vessel.children.map((r) => r.id)).toEqual(["2", "4", "5"]);
    expect(vessel.masterJobs.map((m) => m.number)).toEqual(["MCZ-m1", "MCZ-m2"]);
    expect(rows.reduce((n, r) => n + rowsIn(r), 0)).toBe(5);
  });

  // Checked on 30 Dec 2026: a shipment that came under a ticked vessel looked ticked, and was not handed over.
  it("is ticked by its shipments alone", () => {
    const rows = foldVessels([row("1"), row("2", anna()), row("4", anna()), row("5", undefined, { kind: "masterJob" })]);
    const all = rows.flatMap((r) => [r, ...(isVessel(r) ? r.children : [])]).map(rowKey);
    expect(all).toHaveLength(5);
    expect(jobKeys(all)).toEqual(["job:1", "job:2", "job:4", "masterJob:5"]);
  });

  it("goes by the master job while its vessel is not typed, and leaves one alone as it is", () => {
    const rows = foldVessels([row("1", anna("m1", "")), row("2", anna("m2", "")), row("3", anna("m1", "")), row("4", undefined, { kind: "masterJob" })]);
    expect(rows.map((r) => (isVessel(r) ? r.title : r.id))).toEqual(["MCZ-m1", "2", "4"]);
  });

  it("says a signal several have once, the urgent ones first, and what only one has as it is", () => {
    const [vessel] = foldVessels([
      row("1", anna(), { tags: [tag("No papers", false), tag("ETD passed", true, { consignmentId: "c1" })] }),
      row("2", anna(), { tags: [tag("ETD passed"), tag("Customs late", true, { claimsOf: "2" })] }),
    ]) as [VesselRow];
    expect(vessel.tags).toEqual([{ kind: "cutoff", urgent: true, text: "ETD passed ×2" }, tag("Customs late", true, { claimsOf: "2" }), tag("No papers", false)]);
  });

  it("shows what they share, and everybody who handles them once", () => {
    const [vessel] = foldVessels([row("1", anna(), { customer: "ACME" }), row("2", anna(), { customer: "ACME", tradeDirection: "Export", handledBy: "Jan@firma.cz" }), row("3", anna(), { handledBy: "" })]) as [VesselRow];
    expect([sharedBy(vessel, "mode"), sharedBy(vessel, "tradeDirection")]).toEqual(["sea", ""]);
    expect(handledByIn(vessel)).toHaveLength(2);
    expect(customersIn(vessel)).toEqual(["ACME"]);
  });
});
