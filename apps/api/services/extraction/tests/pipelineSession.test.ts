import { describe, expect, it, vi } from "vitest";

// The Encore runtime and the AI client aren't loaded under vitest.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn() } }));
// The classifier answers each page by its number, as the real one does (classesByPage).
vi.mock("../services/extraction.service", () => ({ classifyPages: vi.fn(async (pages: { pageNum: number }[]) => pages.map((p) => ({ page: p.pageNum, type: "HBL", ref: "" }))), extractFromPages: vi.fn() }));
// A PDF splits into as many pages as its "content" says - refused, as the real one is, past `maxPages`.
vi.mock("../lib/pdf", () => {
  class TooManyPagesError extends Error {
    constructor(readonly pageCount: number) {
      super(`The PDF has ${pageCount} pages`);
    }
  }
  class ProtectedPdfError extends Error {}
  return {
    ProtectedPdfError,
    detectMediaType: (name: string) => (name.endsWith(".png") ? "image/png" : name.endsWith(".docx") ? "application/octet-stream" : "application/pdf"),
    TooManyPagesError,
    splitPdfToPages: vi.fn(async (base64: string, maxPages = Number.POSITIVE_INFINITY) => {
      if (base64 === "protected") throw new ProtectedPdfError();
      if (!Number.isFinite(Number(base64))) throw new Error("No PDF header found");
      if (Number(base64) > maxPages) throw new TooManyPagesError(Number(base64));
      return Array.from({ length: Number(base64) }, (_, i) => `page-${i}`);
    }),
  };
});
vi.mock("../services/places.service", () => ({ canonicalizeRecords: vi.fn() }));
// What the company made from a pre-alert already (Shipments): nothing, unless a test says so.
const readingMatches = vi.hoisted(() => vi.fn(async (_req: { houseBols: string[]; masterBol: string }) => ({ shipments: [] as unknown[], masterJob: null as unknown })));
vi.mock("~encore/clients", () => ({ shipments: { _internalReadingMatches: readingMatches } }));

import { extractHblBatch, extractMbl, housesMasterBol, MAX_PAGES, ownsSession, prepare } from "../services/pipeline.service";
import { classifyPages, extractFromPages } from "../services/extraction.service";
import { APIError } from "../../../lib/tests/encoreApi.stub";
import { splitPdfToPages } from "../lib/pdf";
import { PAGES_PER_HOUR } from "../lib/readingBudget";

const alice = { companyId: "c1", userId: "u1" };

describe("pipeline sessions", () => {
  it("belong to the user and company that started them", () => {
    expect(ownsSession({ owner: alice }, alice)).toBe(true);
    expect(ownsSession({ owner: alice }, { companyId: "c1", userId: "u2" })).toBe(false);
    expect(ownsSession({ owner: alice }, { companyId: "c2", userId: "u1" })).toBe(false);
  });

  it("report an unknown session as not found", async () => {
    await expect(extractMbl("pipe-missing", alice)).rejects.toThrow("This reading has expired");
  });
});

