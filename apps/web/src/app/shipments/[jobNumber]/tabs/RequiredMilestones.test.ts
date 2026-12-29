import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { REQUIRED_DOCUMENT_TYPES } from "@/lib/documentTypes";
import { RequiredMilestones } from "./RequiredMilestones";

const text = (props: Partial<Parameters<typeof RequiredMilestones>[0]>) =>
  renderToStaticMarkup(createElement(RequiredMilestones, { byType: new Map(), loading: false, wanted: REQUIRED_DOCUMENT_TYPES, ...props })).replaceAll("<!-- -->", "");

describe("the required documents", () => {
  it("counts what is in and says what is missing", () => {
    const html = text({ byType: new Map([["Invoice", { fileName: "a.pdf" }]]) });
    expect(html).toContain("1 / 6");
    expect(html).toContain("5 required documents are missing");
    expect(html).toContain("Missing");
  });

  it("shows and counts only what the shipment needs", () => {
    const html = text({ wanted: ["Invoice", "Packing list", "MSDS"] });
    expect(html).toContain("0 / 3");
    expect(html).not.toContain("Bill of Lading");
    expect(html).toContain("Safety Paperwork");
  });

  it("says neither while the list is not read: no 0 of 6, nothing missing", () => {
    const html = text({ loading: true });
    expect(html).toContain("Packing list");
    expect(html).not.toMatch(/\d+ \/ \d+/);
    expect(html).not.toMatch(/missing/i);
  });
});
