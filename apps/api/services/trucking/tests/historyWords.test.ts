import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { AVIZACE_CHANNEL_WORD, AVIZACE_CHANNELS } from "../lib/avizaceRules";
import { DOCUMENT_KIND_LABEL, DOCUMENT_KINDS } from "../lib/truckingFiles";
import { formatDay } from "../lib/format";

// The consignment's history reads as words, not codes (T9): "ADR transport document uploaded", "given by e-mail".

describe("the history's words", () => {
  it("names every document kind, the ADR one in full", () => {
    expect(DOCUMENT_KINDS.map((k) => DOCUMENT_KIND_LABEL[k])).toEqual(["POD", "CMR", "Delivery note", "ADR transport document", "Document"]);
  });

  it("says how the delivery notice was given in words", () => {
    expect(AVIZACE_CHANNELS.map((c) => AVIZACE_CHANNEL_WORD[c])).toEqual(["phone", "e-mail", "SMS", "another way"]);
  });

  it("writes a promised day as the screens do", () => {
    expect(formatDay("2026-12-10")).toBe("10 Dec 2026");
  });
});
