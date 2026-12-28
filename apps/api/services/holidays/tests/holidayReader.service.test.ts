import { beforeEach, describe, expect, it, vi } from "vitest";

// The SDK is replaced by a client that records what it was asked and answers with no holidays.
const stream = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { stream };
  },
}));
vi.mock("encore.dev/config", () => ({ secret: () => () => "test-key" }));
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { MAX_AI_PICTURE_BYTES } from "../../../lib/aiPicture";
import { readHolidayFile } from "../services/holidayReader.service";

const file = (bytes: number) => Buffer.alloc(bytes).toString("base64");

beforeEach(() => {
  stream.mockReset();
  stream.mockReturnValue({ finalMessage: async () => ({ content: [{ type: "text", text: "[]" }], stop_reason: "end_turn" }) });
});

describe("a picture of a holiday list", () => {
  it("is sent to the AI up to the most it takes, and refused a byte past it without asking", async () => {
    await expect(readHolidayFile(file(MAX_AI_PICTURE_BYTES), "holidays.png")).resolves.toMatchObject({ method: "ai" });
    expect(stream).toHaveBeenCalledTimes(1);
    expect(stream.mock.calls[0]![0].messages[0].content[0]).toMatchObject({ type: "image", source: { media_type: "image/png" } });

    stream.mockClear();
    await expect(readHolidayFile(file(MAX_AI_PICTURE_BYTES + 1), "holidays.png")).rejects.toMatchObject({
      code: "invalid_argument",
      message: "The picture is larger than 7 MB, the most the AI takes - save it smaller (a lower resolution or a JPG), or as a PDF",
    });
    expect(stream).not.toHaveBeenCalled();
  });

  it("is the only file held to it: a larger PDF is still read, up to 20 MB", async () => {
    await expect(readHolidayFile(file(15 * 1024 * 1024), "holidays.pdf")).resolves.toMatchObject({ method: "ai" });
    expect(stream.mock.calls[0]![0].messages[0].content[0]).toMatchObject({ type: "document" });
    await expect(readHolidayFile(file(20 * 1024 * 1024 + 1), "holidays.pdf")).rejects.toThrow("The file is larger than 20 MB.");
  });
});