describe("what one pre-alert may cost", () => {
  const pdf = (pages: number) => ({ fileBase64: String(pages), fileName: `${pages}.pdf` });

  it("refuses a pre-alert of more pages than MAX_PAGES, before any page is read", async () => {
    await expect(prepare([pdf(MAX_PAGES), pdf(1)], { companyId: "c1", userId: "big-reader" })).rejects.toThrow(`at most ${MAX_PAGES} pages`);
  });

  it("counts a PDF's pages before splitting it: only the pages left of the limit may be split", async () => {
    vi.mocked(splitPdfToPages).mockClear();
    await expect(prepare([pdf(150), pdf(40_000)], { companyId: "c1", userId: "blank-pages" })).rejects.toThrow(`at most ${MAX_PAGES} pages`);
    expect(vi.mocked(splitPdfToPages).mock.calls.map((c) => c[1])).toEqual([MAX_PAGES, MAX_PAGES - 150]);
  });

  it("reads each part of a pre-alert once: asked again, it answers what it read without another paid call", async () => {
    const carol = { companyId: "c1", userId: "carol" };
    vi.mocked(classifyPages).mockResolvedValueOnce([{ page: 1, type: "MBL", ref: "" }, { page: 2, type: "HBL", ref: "H1" }]);
    const { sessionId } = await prepare([pdf(2)], carol);
    vi.mocked(extractFromPages).mockClear();
    // One record per part (extractFromPages reads one object), no longer a list of them.
    vi.mocked(extractFromPages).mockResolvedValueOnce({ "MBL Number": "MSCU1" }).mockResolvedValueOnce({ Shipper: "ACME", "Personal Reference": "H1" });
    const mbl = await extractMbl(sessionId, carol);
    expect(await extractMbl(sessionId, carol)).toEqual(mbl);
    const first = await extractHblBatch(sessionId, 0, carol);
    const again = await extractHblBatch(sessionId, 0, carol);
    expect(again.shipments).toEqual(first.shipments);
    // One call for the MBL, one for the House B/L; the session holds the shipment once.
    expect(extractFromPages).toHaveBeenCalledTimes(2);
    expect(again.totalExtracted).toBe(1);
  });

  it("keeps at most 3 sessions per user: a new one drops the user's oldest", async () => {
    const bob = { companyId: "c1", userId: "bob" };
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) ids.push((await prepare([pdf(1)], bob)).sessionId);
    await expect(extractMbl(ids[0]!, bob)).rejects.toThrow("This reading has expired");
    await expect(extractMbl(ids[1]!, bob)).resolves.toBeDefined();
  });
});

describe("reading a pre-alert's parts", () => {
  const pdf = (pages: number) => ({ fileBase64: String(pages), fileName: `${pages}.pdf` });

  it("files each page under the class given for its number: a page the classifier left out shifts no other", async () => {
    // Out of order, page 2 missing: page 3 is still the Master B/L, page 2 a House B/L by default.
    vi.mocked(classifyPages).mockResolvedValueOnce([{ page: 3, type: "MBL", ref: "" }, { page: 1, type: "HBL", ref: "H1" }]);
    const prep = await prepare([pdf(3)], { companyId: "c1", userId: "dora" });
    expect(prep.pages.map((p) => p.type)).toEqual(["HBL", "HBL", "MBL"]);
    expect(prep.classification).toMatchObject({ HBL: 2, MBL: 1 });
    // Page 2 has no number of its own: it continues House B/L H1 on the page before it.
    expect(prep.hblCount).toBe(1);
  });

  it("ends the reading as unavailable when the AI does not answer a chunk, without asking for the rest", async () => {
    vi.mocked(classifyPages).mockClear();
    vi.mocked(classifyPages).mockRejectedValueOnce(APIError.unavailable("The AI could not read the document just now."));
    // 20 pages are three chunks of at most 8.
    await expect(prepare([pdf(20)], { companyId: "c1", userId: "erik" })).rejects.toMatchObject({ code: "unavailable" });
    expect(classifyPages).toHaveBeenCalledTimes(1);
  });

  it("makes no shipment of a House B/L nothing was read from, and shares nothing of a Master B/L nothing was read from", async () => {
    const fay = { companyId: "c1", userId: "fay" };
    vi.mocked(classifyPages).mockResolvedValueOnce([
      { page: 1, type: "MBL", ref: "" },
      { page: 2, type: "HBL", ref: "H1" },
      { page: 3, type: "HBL", ref: "H2" },
    ]);
    const { sessionId } = await prepare([pdf(3)], fay);
    vi.mocked(extractFromPages).mockReset();
    vi.mocked(extractFromPages).mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce({ Shipper: "ACME", "Personal Reference": "H2" });
    expect(await extractMbl(sessionId, fay)).toEqual({ mblInfo: null, existingMasterJob: null });
    const batch = await extractHblBatch(sessionId, 0, fay);
    expect(batch.shipments).toEqual([{ Shipper: "ACME", "Personal Reference": "H2" }]);
    expect(batch.documents).toHaveLength(1);
    expect(batch.totalExtracted).toBe(1);
  });
});

