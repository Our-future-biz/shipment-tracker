import { describe, expect, it } from "vitest";
import { SELF_CLOSED_MARK, selfClosedComment, typedComment, withoutMark } from "../lib/selfClosed";

describe("the answers of requests that ended by themselves", () => {
  it("are marked where nobody sees it, and shown without the mark", () => {
    const stored = selfClosedComment("Marie changed the office");
    expect(stored.startsWith(SELF_CLOSED_MARK)).toBe(true);
    expect(withoutMark(stored)).toBe("Marie changed the office");
  });

  it("are never what a person typed or pasted", () => {
    expect(typedComment(` ${selfClosedComment("Closed by itself: no")} ${SELF_CLOSED_MARK}`)).toBe("Closed by itself: no");
    expect(typedComment(SELF_CLOSED_MARK)).toBe("");
    expect(typedComment(undefined)).toBe("");
  });
});
