import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => ({ api: (_options: unknown, handler: unknown) => handler }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1" }) }));
vi.mock("../lib/readingBudget", () => ({ chargeReading: vi.fn() }));
const resolveGeo = vi.hoisted(() => vi.fn());
vi.mock("../services/places.service", () => ({ resolveGeo }));

import { resolvePlaces } from "../controllers/resolvePlaces.controller";

// SA30-0407, 0537: an inquiry of a sea quote got "Shanghai Hongqiao International Apt (CNSHA)", as the
// endpoint had no way to be told that the places are ports.
describe("resolvePlaces", () => {
  beforeEach(() => resolveGeo.mockReset().mockResolvedValue(["Shanghai (CNSHA)"]));
  const items = [{ text: "Shanghai (CNSHA)", kind: "place" as const }];

  it("passes on that the places are by sea", async () => {
    expect(await resolvePlaces({ items, sea: true })).toEqual({ values: ["Shanghai (CNSHA)"] });
    expect(resolveGeo).toHaveBeenCalledWith(items, expect.objectContaining({ sea: true }));
  });

  it("is not by sea for a caller that does not say", async () => {
    await resolvePlaces({ items });
    expect(resolveGeo.mock.calls[0]![1].sea).toBeUndefined();
  });
});
