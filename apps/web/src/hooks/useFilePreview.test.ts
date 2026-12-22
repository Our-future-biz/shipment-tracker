import { afterEach, describe, expect, it, vi } from "vitest";
import { loadPreviewSource } from "./useFilePreview";

afterEach(() => vi.unstubAllGlobals());

describe("a stored file opened by its signed link", () => {
  // A quote's chat file: its link ends after 5 minutes, so one clicked later is answered 404.
  const answers = (url: string) => (url.includes("t=fresh") ? new Response("bytes") : new Response("Not found", { status: 404 }));

  it("is opened by a fresh link when the one on the page has ended", async () => {
    const fetched = vi.fn(async (url: string) => answers(url));
    vi.stubGlobal("fetch", fetched);
    const refreshUrl = vi.fn(async () => "/sales-quote-chat-files/f1/content?t=fresh");
    const blob = await loadPreviewSource({ fileName: "a.pdf", contentUrl: "/sales-quote-chat-files/f1/content?t=old", refreshUrl });
    expect(await blob.text()).toBe("bytes");
    expect(refreshUrl).toHaveBeenCalledTimes(1);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it("fails when the file is gone from the chat", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => answers(url)));
    await expect(loadPreviewSource({ fileName: "a.pdf", contentUrl: "/x?t=old", refreshUrl: async () => undefined })).rejects.toThrow();
  });
});
