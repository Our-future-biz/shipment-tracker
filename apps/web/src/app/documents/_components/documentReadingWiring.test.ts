import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// What the MJ31 test run found in how the reading's page is wired; the rules themselves are tested in _lib.
const page = readFileSync(join(__dirname, "DocumentReadingWorkflow.tsx"), "utf8");

describe("a booking added to an existing master job", () => {
  it("goes to the one picked whatever letters its Load Type gave it meanwhile, and never makes a new one in its place (MJ31-3450, 3451)", () => {
    expect(page).toMatch(/const bookingMasterJob = bookingMode === "existing" \? masterJobs\.find\(\(m\) => sameMczNumber\(m\.mczNumber, bookingMcz\)\)/);
    const commit = page.slice(page.indexOf("const handleCommitBooking"), page.indexOf("// Made with everything read in one write"));
    expect(commit).toMatch(/if \(bookingMode === "existing" && !bookingMasterJob\) return toast\.warning/);
  });
});

describe("an invoice for a master job with no shipments yet, or only cancelled ones", () => {
  it("is read and posted onto the master job; a credit note has nothing there to be deducted from", () => {
    expect(page).toContain("!!invoiceMcz && (invoiceTicked.size > 0 || (masterAlone && !creditNote))");
    expect(page).toContain("(masterTicked.size > 0 || masterAlone)");
  });

  // Checked on 2 Jan 2027: nothing could be ticked, so a carrier's cancellation fee could not be read onto it.
  it("is kept in the cancelled ones' documents, and goes by its lines only when one of them names their B/L", () => {
    expect(page).toContain("const masterAlone = masterEmpty || masterCancelled;");
    expect(page).toContain("for (const shipmentId of masterCancelled ? invoiceRows.map((r) => r.shipmentId) : masterTicked)");
    expect(page).toMatch(/const placesALine = !masterCancelled \|\| creditNote \|\| lineMatches\.some/);
  });
});

describe("a new master job's number", () => {
  it("is never guessed: the server gives it", () => {
    expect(page).not.toMatch(/nextMczNumber|will be assigned/);
  });
});

describe("the pre-alert's master job", () => {
  it("in place of the one found is made without that one's Master B/L, which is filed to it on the user's word (MJ31-3405)", () => {
    expect(page).toMatch(/housesMblTicked && leftFoundJob === null \? housesMbl : ""/);
    expect(page).toMatch(/\(currentMasterJob \|\| housesBolToFile\) && bolToFile && !sameNumber/);
  });

  it("gives each shipment made here its containers and seals (MJ31-3384, 3434)", () => {
    expect(page).toMatch(/await fileForHouse\(job, shipment\.id\);/);
    expect(page).toMatch(/await sealHousesFromMbl\(\[house\], mblContainers\(mblInfo\), \[\]\)/);
    expect(page).toMatch(/await giveContainers\(job\.id, current, house, CANCELLED_STATUS\)/);
  });

  it("does not take a Master B/L's document without a name (MJ31-3380)", () => {
    expect(page.match(/disabled=\{[^}]*mblDocNameMissing[^}]*\}/g)).toHaveLength(4);
    expect(page).not.toMatch(/mblDocBox\.name\.trim\(\) \|\|/);
  });

  it("keeps the box of the Master B/L's document on the last page when it is unticked there", () => {
    expect(page).toMatch(/const mblDocAtEnd = mblDocToSave \?\? \(!mblFiled && mblDocBox\.leftAtEnd \? mblDoc : null\);/);
    expect(page).toMatch(/leftAtEnd: !save && step === "committed"/);
    expect(page).toMatch(/\{mblDocAtEnd && mblDocSaveBox\}/);
    expect(page).toMatch(/\(mblToFile \|\| !!mblDocAtEnd\) && \(!!mblRead/);
    expect(page.match(/disabled=\{!mblToFile \|\| bolHolds \|\| mblDocNameMissing\}/g)).toHaveLength(2);
  });

  it("asks before a Short-shipped shipment made before goes on it", () => {
    expect(page).toMatch(/notLinkedReason\(err\) === "short_shipped"\) return setAskLinkShortShipped/);
  });
});
