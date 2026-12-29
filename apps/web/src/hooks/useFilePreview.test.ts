import { afterEach, describe, expect, it, vi } from "vitest";
import { failureMessage, loadPreviewSource } from "./useFilePreview";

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

  it("says it may have been deleted when it is gone from the list read again, not to open it from there", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => answers(url)));
    for (const gone of [undefined, null]) {
      const err = await loadPreviewSource({ fileName: "a.pdf", contentUrl: "/x?t=old", refreshUrl: async () => gone }).catch((e: unknown) => e);
      expect(failureMessage(err)).toBe("The file could not be found. It may have been deleted.");
    }
  });

  it("says it may have been deleted when a fresh link does not find it either (SH31-3743)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Not found", { status: 404 })));
    const err = await loadPreviewSource({ fileName: "a.pdf", contentUrl: "/x?t=old", refreshUrl: async () => "/x?t=fresh" }).catch((e: unknown) => e);
    expect(failureMessage(err)).toBe("The file could not be found. It may have been deleted.");
  });

  it("says the link may have expired when no fresh one can be had", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => answers(url)));
    const err = await loadPreviewSource({ fileName: "a.pdf", contentUrl: "/x?t=old" }).catch((e: unknown) => e);
    expect(failureMessage(err)).toContain("Its link may have expired");
  });
});
