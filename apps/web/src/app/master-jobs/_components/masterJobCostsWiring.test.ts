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
    expect(tab).toMatch(/sendOverLost\(withOwnSaves\(wasOf\(line, patch\), [^\n]+ \(was\) =>\s*writeOrLookAgain\(\s*\(\) => api\.invoicing\.invoicingMasterJobCostUpdate\(masterJob\.id, line\.id, \{ \.\.\.patch, was \}\)/);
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
    expect(tab).toMatch(/onConfirm=\{\(\) => \{\s*if \(removing\) remove\.mutate\(removing\.shown\)/);
    expect(tab).toMatch(/afterCostId: line\.id/);
  });

  it("are deleted only as the screen showed them when it was asked, and copied from the server's line (faults 5, 44)", () => {
    expect(tab).toMatch(/setRemoving\(\{ shown, name:/);
    expect(tab).toMatch(/sendOverLost\(withOwnSaves\(wasOf\(line, line\), [^\n]+\n\s*writeOrLookAgain\(\s*\(\) => api\.invoicing\.invoicingMasterJobCostDelete\(masterJob\.id, line\.id, \{ \.\.\.was, excludedShipmentIds: excludedShipmentIds\.join\(","\) \}\)/);
    expect(tab).toMatch(/addLine\(line\.id, \{ copy: true, afterCostId: line\.id \}\)/);
  });

  it("remember a save as the server stored it, and forget an uncertain adding once its line is deleted (check before the commit)", () => {
    expect(tab).toMatch(/noteOwnSave\(own, saved \? wasOf\(saved, patch\) : patch, Date\.now\(\)\)/);
    expect(tab).toMatch(/if \(lineId === line\.id\) unsure\.current\.delete\(copyOf\);\s*applied\(view\);/);
  });

  it("are looked for after a lost answer before a write is called failed, and never added twice (faults 45, 90)", () => {
    for (const write of ["invoicingMasterJobCostAdd", "invoicingMasterJobCostUpdate", "invoicingMasterJobCostDelete", "invoicingMasterJobProcessSplit"]) {
      expect(tab.match(new RegExp(`${write}\\(`, "g")), write).toHaveLength(1);
      expect(tab, write).toMatch(new RegExp(`writeOrLookAgain\\(\\s*\\(\\) => api\\.invoicing\\.${write}\\(`));
    }
    expect(tab).toMatch(/invoicingMasterJobCostAdd\(masterJob\.id, \{ \.\.\.params, lineId \}\)/);
    // The cursor goes to the line added here, not to one a colleague added just before.
    expect(tab).toMatch(/newLine\.current = lineId;/);
  });

  it("stay clickable straight from a field being typed in: only a tick or a line's own write greys them (fault 47)", () => {
    expect(tab).toMatch(/const busy = useIsMutating\(\{ mutationKey: writeKey, predicate: \(m\) => !isFieldSave\(m\.state\.variables\) \}\) > 0;/);
    // The next tick counts from the one before it, on screen yet or not.
    expect(tab).toMatch(/excludedShipmentIds: out = \[\] \} = withOwnSaves\(/);
  });

  it("take the cursor for a new line only from nobody typing elsewhere (fault 46)", () => {
    expect(tab).toMatch(/const free = !active \|\| active === document\.body \|\| \(!!added && active === addButton\.current\);\s*if \(field\?\.isConnected && free\) field\.focus\(\)/);
  });

  it("are read again on every opening of the tab (fault 92)", () => {
    expect(tab).toMatch(/queryFn: readCosts,[^}]*refetchOnMount: "always"/);
  });

  it("break the sum of several currencies between the amounts on a phone, and write a W/M's price as the others (faults 93, 52)", () => {
    expect(tab).not.toMatch(/"whitespace-nowrap text-\[13px\] font-semibold/);
    expect(tab).toMatch(/\(\{currency\} \{money\(weight\.unitPrice\(total, lineWm\)\)\} \{weight\.priceUnit\}\)/);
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

// Past jobs that may carry one cost twice (Council Outlay 17, D5): managers go through them by hand.
describe("the list of costs that may be counted twice", () => {
  const list = readFileSync(join(__dirname, "MasterJobCountedTwice.tsx"), "utf8");

  it("is asked for and drawn for a manager only, above the list of master jobs", () => {
    expect(list).toMatch(/useCostsCountedTwice\(\{ enabled: manager \}\)/);
    expect(list).toMatch(/if \(!manager\) return null;/);
    expect(readFileSync(join(__dirname, "MasterJobsView.tsx"), "utf8")).toMatch(/<MasterJobCountedTwice \/>\s*<MasterJobsList/);
  });

  it("only opens the pages a cost is put right on, and writes nothing itself", () => {
    expect(list).toContain("/master-jobs?open=${i.masterJobId}&tab=costs");
    expect(list).toContain("/shipments/${i.shipmentId}?tab=costs");
    expect(list).not.toMatch(/useMutation|api\.invoicing/);
  });
});

describe("the money step (Council Outlay 17, step 9)", () => {
  const tab = readFileSync(join(__dirname, "MasterJobCostsTab.tsx"), "utf8");

  it("picks the vendor from the Customer Database, copies another's estimates and shows managers the result", () => {
    for (const part of ["<CostVendorCell", "<CopyEstimates", "<MasterJobResultCard", "housesInContainer("]) expect(tab).toContain(part);
  });

  it("says which costs name a container no shipment is in, a cancelled one neither, and what that stops", () => {
    expect(tab).toMatch(/const lostContainers = [^\n]+housesInContainer\(l\.containerNumber, houses\)\.length === 0 && \(amountFilledIn/);
    expect(tab).toMatch(/containerCosts\(lostContainers\)\}: no shipment is in this container<\/strong>, so nobody can carry the cost, and the split is not processed while/);
  });

  it("leaves a share its split sells on out of Copy from buying on the shipment", () => {
    const costs = readFileSync(join(__dirname, "../../shipments/[jobNumber]/tabs/CostsTab.tsx"), "utf8");
    expect(costs).toMatch(/chargedOn/);
  });
});