// X6: read again, a pre-alert offered every House B/L as new and made them twice. Each answer says
// which houses and which master job the company has already, asked of Shipments as the reader.
describe("what a pre-alert made already", () => {
  const pdf = (pages: number) => ({ fileBase64: String(pages), fileName: `${pages}.pdf` });
  const gus = { companyId: "c1", userId: "gus" };
  const made = new Map<string, { shipmentId: string; jobNumber: string }>([["HBLTESTA1", { shipmentId: "s1", jobNumber: "CZLCL00000134" }]]);

  async function read() {
    vi.mocked(classifyPages).mockResolvedValueOnce([
      { page: 1, type: "MBL", ref: "" },
      { page: 2, type: "HBL", ref: "HBLTEST-A1" },
      { page: 3, type: "HBL", ref: "HBLTEST-A2" },
    ]);
    const { sessionId } = await prepare([pdf(3)], gus);
    vi.mocked(extractFromPages).mockReset();
    vi.mocked(extractFromPages)
      .mockResolvedValueOnce({ "Master BoL Number": "HLCUX6TEST001" })
      .mockResolvedValueOnce({ "House BoL Number": "HBLTEST-A1" })
      .mockResolvedValueOnce({ "House BoL Number": "hbltest a2" });
    return sessionId;
  }

  it("names the live master job of the Master B/L and the live shipment of each House B/L, asked again on every answer", async () => {
    readingMatches.mockImplementation(async ({ houseBols, masterBol }) => ({
      shipments: houseBols.flatMap((h) => {
        const m = made.get(h.toUpperCase().replace(/[^A-Z0-9]/g, ""));
        return m ? [{ houseBol: h, ...m }] : [];
      }),
      masterJob: masterBol === "HLCUX6TEST001" ? { id: "mj8", mczNumber: "MCZCONSOL99990008" } : null,
    }));
    const sessionId = await read();
    expect((await extractMbl(sessionId, gus)).existingMasterJob).toEqual({ id: "mj8", number: "MCZCONSOL99990008" });
    const batch = await extractHblBatch(sessionId, 0, gus);
    expect(batch.existing).toEqual([{ id: "s1", number: "CZLCL00000134" }, null]);
    expect(readingMatches).toHaveBeenLastCalledWith({ houseBols: ["HBLTEST-A1", "hbltest a2"], masterBol: "" });

    // The second house is created meanwhile: the batch asked again shows it, without another paid read.
    made.set("HBLTESTA2", { shipmentId: "s2", jobNumber: "CZLCL00000135" });
    expect((await extractHblBatch(sessionId, 0, gus)).existing).toEqual([{ id: "s1", number: "CZLCL00000134" }, { id: "s2", number: "CZLCL00000135" }]);
    expect((await extractMbl(sessionId, gus)).existingMasterJob).toEqual({ id: "mj8", number: "MCZCONSOL99990008" });
    expect(extractFromPages).toHaveBeenCalledTimes(3);
  });

  it("goes on without it when Shipments can't be asked: every house shows as new (Shipments still refuses a second one)", async () => {
    readingMatches.mockRejectedValue(new Error("shipments is unreachable"));
    const sessionId = await read();
    expect((await extractMbl(sessionId, gus)).existingMasterJob).toBeNull();
    expect((await extractHblBatch(sessionId, 0, gus)).existing).toEqual([null, null]);
    readingMatches.mockReset();
  });
});

