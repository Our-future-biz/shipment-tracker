import { describe, expect, it } from "vitest";
import { matchesGridFilters } from "@/components/gridFilters";
import { rowSearch } from "@/components/gridRows";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { formatDateTime } from "@/lib/date";
import { namesOf } from "@/lib/personNames";
import { masterJobColumns } from "./MasterJobsList";

const names = namesOf([{ email: "eva@firma.cz", displayName: "Eva Malá" }, { email: "adam@firma.cz", displayName: "Zdeněk Adam" }]);
const columns = masterJobColumns(["TEST Rejdar", "TEST Rejdar Sever"], names, () => {});
const column = (key: string) => columns.find((c) => c.key === key)!;
const job = (over: Partial<MasterJobItem>) => {
  const filled: Record<string | symbol, unknown> = { state: { stage: "booked", reached: 0, of: 0 }, marks: [], containerNumbers: [], houseNumbers: [], ...over };
  const blank = new Proxy({}, { get: (_, key) => filled[key] ?? "" });
  return blank as MasterJobItem;
};
/** The rows' values of `key` with the column sorted from the bottom up. */
const sorted = (key: string, jobs: Partial<MasterJobItem>[]) => {
  const compare = column(key).sorter as (a: MasterJobItem, b: MasterJobItem) => number;
  return jobs.map(job).sort(compare).map((m) => column(key).text(m));
};

describe("the master jobs list's columns", () => {
  // Passed to the column, but the Shipments grid's own name won: the list went on saying "Originals Received".
  it("name the carrier's release as MBL Details does, and the shared fields as the Shipments grid", () => {
    const titles = ["originalsReceivedDate", "telexReleaseReceivedDate", "deliveryOrderDate", "vessel", "equipment"].map((key) => column(key).title);
    expect(titles).toEqual(["Carrier's Originals Received", "Carrier's Telex Release", "Carrier's Delivery Order", "Vessel", "Equipment"]);
  });

  it("find a master job by the number it had before its Load Type (MJ30-0146)", () => {
    const found = rowSearch(columns);
    const consol = job({ mczNumber: "MCZCONSOL00000007" });
    for (const typed of ["MCZ00000007", "mczfull00000007", "consol", "MCZCONSOL00000007"]) expect(found(consol, typed)).toBe(true);
    expect(found(consol, "MCZ00000008")).toBe(false);
  });

  it("keep only the picked shipping line, not one whose name holds it (MJ30-0196)", () => {
    const line = column("shippingLine");
    const passes = (shippingLine: string) => matchesGridFilters(job({ shippingLine }), [{ key: "shippingLine", value: "TEST Rejdar" }], (m) => line.text(m), () => line.exactFilter === true);
    expect(passes("TEST Rejdar ")).toBe(true);
    expect(passes("TEST Rejdar Sever")).toBe(false);
  });

  it("sort figures by their value, typed with spaces or a comma (MJ30-0244)", () => {
    expect(sorted("pcs", [{ pcs: "1 000" }, { pcs: "20" }, { pcs: "" }, { pcs: "5" }])).toEqual(["", "5", "20", "1 000"]);
    expect(sorted("totalVolumeCbm", [{ totalVolumeCbm: "1 200,5" }, { totalVolumeCbm: "9.7" }, { totalVolumeCbm: "9,5" }, { totalVolumeCbm: "9,755" }])).toEqual(["9,5", "9.7", "9,755", "1 200,5"]);
  });

  it("sort a closing by its time within the day (MJ30-0245)", () => {
    const at = (closingDate: string | null, closingTime = "") => ({ closingDate, closingTime });
    expect(sorted("closingDate", [at("2026-12-23", "12:00"), at("2026-12-24"), at("2026-12-23", "08:30"), at("2026-12-23")])).toEqual([
      "23.12.2026",
      "23.12.2026 08:30",
      "23.12.2026 12:00",
      "24.12.2026",
    ]);
  });

  it("sort by Load Type as it reads (MJ30-0243)", () => {
    expect(sorted("loadType", [{ loadType: "Full Load" }, { loadType: "" }, { loadType: "Consolidation" }])).toEqual(["", "Consolidation", "Full Load"]);
  });

  it("have the people and the day it was made, only Handled By shown at first, found by name or e-mail (MJ30-0210)", () => {
    const titles = ["personInCharge", "holidayCover", "createdBy", "createdOn"].map((k) => [column(k).title.toLowerCase(), column(k).defaultVisible]);
    expect(titles).toEqual([["handled by", true], ["holiday cover", false], ["created by", false], ["created on", false]]);
    const found = rowSearch(columns);
    const hers = job({ personInCharge: "eva@firma.cz" });
    expect(found(hers, "eva mala") && found(hers, "eva@firma")).toBe(true);
    expect(column("createdOn").text(job({ createdAt: "2026-12-25T10:00:00.000Z" }))).toBe(formatDateTime("2026-12-25T10:00:00.000Z"));
    expect(sorted("personInCharge", [{ personInCharge: "adam@firma.cz" }, { personInCharge: "eva@firma.cz" }])).toEqual(["Eva Malá (eva@firma.cz)", "Zdeněk Adam (adam@firma.cz)"]);
  });

  it("show the state, what needs a look and the ETA to the warehouse, and find by a container or a shipment number (S1-S3)", () => {
    for (const key of ["state", "marks", "etaWarehouse"]) expect(column(key).defaultVisible).not.toBe(false);
    const found = rowSearch(columns);
    const consol = job({
      containerNumbers: ["TESU2061527"],
      houseNumbers: ["CZLCL00000137"],
      state: { stage: "in_warehouse", reached: 4, of: 6 },
      marks: [{ key: "nobody", tone: "red", text: "Nobody in Handled By", tab: "mbl" }],
    });
    for (const typed of ["tesu2061527", "TESU206152-7", "CZLCL00000137", "in warehouse 4/6", "nobody in"]) expect(found(consol, typed)).toBe(true);
    expect(found(consol, "CZLCL00000138")).toBe(false);
  });

  it("show the next deadline, the earliest first and none last (E3)", () => {
    expect(column("nextDeadline").defaultVisible).not.toBe(false);
    const due = (over: object) => ({ nextDeadline: { key: "siClosing", date: "2026-12-31", time: "12:00", days: 1, state: "urgent", ...over } }) as Partial<MasterJobItem>;
    expect(column("nextDeadline").text(job(due({})))).toBe("SI closing tomorrow 12:00");
    expect(sorted("nextDeadline", [{ nextDeadline: null }, due({}), due({ time: "" }), due({ key: "vgmClosing", time: "09:00" })])).toEqual(["VGM closing tomorrow 09:00", "SI closing tomorrow 12:00", "SI closing tomorrow", ""]);
  });

  it("search several thousand master jobs without reading them again for every letter (MJ30-0283)", () => {
    const jobs = Array.from({ length: 5000 }, (_, i) => job({ mczNumber: `MCZCONSOL${String(i + 1).padStart(8, "0")}`, vessel: "MSC ANNA" }));
    const found = rowSearch(columns);
    expect(jobs.filter((m) => found(m, "MCZ00000001"))).toHaveLength(1);
    expect(jobs.filter((m) => found(m, "msc anna"))).toHaveLength(5000);
  });
});
