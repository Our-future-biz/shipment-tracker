import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The master job's Costs Breakdown, read from its source: a real amount typed as 0 is filled in, as on a shipment's.
describe("the master job's filled-in amounts", () => {
  const tab = readFileSync(join(__dirname, "MasterJobCostsTab.tsx"), "utf8");

  it("mirrors a new estimate currency to Real only while the real amount is blank", () => {
    expect(tab).toMatch(/amountFilledIn\(line\.realAmount\) \|\| line\.invoicePaidOn \? \{\} : \{ realCurrency: currency \}/);
  });

  it("locks a line with an amount typed as 0, estimated or real", () => {
    expect(tab).toMatch(/amountFilledIn\(l\.estAmount\) \|\| amountFilledIn\(l\.realAmount\)/);
    expect(tab).not.toMatch(/Number\(l(ine)?\.realAmount\)/);
  });

  it("refuses a quantity or an amount that can be read both ways, 1,500 (fault 21)", () => {
    expect(tab).toMatch(/const saveAmount = [^\n]+\n\s*const twoWays = ambiguousFigure\(text\);\s*if \(twoWays\) \{\s*message\.error\(twoWays\);\s*return undefined;/);
  });

  it("shows an amount as the shipment's Costs tab does, 1,250.50 (SHP-2750)", () => {
    expect(tab).toMatch(/stored=\{amountInBox\(line\.estAmount\)\}/);
    expect(tab).toMatch(/stored=\{amountInBox\(line\.realAmount\)\}/);
  });
});

// The faults of the MJ30 test run that sit in how the tab is wired.
describe("the master job's cost rows", () => {
  const tab = readFileSync(join(__dirname, "MasterJobCostsTab.tsx"), "utf8");

  it("say with each save what the screen showed, so a colleague's change is not written over (faults 116, 131)", () => {
    expect(tab).toMatch(/sendOverLost\(withOwnSaves\(wasOf\(line, patch\), [^\n]+ \(was\) =>\s*api\.invoicing\.invoicingMasterJobCostUpdate\(masterJob\.id, line\.id, \{ \.\.\.patch, was \}\)/);
    expect(tab.match(/invoicingMasterJobCostUpdate\(/g)).toHaveLength(1);
  });

  it("save the line's own value typed back over one still being saved", () => {
    // Every typed field: the amounts, the texts and the invoice number.
    expect(tab.match(/!again && /g)).toHaveLength(3);
    const box = readFileSync(join(__dirname, "CostInput.tsx"), "utf8");
    expect(box).toMatch(/base\.current \?\?= \{ \.\.\.latest\.current, again: running\.current > 0 \}/);
    expect(box).toMatch(/onSave\(text, from\.shown, from\.again\)/);
  });

  it("are deleted only once confirmed, and copied in one write (faults 118, 121)", () => {
    expect(tab.match(/remove\.mutate\(/g)).toHaveLength(1);
    expect(tab).toMatch(/onConfirm=\{\(\) => \{\s*if \(removing\) remove\.mutate\(removing\.line\.id\)/);
    expect(tab).toMatch(/afterCostId: line\.id/);
  });

  it("say so when the invoice number saved is on other jobs too (28 Dec 2026, no. 19)", () => {
    expect(tab).toMatch(/invoiceAlsoOnText\(saved\)[^\n]*\n\s*if \(alsoOn\) message\.warning\(alsoOn\)/);
  });

  it("take a refused category off a new line again (fault 117)", () => {
    // undefined would leave the box to itself, and it keeps what was picked.
    expect(tab).toMatch(/value=\{line\.category \|\| null\}/);
  });

  it("give the focus to Add buying cost once the question of a confirmed delete is closed (fault 232)", () => {
    expect(tab).toMatch(/afterClose=\{\(\) => \{\s*if \(deleted\.current\) addButton\.current\?\.focus\(\)/);
  });

  it("stay on screen when they can't be read again, with a way to try again (fault 120)", () => {
    expect(tab).toMatch(/if \(!data\) \{\s*if \(loadError\) return loadError;/);
    expect(tab).toMatch(/Try again/);
  });

  it("offer Process the split with no shipment linked while there is something to take off (fault 129)", () => {
    expect(tab).toMatch(/split\.inSync \? stillCarriedNote && [^\n]+ : footer\}/);
  });
});
