import { beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.hoisted(() => vi.fn());
const pdfText = vi.hoisted(() => ({ value: "" }));
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("~encore/clients", () => ({ auth: { placeLookup: vi.fn() } }));
vi.mock("encore.dev/log", () => ({ default: { error: vi.fn() } }));
vi.mock("../lib/anthropic", () => ({
  MODEL: "test",
  replyText: (response: { content: { text: string }[] }) => response.content.map((block) => block.text).join(""),
  getClient: () => ({ messages: { create } }),
  // The readings ask through askAi (its timeout and error mapping are tested in anthropic.test).
  askAi: (params: unknown) => create(params),
}));
vi.mock("../lib/pdf", () => ({
  detectMediaType: (name: string) => (name.endsWith(".png") ? "image/png" : "application/pdf"),
  isImageType: (mediaType: string) => mediaType.startsWith("image/"),
  isPdfType: (mediaType: string) => mediaType === "application/pdf",
  extractTextFromPdf: async () => pdfText.value,
}));

import { extractCustomsFromFile, extractFromTextByDestination, extractInvoiceFromFile } from "../services/extraction.service";
import { INVOICE_HEADER_PROMPT } from "../lib/prompts";
import { MAX_DOCUMENT_TEXT } from "../services/extraction.service";

const reply = (text: string, stop_reason = "end_turn") => ({ content: [{ type: "text", text }], stop_reason });
const HEADER = { total_amount: "3650.41", currency: "USD", vendor: "GLOBELINK", invoice_number: "AS260707595" };
// A reply that ran out of room in the middle of its rows.
const CUT = reply(`{"total_amount": "3650.41", "currency": "USD", "lines": [{"bl": "GLSL26060771", "item": "POD COST", "amount": "399.6`, "max_tokens");
const TEXT = "DEBIT NOTE AS260707595 GLOBELINK total USD 3,650.41";

beforeEach(() => {
  create.mockReset();
  pdfText.value = "";
});

/** The first bytes of a PNG picture. */
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ";

describe("a long invoice", () => {
  it("is read again for its header when its rows run past the reply's room, and says so", async () => {
    create.mockResolvedValueOnce(CUT).mockResolvedValueOnce(reply(JSON.stringify(HEADER)));
    const result = await extractInvoiceFromFile(PNG, "debit.png");
    expect(result.extracted).toEqual(HEADER);
    expect(result.invoiceLines).toEqual([]);
    expect(result.invoiceLinesSkipped).toBe(true);
    // The second reading asks for no rows.
    const second = create.mock.calls[1]![0] as { system: string; max_tokens: number };
    expect(second.system.startsWith(INVOICE_HEADER_PROMPT)).toBe(true);
    expect(second.system).not.toContain('"lines"');
  });

  it("is read again when its reply holds no JSON object", async () => {
    create.mockResolvedValueOnce(reply("Sorry, I ran out of space")).mockResolvedValueOnce(reply(JSON.stringify(HEADER)));
    const result = await extractFromTextByDestination(TEXT, "invoicing");
    expect(result.extracted).toEqual(HEADER);
    expect(result.invoiceLinesSkipped).toBe(true);
  });

  it("is read once with its rows when they fit", async () => {
    create.mockResolvedValueOnce(reply(JSON.stringify({ ...HEADER, lines: [{ bl: "GLSL26060771", item: "POD COST", amount: "399.60" }] })));
    const result = await extractInvoiceFromFile(PNG, "debit.png");
    expect(create).toHaveBeenCalledTimes(1);
    expect(result.invoiceLines).toHaveLength(1);
    expect(result.invoiceLinesSkipped).toBeUndefined();
  });
});

describe("a customs document read as an image", () => {
  it("has the room of any other reading, not a few hundred tokens", async () => {
    create.mockResolvedValueOnce(reply(JSON.stringify({ "MRN Number": "25CZ590000E0123456" })));
    await extractCustomsFromFile(PNG, "scan.png");
    expect((create.mock.calls[0]![0] as { max_tokens: number }).max_tokens).toBeGreaterThanOrEqual(2048);
  });
});

describe("a long document (DR30, fault 26)", () => {
  it("is read past 15,000 characters, and says so when even the larger bound cuts it", async () => {
    create.mockResolvedValue(reply(JSON.stringify(HEADER)));
    pdfText.value = `${"x".repeat(40_000)} TOTAL 3650.41`;
    const whole = await extractInvoiceFromFile("aGVsbG8=", "long.pdf");
    expect((create.mock.calls[0]![0] as { messages: { content: string }[] }).messages[0]!.content).toContain("TOTAL 3650.41");
    expect(whole.textCut).toBeUndefined();

    pdfText.value = "x".repeat(MAX_DOCUMENT_TEXT + 1);
    expect((await extractInvoiceFromFile("aGVsbG8=", "longer.pdf")).textCut).toBe(true);
  });
});

describe("an invoice's net and VAT", () => {
  const read = async (answer: object) => {
    create.mockResolvedValueOnce(reply(JSON.stringify(answer)));
    return (await extractFromTextByDestination(TEXT, "invoicing")).extracted;
  };

  it("come back beside the total, for a file and for a pasted text", async () => {
    expect(await read({ total_amount: "1210.00", total_net: "1000.00", vat_amount: "210.00" })).toEqual({ total_amount: "1210.00", total_net: "1000.00", vat_amount: "210.00" });
  });

  it("the total is the net when the document says there is no VAT; neither is made up when it says nothing", async () => {
    expect(await read({ total_amount: "1210.00", vat_amount: "0" })).toEqual({ total_amount: "1210.00", total_net: "1210.00", vat_amount: "0" });
    expect(await read({ total_amount: "1210.00" })).toEqual({ total_amount: "1210.00" });
  });

  it("are left out when they do not make the total", async () => {
    expect(await read({ total_amount: "1210.00", total_net: "100.00", vat_amount: "210.00" })).toEqual({ total_amount: "1210.00" });
    // Rounded to the whole crown.
    expect(await read({ total_amount: "1211.00", total_net: "1000.41", vat_amount: "210.09" })).toHaveProperty("total_net", "1000.41");
  });

  it("dates come back as YYYY-MM-DD, an ambiguous one as printed and named", async () => {
    create.mockResolvedValueOnce(reply(JSON.stringify({ total_amount: "1", invoice_date: "17/11/2026", due_date: "05/04/2027" })));
    const result = await extractFromTextByDestination(TEXT, "invoicing");
    expect(result.extracted).toMatchObject({ invoice_date: "2026-11-17", due_date: "05/04/2027" });
    expect(result.ambiguousDates).toEqual(["due_date"]);
  });
});

describe("a file that is not what its name says", () => {
  it("is named with the reason, and the AI is not asked", async () => {
    await expect(extractInvoiceFromFile(PNG, "photo.pdf")).rejects.toThrow("It is a picture, not a PDF - rename it to .jpg or .png");
    await expect(extractInvoiceFromFile("aGVsbG8=", "scan.png")).rejects.toThrow("The file is damaged and can't be opened");
  });
});
