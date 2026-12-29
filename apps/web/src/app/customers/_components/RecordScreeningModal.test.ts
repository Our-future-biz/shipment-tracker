import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The dialog's body alone: antd's modal renders in a portal, which static markup leaves out.
vi.mock("@/components/AppModal", () => ({ AppModal: ({ children }: { children: ReactNode }) => children }));

import { RecordScreeningModal } from "./RecordScreeningModal";

const html = (current: string) =>
  renderToStaticMarkup(
    createElement(RecordScreeningModal, {
      open: true,
      onClose: () => undefined,
      title: "Record a screening",
      subtitle: "TEST s.r.o.",
      current,
      isManager: true,
      saving: false,
      onRecord: async () => undefined,
    }),
  );

/** How many labels are still open where `text` starts. */
const labelsAround = (markup: string, text: string) => {
  const before = markup.slice(0, markup.indexOf(text));
  return before.split("<label").length - before.split("</label>").length;
};

describe("RecordScreeningModal", () => {
  // A label passes a click on its caption to the first control inside it: here "Clear", so a click on
  // "What it found" turned a match into a clear screening.
  it.each(["", "match", "possible_match"])("keeps the caption of the result outside any label (on record: '%s')", (current) => {
    const markup = html(current);
    expect(markup).toContain("What it found");
    expect(labelsAround(markup, "What it found")).toBe(0);
  });

  it("keeps the text fields' captions as labels, so a click on them goes into the field", () => {
    const markup = html("");
    expect(labelsAround(markup, "Lists checked</span>")).toBe(1);
    expect(labelsAround(markup, "Note (if any)")).toBe(1);
  });
});
