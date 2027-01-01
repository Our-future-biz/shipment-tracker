import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SCHEDULE_NOTE } from "./schedule";
import { describe, expect, it, vi } from "vitest";
import type { Schedule } from "./schedule";
import { buildSchedulePdf } from "./schedulePdf";

// What each cell was drawn as, cut or not.
const drawn = vi.hoisted((): string[] => []);
vi.mock("@/lib/loadListPdf", async (original) => {
  const real = await original<typeof import("@/lib/loadListPdf")>();
  return { ...real, oneLine: (...args: Parameters<typeof real.oneLine>) => { const line = real.oneLine(...args); drawn.push(line); return line; } };
});

// jsPDF writes its text uncompressed here, so what the PDF says can be read back.
const textOf = (s: Schedule) => {
  const doc = buildSchedulePdf(s);
  return (doc.internal as unknown as { pages: string[][] }).pages.flat().filter((l) => typeof l === "string").join("\n");
};
const LONG = "Shanghai Waigaoqiao Container Terminal Phase Five (CNSHA) -> Hamburg Container Terminal Altenwerder (DEHAM) -> Praha Uhrineves THE HUB";
const row = (route: string) => ({ sailing: "WEEK 51", route, cutoff: "10.01.2027 14:00", documents: "12.01.2027 12:00", departure: "17.01.2027", eta: "-", atHub: "-" });

describe("the schedule PDF a customer is sent (COL-2779)", () => {
  it("says a long route whole, on as many lines as it needs: never without its port of discharge or hub", () => {
    const text = textOf({ title: "TEST", route: LONG, rowRoutes: false, withDocuments: true, madeOn: "17.12.2026", note: SCHEDULE_NOTE, rows: [row(LONG)] });
    expect(text).toContain("HUB");
    expect(text).not.toContain("...");
  });

  it("says each sailing's own long route whole too", () => {
    const text = textOf({ title: "TEST", route: "", rowRoutes: true, withDocuments: true, madeOn: "17.12.2026", note: SCHEDULE_NOTE, rows: [row(`${LONG} ONE`), row(`${LONG} TWO`)] });
    expect(text).toContain("ONE");
    expect(text).toContain("TWO");
    expect(text).not.toContain("...");
  });

  it("never cuts a day with its hour, in the face the customer is sent, with the documents column and without (Council Outlay 19, K12)", () => {
    const face = (file: string) => readFileSync(join(__dirname, "../../../../public/fonts", file)).toString("base64");
    const fonts = { regular: face("DejaVuSans.ttf"), bold: face("DejaVuSans-Bold.ttf") };
    for (const withDocuments of [true, false]) {
      drawn.length = 0;
      buildSchedulePdf({ title: "TEST", route: "", rowRoutes: false, withDocuments, madeOn: "17.12.2026", note: SCHEDULE_NOTE, rows: [{ ...row(""), eta: "27.01.2027", atHub: "30.01.2027" }] }, fonts);
      expect(drawn).toEqual(expect.arrayContaining(["10.01.2027 14:00", "17.01.2027", "27.01.2027", "30.01.2027", ...(withDocuments ? ["12.01.2027 12:00"] : [])]));
    }
  });
});
