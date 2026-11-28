import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// What the sailing's stage dialog, the Link dialog and the take-off dialogs wire up, read from their source (fix round 1
// of the Test Council's Co-Loading findings, Part A): what the pure helpers' tests can't show.
const source = (file: string) => readFileSync(join(__dirname, file), "utf8");
const hooks = () => readFileSync(join(__dirname, "../../../hooks/useCoLoadingServices.ts"), "utf8");

describe("the Co-Loading stage and take-off dialogs' wiring", () => {
  it("sends Departed exactly the houses the dialog showed, and waits for what the step would change and for the answer about the houses on no sailing (Review R1-M2, R1-m10)", () => {
    const control = source("SailingStageControl.tsx");
    expect(control).toMatch(/const ids = departureIds\(asks, \{ writeAtd, takeOff: leaveMasterJob, offSailing: offSailingAnswer \}\);/);
    expect(control).toMatch(/replaceAtd: writeAtd && replace,\s*\.\.\.ids,/);
    expect(control).not.toMatch(/leaveMasterJob: writeAtd/);
    // The preview is asked for the day, ticks and answers; Set waits for it and for the answer.
    expect(control).toMatch(/useSailingDeparture\(sailing\.id, leaving && writeAtd && !!departure && [^,]+, \{ actualDeparture: day, markLoaded: restLoaded, replaceAtd: replace, \.\.\.ids \}\)/);
    expect(control).toMatch(/const reading = departureLoading \|\| departureReading \|\| weighed\.isFetching;/);
    expect(control).toMatch(/disabled=\{leaving && writeAtd && \(reading \|\| unanswered\)\}/);
    expect(control).toMatch(/const notYours = isManager \? \[\] : \(weighed\.departure\?\.notYours \?\? \[\]\);/);
    expect(control).toMatch(/Yes, in this box/);
    expect(control).toMatch(/No — take \{asks\.offSailing\.length === 1 \? "it" : "them"\} off the Master Job first/);
    expect(control).toMatch(/If only some did, choose Not yet and take the others off on the Master Job&apos;s page\./);
  });

  it("offers to leave a house on no sailing on the Master Job, asks again once that list changes, and words the red warning with its helper (second review, Minors 2-4)", () => {
    const control = source("SailingStageControl.tsx");
    expect(control).toMatch(/<Radio value="leave_on">Leave \{asks\.offSailing\.length === 1 \? "it" : "them"\} on the Master Job<\/Radio>/);
    expect(control).toMatch(/The Master Job&apos;s ATD is then not written: none of its houses gets it\./);
    // The answer is kept with the houses it was given for, and read for the list shown now.
    expect(control).toMatch(/const offSailingAnswer = offSailingAnswerFor\(answerGiven, asks\.offSailing\);/);
    expect(control).toMatch(/setAnswerGiven\(offSailingGiven\(e\.target\.value as OffSailingAnswer, asks\.offSailing\)\)/);
    expect(control).toMatch(/const notYoursLine = notYoursWords\(notYours, \{ cancelled: weighed\.departure\?\.cancelledOnMasterJob \?\? departure\?\.cancelledOnMasterJob \?\? \[\], takenOff \}\);/);
    expect(control).not.toMatch(/Untick it to set the stage alone, or ask them\./);
  });

  it("counts a known screening match whatever read says (Review R1-m4), and pre-fills the day from the loaded shipments (Review R1-m2)", () => {
    const control = source("SailingStageControl.tsx");
    expect(control).toMatch(/const screeningHits = knownScreeningHits\(screening\);/);
    expect(control).not.toMatch(/screening\?\.read \? screening\.hits : 0/);
    expect(control).toMatch(/departureDayOf\(sailing, departure, today, loaded\)/);
  });

  it("reads the sailing again when a stage change is refused (Review R1-m3)", () => {
    const stage = hooks().slice(hooks().indexOf("export function useSailingStage"), hooks().indexOf("export type SailingDepartureAsk"));
    expect(stage).toMatch(/onError: \(\) => afterStageRefused\(qc, id\)/);
  });

  it("shows the link's notes after linking, as the marks do (Review R1-m5)", () => {
    const tab = source("SailingShipmentsTab.tsx");
    const onLink = tab.slice(tab.indexOf("onLink={async (ids, reason, loadState) => {"), tab.indexOf("</SectionCard>"));
    expect(onLink).toMatch(/const answer = await link\.mutateAsync\(\{ shipmentIds: ids, reason, loadState \}\);/);
    expect(onLink).toMatch(/for \(const note of answer\.notes \?\? \[\]\) message\.warning\(note\);/);
  });

  it("says a move from the shipment's page refused in that page's words (Review R1-m9)", () => {
    const chip = readFileSync(join(__dirname, "../../../components/coLoading/ShipmentSailingChip.tsx"), "utf8");
    expect(chip).toMatch(/setError\(dialog === "move" && on \? moveRefusalWords\(err, shipment\.jobNumber, sailingTitle\(on\)\) : apiErrorMessage\(err\)\);/);
  });

  it("says that taking a short-shipped house off the Master Job takes back what the box gave it, its departure too (Review R1-M1)", () => {
    const modal = source("ShortShippedModal.tsx");
    expect(modal).toMatch(/takes back what the box gave/);
    expect(modal).toMatch(/departure \(ATD\) too/);
    expect(modal).not.toMatch(/on its Master Job \{several \? "they" : "it"\} would get its departure/);
  });
});
