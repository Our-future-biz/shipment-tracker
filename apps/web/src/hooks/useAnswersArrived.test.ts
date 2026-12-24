import { describe, expect, it } from "vitest";
import { answersMark } from "./useAnswersArrived";

describe("what says that an answer arrived", () => {
  const a = { id: "a", status: "approved" };
  const b = { id: "b", status: "rejected" };
  it("changes with a new answer, not with their order", () => {
    expect(answersMark([a, b])).toBe(answersMark([b, a]));
    expect(answersMark([a])).not.toBe(answersMark([a, b]));
  });
  it("tells none from not read yet", () => {
    expect(answersMark(undefined)).toBeNull();
    expect(answersMark([])).toBe("");
  });
});