// Mock test run F3: a manifest and House B/Ls with no Master B/L page made a master job without its
// B/L, and a second read found none. With no Master B/L number read, the houses' common one is asked.
describe("the master job of a pre-alert with no Master B/L page", () => {
  const pdf = (pages: number) => ({ fileBase64: String(pages), fileName: `${pages}.pdf` });
  const hal = { companyId: "c1", userId: "hal" };

  it("takes the Master B/L the houses agree on, none when they name none or differ", () => {
    expect(housesMasterBol([{ "Master BoL Number": " MEDU123 " }, { "Master BoL Number": "medu-123" }])).toBe("MEDU123");
    expect(housesMasterBol([{ "Master BoL Number": "MEDU123" }, { "Master BoL Number": "MEDU999" }])).toBe("");
    expect(housesMasterBol([{ "Master BoL Number": " " }, {}])).toBe("");
    expect(housesMasterBol([])).toBe("");
  });

  // Review of system-22: one house's B/L (a misread one, say) filed every house under another consolidation.
  it("takes none while a house read names none", () => {
    expect(housesMasterBol([{ "Master BoL Number": "X" }, {}])).toBe("");
    expect(housesMasterBol([{ "Master BoL Number": "MEDU123" }, { "Master BoL Number": " " }, { "Master BoL Number": "MEDU123" }])).toBe("");
  });

  it("names the live master job of the houses' common Master B/L on the batch's answer, asked again on a repeat", async () => {
    readingMatches.mockImplementation(async ({ masterBol }) => ({
      shipments: [],
      masterJob: masterBol === "MEDU123" ? { id: "mj9", mczNumber: "MCZCONSOL99990009" } : null,
    }));
    vi.mocked(classifyPages).mockResolvedValueOnce([
      { page: 1, type: "MANIFEST", ref: "" },
      { page: 2, type: "HBL", ref: "H1" },
      { page: 3, type: "HBL", ref: "H2" },
    ]);
    const { sessionId } = await prepare([pdf(3)], hal);
    vi.mocked(extractFromPages).mockReset();
    vi.mocked(extractFromPages)
      .mockResolvedValueOnce({ "House BoL Number": "H1", "Master BoL Number": "MEDU123" })
      .mockResolvedValueOnce({ "House BoL Number": "H2", "Master BoL Number": "MEDU123" });
    expect(await extractMbl(sessionId, hal)).toEqual({ mblInfo: null, message: "No MBL pages found" });
    expect((await extractHblBatch(sessionId, 0, hal)).existingMasterJob).toEqual({ id: "mj9", number: "MCZCONSOL99990009" });
    expect(readingMatches).toHaveBeenLastCalledWith({ houseBols: [], masterBol: "MEDU123" });
    expect((await extractHblBatch(sessionId, 0, hal)).existingMasterJob).toEqual({ id: "mj9", number: "MCZCONSOL99990009" });
    expect(extractFromPages).toHaveBeenCalledTimes(2);
    readingMatches.mockReset();
  });

  // Review of system-22: the web holds the houses of batch 0 when it takes the master job, so batch 0 is
  // answered from its own houses - also when asked again once a later batch naming another B/L was read.
  it("answers each batch from its own houses, batch 0 asked again after a later batch naming another B/L", async () => {
    readingMatches.mockImplementation(async ({ masterBol }) => ({
      shipments: [],
      masterJob: masterBol === "MEDU123" ? { id: "mj9", mczNumber: "MCZCONSOL99990009" } : masterBol === "MEDU999" ? { id: "mj8", mczNumber: "MCZCONSOL99990008" } : null,
    }));
    vi.mocked(classifyPages).mockResolvedValueOnce([
      { page: 1, type: "HBL", ref: "H1" },
      { page: 2, type: "HBL", ref: "H2" },
      { page: 3, type: "HBL", ref: "H3" },
      { page: 4, type: "HBL", ref: "H4" },
    ]);
    const { sessionId } = await prepare([pdf(4)], hal);
    vi.mocked(extractFromPages).mockReset();
    vi.mocked(extractFromPages)
      .mockResolvedValueOnce({ "House BoL Number": "H1", "Master BoL Number": "MEDU123" })
      .mockResolvedValueOnce({ "House BoL Number": "H2", "Master BoL Number": "MEDU123" })
      .mockResolvedValueOnce({ "House BoL Number": "H3", "Master BoL Number": "MEDU123" })
      .mockResolvedValueOnce({ "House BoL Number": "H4", "Master BoL Number": "MEDU999" });
    await extractMbl(sessionId, hal);
    expect((await extractHblBatch(sessionId, 0, hal)).existingMasterJob).toEqual({ id: "mj9", number: "MCZCONSOL99990009" });
    expect((await extractHblBatch(sessionId, 1, hal)).existingMasterJob).toEqual({ id: "mj8", number: "MCZCONSOL99990008" });
    // The reading started again in the same session: batch 0 still names its houses' master job.
    expect((await extractHblBatch(sessionId, 0, hal)).existingMasterJob).toEqual({ id: "mj9", number: "MCZCONSOL99990009" });
    expect(extractFromPages).toHaveBeenCalledTimes(4);
    readingMatches.mockReset();
  });

  it("leaves it to the Master B/L when one was read", async () => {
    readingMatches.mockImplementation(async () => ({ shipments: [], masterJob: { id: "mj9", mczNumber: "MCZCONSOL99990009" } }));
    vi.mocked(classifyPages).mockResolvedValueOnce([
      { page: 1, type: "MBL", ref: "" },
      { page: 2, type: "HBL", ref: "H1" },
    ]);
    const { sessionId } = await prepare([pdf(2)], hal);
    vi.mocked(extractFromPages).mockReset();
    vi.mocked(extractFromPages)
      .mockResolvedValueOnce({ "Master BoL Number": "MEDU777" })
      .mockResolvedValueOnce({ "House BoL Number": "H1", "Master BoL Number": "MEDU123" });
    await extractMbl(sessionId, hal);
    expect((await extractHblBatch(sessionId, 0, hal)).existingMasterJob).toBeNull();
    readingMatches.mockReset();
  });
});

