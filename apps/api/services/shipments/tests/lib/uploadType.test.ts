import { expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));

import { uploadType } from "../../lib/uploadType";

it("is what the browser named, plain bytes for none, and refused with a line break in it", () => {
  expect(uploadType("text/plain; charset=utf-8")).toBe("text/plain; charset=utf-8");
  expect(uploadType("")).toBe("application/octet-stream");
  for (const type of ["application/pdf\n", "a\r\nb: c", "a\0b", "typ/č"]) {
    expect(() => uploadType(type)).toThrowError(expect.objectContaining({ code: "invalid_argument" }));
  }
});
