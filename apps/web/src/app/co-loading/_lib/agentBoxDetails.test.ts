import { describe, expect, it } from "vitest";
import { containerLine, correctionsInOrder, detailsForm, numberProblem } from "./agentBoxDetails";
import { boxCsv } from "./agentHome";
import { manifestOf } from "./manifest";
import { buildManifestPdf } from "./manifestPdf";

const NONE = { containerNumber: "", sealNumber: "", tareKg: null, vgmKg: null };

describe("the box details form", () => {
  it("has a line per container, filled with what was given, and keeps one given too many", () => {
    expect(detailsForm(null, 2).containers).toEqual([NONE, NONE]);
    const given = { masterBolNumber: "M", bookingNumber: "", stuffingDate: null, containers: [{ ...NONE, sealNumber: "1" }, { ...NONE, sealNumber: "2" }] };
    expect(detailsForm(given, 1).containers.map((c) => c.sealNumber)).toEqual(["1", "2"]);
  });
  it("says a wrong container number, not an empty one", () => {
    expect(numberProblem("")).toBeNull();
    expect(numberProblem("MSKU6119029")).toBeNull();
    expect(numberProblem("MSKU6119027")).toMatch(/last digit/);
    expect(numberProblem("MSKU61")).toMatch(/7 digits/);
  });
  it("writes a container in a line", () => {
    expect(containerLine({ containerNumber: "MSKU6119029", sealNumber: "", tareKg: 2200, vgmKg: null })).toBe("MSKU6119029 · no seal yet · tare 2,200 kg");
  });
  it("puts the corrections that wait first", () => {
    const c = (id: string, sentAt: string, doneAt: string | null) => ({ id, kind: "seal" as const, text: "", sentByName: "", sentAt, doneAt, doneByName: "", answer: "" });
    expect(correctionsInOrder([c("a", "1", "9"), c("b", "2", null), c("c", "3", null)]).map((x) => x.id)).toEqual(["c", "b", "a"]);
  });
});

const own = (more = {}) => ({ id: "1", jobNumber: "CZ1", houseBolNumber: "HBL1", shipper: "Škoda", consignee: "Wuhan", customer: "Our customer", cancelled: false, loadState: "loaded", colli: 2, weightKg: 100, volumeCbm: 1.5, freightTons: 1.5, dangerous: false, adr: [], ...more });
const other = (more = {}) => ({ colli: 3, weightKg: 50, volumeCbm: 1, freightTons: 1, waiting: false, named: { houseBolNumber: "HBL2", shipper: "Kovo", consignee: "Trade", dangerous: true, adr: ["UN1263 class 3"] }, ...more });
const box = { own: [own(), own({ id: "2", loadState: "short_shipped" }), own({ id: "3", cancelled: true })], bookings: [], others: [other(), other({ waiting: true, named: undefined }), other({ named: undefined })] } as never;
const arrival = { masterBolNumber: "MAEU1", carrier: "Maersk", containers: [{ containerNumber: "MSKU6119029", sealNumber: "S1", type: "40' HC" }], actualDeparture: "2026-12-30", estimatedArrival: null, actualArrival: null };
const manifest = manifestOf("WEEK 2", box, arrival, "31.12.2026", (d) => d);

describe("the manifest", () => {
  it("lists what went in the box, without our job number or customer", () => {
    expect(manifest.lines.map((l) => [l.houseBolNumber, l.shipper, l.dangerous])).toEqual([["HBL1", "Škoda", ""], ["HBL2", "Kovo", "UN1263 class 3"], ["", "Other cargo", ""]]);
    expect(manifest.totals).toEqual({ colli: 8, weightKg: 200, volumeCbm: 3.5 });
    expect(JSON.stringify(manifest)).not.toMatch(/CZ1|Our customer/);
    expect(manifest.facts).toContainEqual(["Estimated arrival", ""]);
  });
  it("prints every line, with the headings again on each page", () => {
    const many = { ...manifest, lines: Array.from({ length: 60 }, (_, i) => ({ ...manifest.lines[1]!, houseBolNumber: `HB-${i}` })) };
    const doc = buildManifestPdf(many);
    const pages = (doc.internal as unknown as { pages: string[][] }).pages.filter(Boolean).map((p) => p.join("\n"));
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
    expect(pages.filter((p) => p.includes("(CONSIGNEE)"))).toHaveLength(doc.getNumberOfPages());
    for (const i of [0, 30, 59]) expect(pages.join("\n")).toContain(`(HB-${i})`);
    expect(pages.join("\n")).toContain("MSKU6119029");
  });
  it("stands in the CSV with the container under it", () => {
    const rows = boxCsv(box, arrival);
    expect(rows).toContainEqual(["Other cargo", "HBL2", "Kovo", "Trade", expect.anything(), expect.anything(), expect.anything(), expect.anything(), "UN1263 class 3", ""]);
    expect(rows).toContainEqual(["Master B/L", "MAEU1"]);
    expect(boxCsv(box).some((r) => r[0] === "Master B/L")).toBe(false);
  });
});