describe("a pre-alert with something that can't be read (DR30)", () => {
  const pdf = (pages: number) => ({ fileBase64: String(pages), fileName: `${pages}.pdf` });
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64");
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");
  const who = (userId: string) => ({ companyId: "c1", userId });

  it("leaves out a damaged file, a photo named .pdf and another kind of file, names them, and reads the others (fault 23)", async () => {
    const prep = await prepare(
      [
        { fileBase64: JPEG, fileName: "photo.pdf" },
        pdf(2),
        { fileBase64: "bm90IGEgcGRm", fileName: "broken.pdf" },
        { fileBase64: "bm90IGEgcG5n", fileName: "broken.png" },
        { fileBase64: "AAAA", fileName: "list.docx" },
        { fileBase64: "protected", fileName: "locked.pdf" },
        { fileBase64: PNG, fileName: "scan.png" },
      ],
      who("ivy"),
    );
    expect(prep.files).toEqual([{ fileName: "2.pdf", pageCount: 2 }, { fileName: "scan.png", pageCount: 1 }]);
    expect(prep.skippedFiles?.map((f) => f.fileName)).toEqual(["photo.pdf", "broken.pdf", "broken.png", "list.docx", "locked.pdf"]);
    expect(prep.skippedFiles![0]!.reason).toMatch(/picture, not a PDF/);
    expect(prep.skippedFiles![4]!.reason).toMatch(/protected/);
  });

  it("is refused by name when no file can be read, before the AI is asked", async () => {
    vi.mocked(classifyPages).mockClear();
    await expect(prepare([{ fileBase64: JPEG, fileName: "photo.pdf" }], who("ivy"))).rejects.toThrow(/None of the files could be read: photo\.pdf/);
    expect(classifyPages).not.toHaveBeenCalled();
  });

  it("reads again only the House B/L the AI failed on, and charges that one again (fault 3)", async () => {
    const jan = who("jan");
    vi.mocked(classifyPages).mockResolvedValueOnce([{ page: 1, type: "HBL", ref: "H1" }, { page: 2, type: "HBL", ref: "H2" }, { page: 3, type: "HBL", ref: "H2" }]);
    const { sessionId } = await prepare([pdf(3)], jan);
    vi.mocked(extractFromPages).mockReset();
    vi.mocked(extractFromPages).mockResolvedValueOnce({ Shipper: "ONE" }).mockRejectedValueOnce(APIError.unavailable("no answer"));
    await expect(extractHblBatch(sessionId, 0, jan)).rejects.toMatchObject({ code: "unavailable" });
    vi.mocked(extractFromPages).mockResolvedValueOnce({ Shipper: "TWO" });
    // Asked twice at once: one reading.
    const [again, twin] = await Promise.all([extractHblBatch(sessionId, 0, jan), extractHblBatch(sessionId, 0, jan)]);
    expect(again.shipments.map((s) => s.Shipper)).toEqual(["ONE", "TWO"]);
    expect(twin.shipments).toEqual(again.shipments);
    expect(again.totalExtracted).toBe(2);
    expect(extractFromPages).toHaveBeenCalledTimes(3);
    // 3 pages prepared and the 2 of H2 again: 5 of the hour's pages are used.
    await expect(prepare([pdf(200)], jan)).resolves.toBeDefined();
    await expect(prepare([pdf(PAGES_PER_HOUR - 200 - 4)], jan)).rejects.toMatchObject({ code: "resource_exhausted" });
    await expect(prepare([pdf(PAGES_PER_HOUR - 200 - 5)], jan)).resolves.toBeDefined();
  });

  it("stops a page that asks for a failing part without end at the hourly limit", async () => {
    const kim = who("kim");
    vi.mocked(classifyPages).mockImplementation(async (pages) => pages.map((p) => ({ page: p.pageNum, type: "MBL", ref: "" })));
    const { sessionId } = await prepare([pdf(200)], kim);
    vi.mocked(extractFromPages).mockReset();
    vi.mocked(extractFromPages).mockRejectedValue(APIError.unavailable("no answer"));
    const codes: string[] = [];
    for (let i = 0; i < 13; i++) await extractMbl(sessionId, kim).catch((err: { code: string }) => codes.push(err.code));
    // The first reading and ten more of 20 pages; the rest are refused without asking the AI.
    expect(extractFromPages).toHaveBeenCalledTimes(11);
    expect(codes.slice(-2)).toEqual(["resource_exhausted", "resource_exhausted"]);
    vi.mocked(extractFromPages).mockReset();
  });

  it("reads a Master B/L past its page 4 and says how many pages it did not read (fault 20)", async () => {
    const lea = who("lea");
    vi.mocked(classifyPages).mockImplementation(async (pages) => pages.map((p) => ({ page: p.pageNum, type: "MBL", ref: "" })));
    vi.mocked(extractFromPages).mockReset();
    vi.mocked(extractFromPages).mockImplementation(async () => ({ "Master BoL Number": "M1", "Estimated Arrival": "05/04/2027" }));
    const seven = await extractMbl((await prepare([pdf(7)], lea)).sessionId, lea);
    expect(vi.mocked(extractFromPages).mock.calls[0]![0]).toHaveLength(7);
    expect(seven.unreadPages).toBeUndefined();
    expect(seven.ambiguousDates).toEqual(["Estimated Arrival"]);
    expect((await extractMbl((await prepare([pdf(25)], lea)).sessionId, lea)).unreadPages).toBe(5);
  });

  it("names the House B/Ls nothing was read from and those only a manifest has (fault 25)", async () => {
    const max = who("max");
    vi.mocked(classifyPages).mockReset();
    vi.mocked(classifyPages).mockResolvedValueOnce([
      { page: 1, type: "MANIFEST", ref: "", houseBols: ["H-1", "H2", "H3", "H4"] },
      { page: 2, type: "HBL", ref: "H1" },
      { page: 3, type: "SKIP", ref: "" },
      { page: 4, type: "HBL", ref: "" },
      { page: 5, type: "HBL", ref: "H2" },
    ]);
    const prep = await prepare([pdf(5)], max);
    expect(prep.missingHouseBols).toEqual(["H3", "H4"]);
    vi.mocked(extractFromPages).mockReset();
    vi.mocked(extractFromPages).mockResolvedValueOnce({ "House BoL Number": "H1" }).mockResolvedValueOnce({ "House BoL Number": "H3" }).mockResolvedValueOnce(null);
    const batch = await extractHblBatch(prep.sessionId, 0, max);
    expect(batch.unreadHouseBols).toEqual(["H2"]);
    // The page without a number turned out to be H3.
    expect(batch.missingHouseBols).toEqual(["H4"]);
    expect(batch.notes).toBeUndefined();
  });
});
