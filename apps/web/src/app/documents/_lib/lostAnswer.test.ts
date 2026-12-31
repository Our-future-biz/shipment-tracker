import { beforeEach, describe, expect, it, vi } from "vitest";

const files = vi.hoisted(() => new Map<string, string>());
vi.mock("@/hooks/useFilePreview", () => ({
  loadPreviewSource: async ({ contentUrl }: { contentUrl: string }) => {
    if (!files.has(contentUrl)) throw new Error("gone");
    return files.get(contentUrl);
  },
}));
vi.mock("@/lib/files", async (original) => ({ ...(await original<object>()), fileToBase64: async (content: string) => content }));

import { APIError, ErrCode } from "@/lib/api";
import { fileOrFind } from "@/lib/fileOnce";
import { answerLost } from "@/lib/masterJobLink";
import { createOrSay, fileOnce, showsWrite, WriteUnclearError, writeOrReadAgain } from "./lostAnswer";

const lost = new TypeError("Failed to fetch");
const refused = new APIError(400, { code: ErrCode.InvalidArgument, message: "ETA is not a date" });
const what = { what: "the fields", on: "CZ1" };

it("tells a refusal from an answer that never came", () => {
  expect(answerLost(lost)).toBe(true);
  expect(answerLost(new APIError(502, { code: ErrCode.Unknown, message: "request failed" }))).toBe(true);
  expect(answerLost(refused)).toBe(false);
});

// CU30 screen test 16: the fields were written, the answer lost, and the page said "Nothing was written".
describe("writeOrReadAgain", () => {
  const steps = (err: unknown, read: () => Promise<string>) => ({ write: () => Promise.reject(err), read, landed: (now: string) => now === "written" });

  it("goes on with the record read again when it holds the write", async () => {
    await expect(writeOrReadAgain(what, steps(lost, async () => "written"))).resolves.toBe("written");
  });

  it("says what is there when it does not, and that nobody knows when it can't be read", async () => {
    await expect(writeOrReadAgain(what, steps(lost, async () => "old"))).rejects.toThrow("CZ1 was read again and does not show the fields");
    await expect(writeOrReadAgain(what, steps(lost, () => Promise.reject(lost)))).rejects.toThrow("It is not known whether the fields were written to CZ1");
  });

  it("gives a refusal as it is, without reading again", async () => {
    const read = vi.fn();
    await expect(writeOrReadAgain(what, steps(refused, read))).rejects.toBe(refused);
    expect(read).not.toHaveBeenCalled();
  });
});

it("never says a record was not created when nobody knows", async () => {
  await expect(createOrSay(() => Promise.reject(lost), "the shipment", "Look first.")).rejects.toThrow(WriteUnclearError);
  await expect(createOrSay(() => Promise.reject(refused), "the shipment", "Look first.")).rejects.toBe(refused);
});

describe("showsWrite", () => {
  const from = (record: Record<string, string>) => (label: string) => record[label] ?? "";
  const values = { "MRN Number": "26CZ51000087654321", "Total Weight In Tons": "12.5" };

  it("finds a value that was not there before, or all of them", () => {
    expect(showsWrite(values, from({}), from({ "MRN Number": "26CZ51000087654321", "Total Weight In Tons": "24" }))).toBe(true);
    expect(showsWrite(values, from(values), from(values))).toBe(true);
  });

  it("does not take a value that was there before for the write", () => {
    const before = { "MRN Number": "26CZ51000087654321" };
    expect(showsWrite(values, from(before), from(before))).toBe(false);
    expect(showsWrite(values, from({}), from({}))).toBe(false);
  });
});

// CU30 screen test 16: the same document read twice was filed twice.
describe("fileOnce", () => {
  const doc = { name: "26CZ1.png", size: 3, documentType: "Customs declaration", base64: "QUJD" };
  const filed = { id: "a1", fileName: doc.name, fileSize: 3, documentType: doc.documentType, contentUrl: "/a1", customsStatus: "" };
  const made = { ...filed, id: "a2", contentUrl: "/a2" };
  const create = vi.fn(async () => made);

  beforeEach(() => {
    create.mockClear();
    files.clear();
    files.set("/a1", "QUJD");
  });

  it("does not file the very same file again", async () => {
    await expect(fileOnce(doc, { list: async () => [filed], create })).resolves.toEqual({ document: filed, already: true });
    expect(create).not.toHaveBeenCalled();
  });

  it("files any other: another type or content, one customs declined, and one that can't be compared", async () => {
    const lists = [async () => [{ ...filed, documentType: "Invoice" }], async () => [{ ...filed, customsStatus: "declined" }], async () => [{ ...filed, contentUrl: "/gone" }], () => Promise.reject(lost)];
    for (const list of lists) expect((await fileOnce(doc, { list, create })).document).toBe(made);
    files.set("/a1", "QUJE");
    expect((await fileOnce(doc, { list: async () => [filed], create })).document).toBe(made);
    expect(create).toHaveBeenCalledTimes(5);
  });

  it("finds the one saved when the answer was lost", async () => {
    const lists = [[], [filed]];
    await expect(fileOnce(doc, { list: async () => lists.shift()!, create: () => Promise.reject(lost) })).resolves.toEqual({ document: filed, already: false });
    await expect(fileOnce(doc, { list: async () => [], create: () => Promise.reject(lost) })).rejects.toThrow("it may still arrive");
    await expect(fileOnce(doc, { list: () => Promise.reject(lost), create: () => Promise.reject(lost) })).rejects.toThrow("it is not known whether it was saved");
  });

  // MJ31-2735: a file added to a master job by hand, its answer lost.
  it("by hand is added without looking first, so the same file can be added twice, and is found only when the answer was lost", async () => {
    const list = vi.fn(async () => [filed]);
    await expect(fileOrFind(doc, { list, create })).resolves.toBe(made);
    expect(list).not.toHaveBeenCalled();
    await expect(fileOrFind(doc, { list, create: () => Promise.reject(lost) })).resolves.toBe(filed);
    await expect(fileOrFind(doc, { list, create: () => Promise.reject(refused) })).rejects.toBe(refused);
    await expect(fileOrFind(doc, { list: async () => [], create: () => Promise.reject(lost) })).rejects.toThrow(WriteUnclearError);
  });
});
