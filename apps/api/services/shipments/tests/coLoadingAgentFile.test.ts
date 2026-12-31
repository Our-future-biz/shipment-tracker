import { describe, expect, it } from "vitest";
import { AGENT_FILE_KINDS, agentFileType, cleanFileName, filedName, isReplaceable, kindProblem, PRIVATE_TYPES, shareProblem } from "../lib/coLoadingAgentFile";
import { DOCUMENT_TYPES } from "../lib/requiredDocuments";

const PDF = Buffer.from("%PDF-1.7 x");
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]);
const zip = (...parts: string[]) => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(parts.join("\0"))]);

describe("a handling agent's file", () => {
  it("is taken for what its bytes are, and only when its name says the same", () => {
    expect(agentFileType("pl.PDF", PDF)).toEqual({ type: "application/pdf" });
    expect(agentFileType("a.jpeg", JPG)).toEqual({ type: "image/jpeg" });
    expect(agentFileType("pl.xlsx", zip("[Content_Types].xml", "xl/workbook.xml"))).toMatchObject({ type: expect.stringContaining("spreadsheetml") });
    for (const [name, bytes] of [["pl.html", PDF], ["pl", PDF], ["pl.pdf", JPG], ["pl.pdf", Buffer.from("<html>")], ["a.svg", Buffer.from("<svg/>")], ["a.gif", Buffer.from("GIF89a")], ["a.zip", zip("x.exe")], ["a.xlsx", zip("word/document.xml")], ["a.xlsx", Buffer.from("xl/workbook.xml")], ["a.exe", Buffer.from("MZ")]] as const)
      expect(agentFileType(name, bytes), name).toHaveProperty("error");
  });

  it("holds no macros", () => {
    expect(agentFileType("pl.xlsx", zip("xl/workbook.xml", "xl/vbaProject.bin"))).toEqual({ error: expect.stringContaining("macros") });
  });

  it("keeps a plain name", () => {
    expect(cleanFileName("C:\\tmp\\..\\pack ing.pdf")).toBe("pack ing.pdf");
    expect(cleanFileName("../../etc/a.pdf")).toBe("a.pdf");
    expect(cleanFileName("in\u202evoice\r\n<1>.pdf")).toBe("invoice_1_.pdf");
    expect(cleanFileName("REPLACED – Replaced - pl.pdf")).toBe("pl.pdf");
    const long = cleanFileName(`${"x".repeat(400)}.pdf`);
    expect([long.length, long.endsWith(".pdf")]).toEqual([200, true]);
  });

  it("is of a kind of its place, each filed under a type we have", () => {
    expect([kindProblem("packing", "shipment"), kindProblem("mbl", "box")]).toEqual([null, null]);
    for (const [kind, of] of [["packing", "box"], ["mbl", "shipment"], ["constructor", "box"], ["", "shipment"]] as const) expect(kindProblem(kind, of), kind).toBeTruthy();
    for (const k of Object.values(AGENT_FILE_KINDS)) expect(DOCUMENT_TYPES).toContain(k.documentType);
  });

  it("says in its filed name what its type does not", () => {
    expect([filedName("stuffing", "1.jpg"), filedName("packing", "1.pdf"), filedName("other", "1.pdf")]).toEqual(["Stuffing photo - 1.jpg", "1.pdf", "1.pdf"]);
    expect(["packing", "manifest", "stuffing", "other"].map(isReplaceable)).toEqual([true, true, false, false]);
  });
});

describe("a document shown to the agent", () => {
  it("is never one of what others charge us, nor one with no type", () => {
    expect(PRIVATE_TYPES).toHaveLength(6);
    expect([shareProblem("Seafreight Charges"), shareProblem("")].every(Boolean)).toBe(true);
    expect([shareProblem("Invoice"), shareProblem("Master Bill of Lading"), shareProblem("Other")]).toEqual([null, null, null]);
  });
});
