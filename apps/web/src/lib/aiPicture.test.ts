import { describe, expect, it } from "vitest";
import { AI_PICTURE_TOO_LARGE, MAX_AI_PICTURE_BYTES, tooLargeForAi } from "./aiPicture";

describe("a picture larger than the AI reads", () => {
  it("is one past 7 MB, by the name's ending; a PDF is no picture", () => {
    expect(tooLargeForAi({ name: "scan.png", size: MAX_AI_PICTURE_BYTES })).toBe(false);
    expect(tooLargeForAi({ name: "scan.png", size: MAX_AI_PICTURE_BYTES + 1 })).toBe(true);
    expect(tooLargeForAi({ name: "PHOTO.JPEG", size: 8 * 1024 * 1024 })).toBe(true);
    expect(tooLargeForAi({ name: "notice.webp", size: 8 * 1024 * 1024 })).toBe(true);
    expect(tooLargeForAi({ name: "scan.pdf", size: 15 * 1024 * 1024 })).toBe(false);
  });

  it("is said in the server's words", () => {
    expect(AI_PICTURE_TOO_LARGE).toBe("The picture is larger than 7 MB, the most the AI takes - save it smaller (a lower resolution or a JPG), or as a PDF");
  });
});
