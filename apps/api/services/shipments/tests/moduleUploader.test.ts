import { describe, expect, it } from "vitest";
import { moduleUploader } from "../lib/moduleUploader";

describe("moduleUploader (run 5, TC-1581: a haulier's POD read 'Unknown')", () => {
  it("names the module a file came from", () => {
    expect(moduleUploader("trucking:4f2a")).toBe("Trucking (haulier's POD)");
    expect(moduleUploader("trucking:exception:e1")).toBe("Trucking (exception)");
    expect(moduleUploader("import-instructions:r1")).toBe("Import Instructions");
    expect(moduleUploader("tracking-reading:abc")).toBe("Tracking (document reading)");
    expect(moduleUploader("agent:f1")).toBe("The handling agent");
  });
  it("is empty for a person's own upload", () => {
    expect(moduleUploader("")).toBe("");
    expect(moduleUploader(null)).toBe("");
  });
});
