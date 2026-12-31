import { beforeEach, describe, expect, it, vi } from "vitest";

const userEmailOf = vi.hoisted(() => vi.fn());
vi.mock("../../../../lib/companyUsers", () => ({ userEmailOf }));

import { lineEditorOf } from "../../services/lineEditor";

describe("who writes a cost line", () => {
  beforeEach(() => void userEmailOf.mockReset().mockResolvedValue("clerk@test.cz"));

  it("comes with the e-mail an approval taken back is noted under", async () => {
    expect(await lineEditorOf("c1", "u1")).toEqual({ companyID: "c1", userID: "u1", email: "clerk@test.cz" });
  });

  it("goes without one when nobody is known, unasked, or when it can't be read: the line is written all the same", async () => {
    expect(await lineEditorOf("c1", "")).toEqual({ companyID: "c1", userID: "", email: "" });
    expect(userEmailOf).not.toHaveBeenCalled();
    userEmailOf.mockRejectedValue(new Error("auth down"));
    expect(await lineEditorOf("c1", "u1")).toEqual({ companyID: "c1", userID: "u1", email: "" });
  });
});
