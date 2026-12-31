import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FILE_KINDS, FILE_MAX_BYTES, fileProblem, filePlace, isOfSailing, isPhoto } from "./agentFiles";

describe("the files a handling agent sends", () => {
  it("offers the kinds the server takes, under the same names", () => {
    const server = readFileSync(join(process.cwd(), "../api/services/shipments/lib/coLoadingAgentFile.ts"), "utf8");
    const kinds = [...server.matchAll(/^ {2}(\w+): \{ label: "([^"]+)", of: "(\w+)"/gm)].map(([, value, label, of]) => ({ value, label, of }));
    expect(kinds).toHaveLength(12);
    expect([...FILE_KINDS.shipment.map((k) => ({ ...k, of: "shipment" })), ...FILE_KINDS.box.map((k) => ({ ...k, of: "box" }))]).toEqual(kinds);
  });

  it("says before sending what the server would refuse", () => {
    expect(fileProblem({ name: "PL 1.PDF", size: 10 })).toBeNull();
    expect(fileProblem({ name: "a.pdf", size: 0 })).toContain("empty");
    expect(fileProblem({ name: "a.pdf", size: FILE_MAX_BYTES + 1 })).toContain("15 MB");
    expect(fileProblem({ name: "a.html", size: 10 })).toContain("only a PDF");
    expect(fileProblem({ name: "noext", size: 10 })).toContain("only a PDF");
  });

  it("puts a file on the page of the box it is of, or of its shipment's box now", () => {
    expect(isOfSailing({ shipmentId: null, sailing: { id: "s1" } }, "s1", [])).toBe(true);
    expect(isOfSailing({ shipmentId: null, sailing: null }, "s1", [])).toBe(false);
    expect(isOfSailing({ shipmentId: "a", sailing: { id: "s1" } }, "s1", ["b"])).toBe(false);
    expect(isOfSailing({ shipmentId: "a", sailing: null }, "s1", ["a"])).toBe(true);
  });

  it("names the place, and tells photos apart", () => {
    const sailing = { name: "WEEK 2" };
    expect([filePlace({ shipmentId: null, jobNumber: "", sailing }), filePlace({ shipmentId: null, jobNumber: "", sailing }, true), filePlace({ shipmentId: "a", jobNumber: "", sailing }, true), filePlace({ shipmentId: "a", jobNumber: "CZ1", sailing: null })]).toEqual(["The box", "The box of WEEK 2", "(no number yet)", "CZ1"]);
    expect([isPhoto("stuffing"), isPhoto("cargo_photo"), isPhoto("mbl")]).toEqual([true, true, false]);
  });
});
