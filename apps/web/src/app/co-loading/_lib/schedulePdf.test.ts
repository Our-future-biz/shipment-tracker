import { SCHEDULE_NOTE } from "./schedule";
import { describe, expect, it } from "vitest";
import type { Schedule } from "./schedule";
import { buildSchedulePdf } from "./schedulePdf";

// jsPDF writes its text uncompressed here, so what the PDF says can be read back.
const textOf = (s: Schedule) => {
  const doc = buildSchedulePdf(s);
  return (doc.internal as unknown as { pages: string[][] }).pages.flat().filter((l) => typeof l === "string").join("\n");
};
const LONG = "Shanghai Waigaoqiao Container Terminal Phase Five (CNSHA) -> Hamburg Container Terminal Altenwerder (DEHAM) -> Praha Uhrineves THE HUB";
const row = (route: string) => ({ sailing: "WEEK 51", route, cutoff: "10.01.2027", departure: "17.01.2027", eta: "-", atHub: "-" });

describe("the schedule PDF a customer is sent (COL-2779)", () => {
  it("says a long route whole, on as many lines as it needs: never without its port of discharge or hub", () => {
    const text = textOf({ title: "TEST", route: LONG, rowRoutes: false, madeOn: "17.12.2026", note: SCHEDULE_NOTE, rows: [row(LONG)] });
    expect(text).toContain("HUB");
    expect(text).not.toContain("...");
  });

  it("says each sailing's own long route whole too", () => {
    const text = textOf({ title: "TEST", route: "", rowRoutes: true, madeOn: "17.12.2026", note: SCHEDULE_NOTE, rows: [row(`${LONG} ONE`), row(`${LONG} TWO`)] });
    expect(text).toContain("ONE");
    expect(text).toContain("TWO");
    expect(text).not.toContain("...");
  });
});
