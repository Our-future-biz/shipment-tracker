import { describe, expect, it } from "vitest";
import { textPieces } from "./textLinks";

const links = (text: string) => textPieces(text).flatMap((p) => p.href ?? []);

describe("web addresses in a notice's text (DA30, fault 32)", () => {
  it("become links, the text around them kept to the letter", () => {
    const text = "See https://www.msc.com/track?x=1&y=2, or www.hapag.com.\nThanks";
    expect(links(text)).toEqual(["https://www.msc.com/track?x=1&y=2", "https://www.hapag.com"]);
    expect(textPieces(text).map((p) => p.text).join("")).toBe(text);
  });

  it("end before the sentence's punctuation and its bracket, not before their own", () => {
    expect(links("(https://a.cz/form).")).toEqual(["https://a.cz/form"]);
    expect(links("https://cs.wikipedia.org/wiki/Brno_(m%C4%9Bsto)!")).toEqual(["https://cs.wikipedia.org/wiki/Brno_(m%C4%9Bsto)"]);
  });

  it("are only http and https ones", () => {
    expect(links("javascript:alert(1) file:///etc ftp://a.cz jana@firma.cz http://")).toEqual([]);
    expect(textPieces("")).toEqual([]);
  });
});
