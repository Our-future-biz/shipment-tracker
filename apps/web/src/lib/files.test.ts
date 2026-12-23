import { afterEach, describe, expect, it, vi } from "vitest";
import { base64ToBlob, dataUrlToBlob, downloadDataUrl, fileToBase64, FileUnreadableError, saveBlob, withoutEmptyFiles } from "./files";

describe("a base64 data URL as a Blob", () => {
  it("has the file's bytes and the type asked for, whatever the URL claims", async () => {
    const blob = dataUrlToBlob("data:text/html;base64,JVBERi0=", "application/pdf");
    expect(blob.type).toBe("application/pdf");
    expect(new TextDecoder().decode(await blob.arrayBuffer())).toBe("%PDF-");
  });

  it("decodes plain base64 the same way, bytes above 127 included", async () => {
    const blob = base64ToBlob(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0x80]).toString("base64"), "application/zip");
    expect(blob.type).toBe("application/zip");
    expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([0x50, 0x4b, 0x03, 0x04, 0xff, 0x80]);
  });

  it("refuses anything else", () => {
    expect(() => dataUrlToBlob("https://example.com/a.pdf", "application/pdf")).toThrow();
    expect(() => dataUrlToBlob("data:text/plain,hello", "application/pdf")).toThrow();
  });
});

describe("reading a chosen file", () => {
  afterEach(() => vi.unstubAllGlobals());

  // The browser's reader, ending as told: with a result, or with an error of its own.
  const readerGives = (result: string | null) =>
    vi.stubGlobal("FileReader", class {
      result = result;
      onload = () => {};
      onerror = () => {};
      readAsDataURL() {
        if (result === null) this.onerror();
        else this.onload();
      }
    });

  it("gives its bytes as base64", async () => {
    readerGives("data:text/plain;base64,QUJD");
    await expect(fileToBase64(new Blob(["ABC"]))).resolves.toBe("QUJD");
  });

  it("says so when the file was deleted or changed since, whether the browser gives an error or no bytes", async () => {
    for (const result of [null, "data:"]) {
      readerGives(result);
      await expect(fileToBase64(new Blob(["ABC"]))).rejects.toThrow(FileUnreadableError);
    }
  });
});

describe("saving a data URL", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const handedOver = (save: () => void) => {
    const link = { href: "", download: "", click: vi.fn(), remove: vi.fn() };
    vi.stubGlobal("document", { createElement: () => link, body: { appendChild: vi.fn() } });
    vi.stubGlobal("window", { setTimeout: vi.fn() });
    const make = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    save();
    expect(link).toMatchObject({ href: "blob:x" });
    expect(link.click).toHaveBeenCalledTimes(1);
    return { blob: make.mock.calls[0]![0] as Blob, name: link.download };
  };
  const saved = (dataUrl: string) => {
    const { blob, name } = handedOver(() => downloadDataUrl(dataUrl, "report.xlsx"));
    expect(name).toBe("report.xlsx");
    return blob;
  };

  it("gives a file of no known type one, so the browser adds no .txt to its name (CD30-2837)", async () => {
    const { blob, name } = handedOver(() => saveBlob(new Blob(["abc"]), "TESTBEZPRIPONY"));
    expect(name).toBe("TESTBEZPRIPONY");
    expect(blob.type).toBe("application/octet-stream");
    expect(await blob.text()).toBe("abc");
  });

  it("hands the browser the file's bytes, not a link to a data: address", async () => {
    const xlsx = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const blob = saved(`data:${xlsx};base64,UEsDBA==`);
    expect(blob.type).toBe(xlsx);
    expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([0x50, 0x4b, 0x03, 0x04]);
  });

  it("gives nothing a browser could run its own type", () => {
    for (const type of ["text/html", "image/svg+xml", "application/xml", "application/xhtml+xml", "application/vnd.mozilla.xul+xml"]) expect(saved(`data:${type};base64,PGI+`).type).toBe("application/octet-stream");
  });

  it("refuses any other kind of address", () => {
    expect(() => downloadDataUrl("https://example.com/a.pdf", "a.pdf")).toThrow("Not a data URL");
  });
});

describe("files picked together", () => {
  it("keeps the rest when one of them is empty, and names the empty one (SA30-1040)", () => {
    const pdf = { name: "offer.pdf", size: 1200 };
    const blank = { name: "blank.txt", size: 0 };
    expect(withoutEmptyFiles([pdf, blank])).toEqual({ files: [pdf], empty: [blank] });
  });
});
