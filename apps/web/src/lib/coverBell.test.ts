import { describe, expect, it } from "vitest";
import { coverLines, coverMasterJobLines } from "./coverBell";

const notice = (n: number, over: Partial<Parameters<typeof coverLines>[0][number]> = {}) => ({
  shipmentId: `s${n}`,
  jobNumber: `CZFCL0000000${n}`,
  role: "Handled By" as const,
  by: "Jana Nováková",
  at: "2026-12-29T09:00:00Z",
  openCount: 0,
  titles: [],
  ...over,
});

describe("the bell's lines of shipments somebody handed over to the user (SH31-4118)", () => {
  it("names the job and the role of one with nothing to do, and leads to it", () => {
    expect(coverLines([notice(1)])).toEqual([
      {
        key: "s1",
        title: "Handed over to you · CZFCL00000001",
        text: "You are now its Handled By",
        by: "Jana Nováková",
        at: "2026-12-29T09:00:00Z",
        href: "/shipments/s1",
        shipmentIds: ["s1"],
      },
    ]);
  });

  it("keeps the line of one with open to-dos, which leads to them", () => {
    const [line] = coverLines([notice(1, { role: "Holiday Cover", openCount: 4, titles: ["Call the depot", "Book the truck", "Send the SI"] })]);
    expect(line).toMatchObject({
      title: "4 open to-dos · CZFCL00000001",
      text: "You are now its Holiday Cover: Call the depot · Book the truck · Send the SI · …",
      href: "/shipments/s1?tab=notes",
    });
  });

  it("puts a bulk hand-over in one line, but for those with to-dos, and reads them all with it", () => {
    const lines = coverLines([notice(1), notice(2, { openCount: 1, titles: ["Call the depot"] }), notice(3), notice(4), notice(5), notice(6, { by: "Petr" })]);
    expect(lines.map((l) => l.title)).toEqual(["4 shipments handed over to you", "1 open to-do · CZFCL00000002", "Handed over to you · CZFCL00000006"]);
    expect(lines[0]).toMatchObject({
      text: "You are now their Handled By: CZFCL00000001 · CZFCL00000003 · CZFCL00000004 · …",
      href: "/shipments?mine=1",
      shipmentIds: ["s1", "s3", "s4", "s5"],
    });
    // Three are still told one by one.
    expect(coverLines([notice(1), notice(2), notice(3)])).toHaveLength(3);
  });
});

describe("the bell's lines of master jobs somebody handed over to the user", () => {
  const given = (n: number, by = "Jana") => ({ masterJobId: `m${n}`, mczNumber: `MCZ0000000${n}`, role: "Handled By" as const, by, at: "2027-01-02T09:00:00Z" });

  it("is one that leads to it, or one for all from one person", () => {
    expect(coverMasterJobLines([given(1)])).toMatchObject([{ title: "Handed over to you · MCZ00000001", text: "You are now its Handled By", href: "/master-jobs?open=m1", masterJobIds: ["m1"] }]);
    const lines = coverMasterJobLines([given(1), given(2), given(3, "Petr")]);
    expect(lines.map((l) => [l.title, l.text])).toEqual([
      ["2 master jobs handed over to you", "You are now their Handled By: MCZ00000001 · MCZ00000002"],
      ["Handed over to you · MCZ00000003", "You are now its Handled By"],
    ]);
    expect(lines[0]).toMatchObject({ href: "/master-jobs?mine=1", masterJobIds: ["m1", "m2"], shipmentIds: [] });
  });
});
