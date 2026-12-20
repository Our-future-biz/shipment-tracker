import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ api: {} }));

import { HubMissing } from "./CockpitNotes";

describe("the red line of LTL that cannot be planned (our warehouse's address not set)", () => {
  it("counts the consignments the Cockpit shows: a narrowed one's own, so it never says everyone's", () => {
    // As a Cockpit narrowed to a person or a customer shows it (it once said so with `narrowed`).
    const narrowedCockpit = { waiting: 3, narrowed: true };
    const html = renderToStaticMarkup(createElement(HubMissing, narrowedCockpit)).replaceAll("<!-- -->", "");
    expect(html).toContain("3 LTL consignments cannot be planned");
    expect(html).not.toContain("everyone");
  });
});
