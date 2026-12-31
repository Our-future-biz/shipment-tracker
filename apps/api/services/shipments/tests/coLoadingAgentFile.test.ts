import { zipSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { AGENT_FILE_KINDS, agentFileType, cleanFileName, filedName, isReplaceable, kindProblem, PRIVATE_TYPES, shareProblem, paperAddress } from "../lib/coLoadingAgentFile";
import { DOCUMENT_TYPES } from "../lib/requiredDocuments";

const PDF = Buffer.from("%PDF-1.7 x");
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]);
const TYPES = "[Content_Types].xml";
/** An Office file as it is built: its list of what the parts are, and the parts. */
const zip = (types: string, ...parts: string[]) => Buffer.from(zipSync(Object.fromEntries([[TYPES, strToU8(`<Types>${types}</Types>`)], ...parts.map((p) => [p, strToU8("x")] as const)])));

describe("a handling agent's file", () => {
  it("is taken for what its bytes are, and only when its name says the same", () => {
    expect(agentFileType("pl.PDF", PDF)).toEqual({ type: "application/pdf" });
    expect(agentFileType("a.jpeg", JPG)).toEqual({ type: "image/jpeg" });
    expect(agentFileType("pl.xlsx", zip("", "xl/workbook.xml"))).toMatchObject({ type: expect.stringContaining("spreadsheetml") });
    for (const [name, bytes] of [["pl.html", PDF], ["pl", PDF], ["pl.pdf", JPG], ["pl.pdf", Buffer.from("<html>")], ["a.svg", Buffer.from("<svg/>")], ["a.gif", Buffer.from("GIF89a")], ["a.zip", zip("", "x.exe")], ["a.xlsx", zip("", "word/document.xml")], ["a.xlsx", Buffer.from("xl/workbook.xml")], ["a.exe", Buffer.from("MZ")]] as const)
      expect(agentFileType(name, bytes), name).toHaveProperty("error");
  });

  it("holds no macros, whatever they are called inside it", () => {
    for (const [name, bytes] of [["a.xlsx", zip("", "xl/workbook.xml", "xl/vbaProject.bin")], ["a.xlsx", zip("", "xl/workbook.xml", "XL/VBAPROJECT.BIN")], ["a.xlsx", zip("", "xl/workbook.xml", "xl/macrosheets/sheet1.xml")], ["a.docx", zip('<Override PartName="/word/x.bin" ContentType="application/vnd.ms-office.vbaProject"/>', "word/document.xml", "word/x.bin")], ["a.docx", zip('<Override PartName="/word/document.xml" ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/>', "word/document.xml")]] as const)
      expect(agentFileType(name, bytes), name).toEqual({ error: expect.stringContaining("macros") });
    // Its cells may speak of them.
    expect(agentFileType("a.xlsx", Buffer.from(zipSync({ [TYPES]: strToU8("<Types/>"), "xl/workbook.xml": strToU8("x"), "xl/sharedStrings.xml": [strToU8("vbaProject.bin"), { level: 0 }] })))).toHaveProperty("type");
  });

  it("holds no other file and no program; a chart in a Word file keeps its figures", () => {
    for (const part of ["word/embeddings/oleObject1.bin", "word/embeddings/setup.exe", "word/activeX/activeX1.xml"]) expect(agentFileType("a.docx", zip("", "word/document.xml", part)), part).toEqual({ error: expect.stringContaining("put inside") });
    expect(agentFileType("a.docx", zip("", "word/document.xml", "word/embeddings/Microsoft_Excel_Sheet.xlsx"))).toHaveProperty("type");
  });

  it("has no password, and can be read as what it says it is", () => {
    const locked = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(600)]);
    expect(agentFileType("a.xlsx", locked)).toEqual({ error: expect.stringContaining("password") });
    const good = zip("", "xl/workbook.xml");
    for (const bad of [good.subarray(0, good.length - 30), Buffer.from(zipSync({ "xl/workbook.xml": strToU8("x") })), zip("&#118;ba", "xl/workbook.xml"), zip("", "xl/workbook.xml", "xl/Workbook.xml")]) expect(agentFileType("a.xlsx", bad)).toEqual({ error: expect.stringContaining("could not be read") });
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

describe("the public link of a paper", () => {
  it("names one of the two kinds, the paper and its token, and nothing else opens", () => {
    expect(paperAddress("/co-loading/agent-papers/sent/abc/content?t=x.y")).toEqual({ kind: "sent", id: "abc", token: "x.y", download: false });
    expect(paperAddress("/co-loading/agent-papers/shown/abc/content?t=x.y&download=1")).toEqual({ kind: "shown", id: "abc", token: "x.y", download: true });
    expect(paperAddress("/co-loading/agent-papers/sent/abc/content")).toMatchObject({ token: null });
    for (const url of ["/co-loading/agent-papers/other/abc/content?t=x", "/co-loading/agent-papers", "/", "", undefined, "/co-loading/agent-papers/SENT/abc/content"]) expect(paperAddress(url), String(url)).toBeNull();
    // An address of another host changes nothing: only the path and the token are read.
    expect(paperAddress("http://elsewhere.test/co-loading/agent-papers/sent/abc/content?t=x")).toMatchObject({ kind: "sent", id: "abc" });
  });
});
