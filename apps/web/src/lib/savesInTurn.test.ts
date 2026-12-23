import { describe, expect, it } from "vitest";
import { savesInTurn } from "./savesInTurn";

describe("saves made one after the other", () => {
  it("expect what the one before them stored, not what the page still shows", async () => {
    const inTurn = savesInTurn<string>();
    const sent: [string, string][] = [];
    const save = (value: string) =>
      inTurn("loaded", async (expected) => {
        sent.push([value, expected]);
        return { value };
      }, (r) => r.value);
    await Promise.all([save("a"), save("b")]);
    expect(sent).toEqual([["a", "loaded"], ["b", "a"]]);
  });

  it("go on from the value before a save that failed, and tell its caller", async () => {
    const inTurn = savesInTurn<string>();
    const failed = inTurn("loaded", async () => Promise.reject(new Error("refused")), () => "never");
    const next = inTurn("loaded", async (expected) => expected, (r) => r);
    await expect(failed).rejects.toThrow("refused");
    await expect(next).resolves.toBe("loaded");
  });

  it("start again from the page once they are answered: a colleague's change read since is not refused", async () => {
    const inTurn = savesInTurn<string>();
    await inTurn("loaded", async () => "mine", (r) => r);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(inTurn("a colleague's", async (expected) => expected, (r) => r)).resolves.toBe("a colleague's");
  });
});
