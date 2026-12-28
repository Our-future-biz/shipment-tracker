import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The Costs tab's real-cost wiring, read from its source: what the pure helpers' tests can't show (review of system-22).
describe("the Costs tab's real cost (mock test run F1)", () => {
  const tab = readFileSync(join(__dirname, "CostsTab.tsx"), "utf8");

  it("draws Qty and Real Cost as boxes that follow a reloaded line (RealCostInput), not a defaultValue set once", () => {
    expect(tab).not.toMatch(/defaultValue=\{amountInBox\(r\.real(Qty|Amount)\)\}/);
    expect(tab.match(/<RealCostInput\b/g)).toHaveLength(2);
    expect(tab).toMatch(/stored=\{r\.realQty\}/);
    expect(tab).toMatch(/stored=\{r\.realAmount\}/);
  });

  it("writes a reloaded value into the box itself (amountLoaded on a stored change), never by a remount that takes the focus", () => {
    const box = readFileSync(join(__dirname, "RealCostInput.tsx"), "utf8");
    expect(box).toMatch(/amountLoaded\(box\.current, el\.value, stored\)[^]*?\}, \[stored\]\);/);
    expect(box).toMatch(/defaultValue=\{initial\}/);
    expect(box).not.toMatch(/\bkey=/);
  });

  it("sends as was-values what the line's boxes show, not the row as last loaded", () => {
    expect(tab).not.toMatch(/drawn: r,/);
    expect(tab).toMatch(/drawn: shownRealCost\(r, shownReal\.current\.get\(r\.id\)\)/);
  });

  it("saves through the job page's one queue, which outlives the tab", () => {
    expect(tab).not.toMatch(/useState\(realCostQueue\)/);
    expect(tab).toMatch(/realCostSaves\(r\.id, \{/);
  });
});

// A real amount typed as 0 is filled in (the rule of every buying figure, costsCalc realCounts).
describe("the Costs tab's filled-in amounts", () => {
  const tab = readFileSync(join(__dirname, "CostsTab.tsx"), "utf8");

  it("mirrors a new estimate currency to Real only while the real amount is blank", () => {
    expect(tab).toMatch(/const mirror = !realCounts\(r\);/);
  });

  it("locks a row with an amount typed as 0, estimated or real", () => {
    expect(tab).toMatch(/amountFilledIn\(r\.estAmount\) \|\| realCounts\(r\)/);
    expect(tab).not.toMatch(/num\(r\.realAmount\)/);
  });
});

// SH30-1668: a reference typed and left with Cancel was still in the field the next time.
describe("the Copy from quote dialog", () => {
  it("opens with the shipment's own quote, or empty", () => {
    const tab = readFileSync(join(__dirname, "CostsTab.tsx"), "utf8");
    expect(tab).toContain('setQuoteInput(isSalesQuoteRef(salesNumber) ? salesNumber : "");');
  });
});

// A real cost of 123 typed and its box not left was lost on a reload and on the browser's Back, unsaid.
describe("what is typed in a cost box when the page is left without leaving the box", () => {
  const read = (file: string) => readFileSync(join(__dirname, file), "utf8");

  it("is asked about and kept in every kind of box: amounts, texts, the vendor, an amount sold on at cost", () => {
    for (const file of ["RealCostInput.tsx", "StoredTextInput.tsx", "CostsTab.tsx", "SoldAtCostAmount.tsx"]) {
      expect(read(file), file).toMatch(/useKeepTyped\(/);
    }
  });

  it("is saved before the box takes back what it shows, which the save is held to", () => {
    const box = read("RealCostInput.tsx");
    expect(box.indexOf("useKeepTyped(\n")).toBeGreaterThan(0);
    expect(box.indexOf("useKeepTyped(\n")).toBeLessThan(box.indexOf("l.onShown(null)"));
    // Only a layout effect's end still finds the box, and runs before the box's own.
    expect(readFileSync(join(__dirname, "../../../../hooks/useAskWhileSaving.ts"), "utf8")).toMatch(/useLayoutEffect\(\(\) => \{\s*const stopAsking/);
  });
});

// Review of system-30: Undo, Duplicate, Copy from buying and Copy from quote wrote through the API by hand, outside the
// costs write key that closing the page asks about (askWhileSaving): a reload in the middle of a copy asked nothing.
describe("the Costs tab's writes besides the line saves", () => {
  const tab = readFileSync(join(__dirname, "CostsTab.tsx"), "utf8");
  const LINE_SAVES = ["addBuy", "updateBuy", "deleteBuy", "addSell", "updateSell", "deleteSell"];
  const BY_HAND = ["undoBuy", "undoSell", "duplicateBuy", "duplicateSell", "copyFromBuying"];

  it("run under the costs write key, as the line saves do", () => {
    expect(tab).toMatch(/const costsWrite = useMutation\(\{ mutationKey: costsWriteKey, mutationFn: \(run: \(\) => Promise<unknown>\) => run\(\) \}\);/);
    expect(tab).toMatch(/const guarded = [^]*?oneAtATime\(\(\) => costsWrite\.mutateAsync\(run\)\)/);
    expect(tab).toMatch(/const importQuoteCosts = \(\) => oneAtATime\(\(\) => costsWrite\.mutateAsync\(async \(\) => \{[^]*?invoicingImportQuote/);
    for (const save of LINE_SAVES) expect(tab, save).toMatch(new RegExp(`const ${save} = useMutation\\(\\{\\s*mutationKey: costsWriteKey,`));
  });

  it("are each reached only through guarded", () => {
    for (const handler of BY_HAND) {
      const uses = tab.split("\n").filter((line) => new RegExp(`\\b${handler}\\b`).test(line) && !line.includes(`const ${handler} = `));
      expect(uses.length, handler).toBeGreaterThan(0);
      for (const line of uses) expect(line, handler).toMatch(new RegExp(`guarded\\("[^"]+", (\\(\\) => )?${handler}\\b`));
    }
  });

  it("leave no API write anywhere else", () => {
    const writers = new Set([...LINE_SAVES, ...BY_HAND, "importQuoteCosts"]);
    for (const call of tab.matchAll(/api\.invoicing\.\w+/g)) {
      const before = tab.slice(0, call.index);
      const owner = [...before.matchAll(/\n {2}const (\w+) = /g)].at(-1)?.[1];
      expect(writers.has(owner ?? ""), `${call[0]} in ${owner}`).toBe(true);
    }
  });
});
