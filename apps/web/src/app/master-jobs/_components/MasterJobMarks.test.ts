import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { MasterJobMarks, MasterJobStatusLine } from "./MasterJobMarks";

const marks: MasterJobItem["marks"] = [
  { key: "eta_passed", tone: "red", text: "ETA 20.12. passed, no ATA", tab: "mbl" },
  { key: "papers", tone: "amber", text: "2 of 3 without customs paperwork", tab: "shipments" },
];
const line = (over: Partial<MasterJobItem>, warehouse: Parameters<typeof MasterJobStatusLine>[0]["warehouseContainers"], note = "") =>
  renderToStaticMarkup(
    createElement(MasterJobStatusLine, {
      masterJob: { state: { stage: "in_warehouse", reached: 1, of: 3 }, freightMode: "Sea Freight", marks: [], sailing: null, ...over } as MasterJobItem,
      warehouseContainers: warehouse,
      note,
      onOpenNote: () => {},
      onOpen: () => {},
    }),
  );

describe("what needs a look on a master job", () => {
  it("shows the first in the list with how many more, and all of them in the header", () => {
    const list = renderToStaticMarkup(createElement(MasterJobMarks, { marks, most: 1, onOpen: () => {} }));
    expect(list).toContain("ETA 20.12. passed, no ATA");
    expect(list).toContain("+1");
    expect(list).toContain('title="2 of 3 without customs paperwork"');
    expect(line({ marks }, []).match(/<button/g)).toHaveLength(2);
  });

  it("links to its sailing and its warehouse containers, and leaves out what it does not have", () => {
    const html = line({ sailing: { id: "s1", serviceId: "v1", name: "MSC Anna 445W" } }, [{ id: "c1", number: "TESU2061527", gateOutAt: null }]);
    expect(html).toContain("In warehouse 1/3");
    expect(html).toContain('href="/co-loading/v1/sailings/s1"');
    expect(html).toContain('href="/warehouse/containers/c1"');
    for (const none of [line({}, []), line({}, null)]) {
      expect(none).not.toContain("<a ");
      expect(none).not.toContain("Needs a look");
      expect(none).not.toContain("Hand-over Note");
    }
  });

  it("shows the hand-over note, on every tab", () => {
    expect(line({}, [], "Seal still to check")).toMatch(/Hand-over Note[\s\S]*Seal still to check<\/button>/);
  });
});
