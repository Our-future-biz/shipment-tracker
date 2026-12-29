import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// What the Co-Loading screens wire up, read from their source: what the pure helpers' tests can't show (review of system-25).
const source = (file: string) => readFileSync(join(__dirname, file), "utf8");

describe("the Co-Loading screens' wiring", () => {
  // What a decimal comma typed in a figure reads as is tested in _lib/figures.test.ts. That the money and whole-number
  // fields are DecimalInput - never antd's InputNumber, whose own parser reads "2100,50" as 210050, "85,5" as 855 and
  // "1,5" as 15 (COL-0265) - only the source shows: the web has no component harness to render the dialogs.
  it("reads a decimal comma in every money and whole-number field as a decimal (DecimalInput), never as thousands (COL-0265)", () => {
    for (const file of readdirSync(__dirname).filter((f) => f.endsWith(".tsx"))) expect(source(file), file).not.toMatch(/<InputNumber\b/);
    const fields = [["ServiceMoneyModal.tsx", 2], ["WhatIfCard.tsx", 3], ["TransitDaysModal.tsx", 2], ["CreateSailingModal.tsx", 1], ["EditSailingModal.tsx", 1]] as const;
    for (const [file, n] of fields) expect(source(file).match(/<DecimalInput\b/g), file).toHaveLength(n);
  });

  it("sends what each service and settings dialog showed when it opened, not the values read since", () => {
    expect(source("CoLoadingServicePage.tsx")).toMatch(/\.\.\.input, expected: shown \}/);
    expect(source("TransitDaysModal.tsx")).toMatch(/expected: \{ transitDays: shown\.sea, hubDays: shown\.hubTyped \}/);
    expect(source("InlandWeightModal.tsx")).toMatch(/expected: shown \}/);
    expect(source("ServiceMoneyModal.tsx")).toMatch(/expected: moneyRequest\(shown\)/);
    expect(source("CoLoadingSettingsModal.tsx").match(/expected: shown/g)).toHaveLength(3);
  });

  it("holds a save of box costs or money settings until an amount that reads two ways was said", () => {
    for (const file of ["BoxCostsModal.tsx", "ServiceMoneyModal.tsx"]) expect(source(file), file).toMatch(/if \(read\.hold\([^\n]+\) return;\s*try \{/);
  });

  it("asks What if I add this for its rate in the currency its sum is made in", () => {
    expect(source("WhatIfCard.tsx")).toMatch(/const currency = boxCurrency\(earnings\.totals\)/);
    expect(source("EarningsTab.tsx")).not.toMatch(/currency=\{mainCurrency\}/);
  });

  it("says a load list the browser could not make in its own words (listFailedWords), not as the server not reached", () => {
    const tab = source("SailingShipmentsTab.tsx");
    const makeList = tab.slice(tab.indexOf("const makeList"), tab.indexOf("const message = useMessages()"));
    expect(makeList).toMatch(/message\.error\(listFailedWords\(kind\)\)/);
    expect(makeList).not.toMatch(/apiErrorMessage/);
  });

  it("says a failed read on Linked shipments instead of 'nothing to copy' or 'no other sailing to come'", () => {
    const tab = source("SailingShipmentsTab.tsx");
    expect(tab).toMatch(/isError: factsFailed, error: factsError/);
    expect(tab).toMatch(/disabled=\{closed \|\| shipments\.length === 0 \|\| factsLoading \|\| factsFailed\}/);
    expect(tab).toMatch(/isError: siblingsFailed, error: siblingsError/);
    expect(tab).toMatch(/The service's sailings could not be read - \$\{apiErrorMessage\(siblingsError\)\}/);
    // Waiting shipments: a failed read is said, never an empty space.
    expect(source("WaitingShipments.tsx")).not.toMatch(/if \(isLoading \|\| isError\) return null/);
  });

  it("sends one Master Job link at a time: Enter while one is sent sends nothing", () => {
    const card = source("SailingMasterJobCard.tsx");
    expect(card).toMatch(/onPressEnter=\{handleLinkMcz\}/);
    expect(card).toMatch(/const handleLinkMcz = \(\) => \{\s*const number = mcz\.trim\(\);\s*if \(closed \|\| busy \|\| !number\) return;/);
  });

  it("saves the hand-over note with the note it started from, says a refusal in the server's words and keeps what was typed", () => {
    const tab = source("SailingLogTab.tsx");
    expect(tab).toMatch(/const request = noteRequest\(editor\);\s*try \{\s*await note\.mutateAsync\(request\);/);
    expect(tab).toMatch(/message\.error\(apiErrorMessage\(err\)\)/);
    // A read of the log never simply overwrites the box.
    expect(tab).not.toMatch(/useEffect\(\(\) => setText\(stored\)/);
    expect(tab).toMatch(/setEditor\(\(now\) => noteEditorOnRead\(now, stored\)\)/);
    const hooks = readFileSync(join(__dirname, "../../../hooks/useCoLoadingServices.ts"), "utf8");
    expect(hooks).toMatch(/mutationFn: \(input: \{ note: string; expected: string \}\) => api\.shipments\.coLoadingSailingNote\(id, input\)/);
  });

  it("says on the board that a sailing set to Departed leaves it too", () => {
    expect(source("SailingsBoard.tsx")).toMatch(/set to Departed/);
  });
});

// The screens' own rules are pure helpers in _lib, tested there by what they give (loadState, accruals, screening,
// attention, loadList, schedule, sailings) and the hooks' refreshes in useCoLoadingServices.test. This app has no
// component tests, so what is left here is only each screen's call of the helper a past finding was about: a screen
// that worked the rule out by itself again would not be caught otherwise.
describe("the Co-Loading screens call the helpers their rules live in", () => {
  it("Departed's dialog sends, previews and waits by its worked-out plan (Review R1-M2, R1-m4, R1-m10)", () => {
    const control = source("SailingStageControl.tsx");
    expect(control).toMatch(/const plan = departurePlan\(\{ sailing, rows, departure, today \}/);
    expect(control).toMatch(/useSailingDeparture\(sailing\.id, leaving && !!departure && plan\.preview !== null, plan\.preview \?\? \{\}\)/);
    expect(control).toMatch(/await send\(\{ stage: asked\.stage, \.\.\.plan\.send,/);
    expect(control).toMatch(/departureChecks\(plan, /);
    expect(control).toMatch(/disabled=\{leaving && setWaits\}/);
    expect(control).toMatch(/departureMarksWords\(box \? rows : null, boxFailed\)/);
    expect(control).toMatch(/const screeningHits = knownScreeningHits\(screening\)/);
  });

  it("Short-shipped asks about the Master Job by shortShippedAsks, also while its read has not answered (Test Council S1-01)", () => {
    const tab = source("SailingShipmentsTab.tsx");
    expect(tab).toMatch(/shortShippedAsks\(\{ answered: !!masterJobData, /);
    expect(tab).toMatch(/masterJob=\{masterJobData \? \(masterJobData\.masterJob\?\.mczNumber \?\? ""\) : null\}/);
    expect(source("ShortShippedModal.tsx")).toMatch(/shortShippedWords\(\{ several, masterJob, failed: masterJobFailed \}\)/);
  });

  it("Linked shipments wraps a shipment's marks under its number, never cut", () => {
    const tab = source("SailingShipmentsTab.tsx");
    const cell = tab.slice(tab.indexOf("The marks wrap under the number"), tab.indexOf("{cell(s.customer)}"));
    expect(tab).toMatch(/<td className=\{TD\}>\s*\{\/\* The marks wrap under the number/);
    expect(cell).toMatch(/flex flex-wrap/);
    for (const mark of ["manifest ready", "differs", "DG since linked", "late"]) expect(cell, mark).toContain(mark);
  });

  it("Linked shipments makes the manifest only once the Master Job is read, and says a link's notes (Test Council S2-13, Review R1-m5)", () => {
    const tab = source("SailingShipmentsTab.tsx");
    expect(tab).toMatch(/const manifestUnready = manifestNotReady\(\{ answered: !!masterJobData, failed: masterJobFailed \}\)/);
    expect(tab).toMatch(/listUnready\(kind, \{ answered: !!masterJobData, failed: masterJobFailed \}\)/);
    expect(tab).toMatch(/say\(linkWords\(await link\.mutateAsync\(/);
    // The screening comes with the candidates (Test Council S2-Q2), judged by each ticked one's own read.
    expect(tab).toMatch(/const ticked = tickedScreenings\(selected, screeningOf, cargoOf\);\s*const screeningWarning = linkScreeningWarning\(ticked, tickedScreeningRead\(ticked\)\)/);
  });

  it("the hooks read again what a refused stage change and \"All invoices are in\" leave stale, whatever the answer (Review R1-m3, Review 2 money M2)", () => {
    const hooks = readFileSync(join(__dirname, "../../../hooks/useCoLoadingServices.ts"), "utf8");
    const stage = hooks.slice(hooks.indexOf("export function useSailingStage"), hooks.indexOf("export type SailingDepartureAsk"));
    expect(stage).toMatch(/onError: \(\) => afterStageRefused\(qc, id\)/);
    expect(hooks.slice(hooks.indexOf("export function useSailingInvoicesIn"))).toMatch(/onSettled: \(_answer, _error, \{ sailingId \}\) => afterInvoicesIn\(qc, sailingId\)/);
  });

  it("the month-end list shows its tables, headline and ticks by the accruals helpers, to managers only (Review money M3, Review 2 money M2)", () => {
    const modal = source("AccrualsModal.tsx");
    expect(modal).toMatch(/accrualTables\(accruals\)\.map/);
    expect(modal).toMatch(/\{accrualsSummary\(accruals\)\}/);
    expect(modal).toMatch(/\{ACCRUALS_EXPLAINED\}/);
    expect(modal).toMatch(/const costs = invoicesInCosts\(row\)/);
    expect(modal).toMatch(/await invoicesIn\.mutateAsync\(invoicesInRequest\(row, cost, confirmed\)\)/);
    expect(source("CoLoadingOverview.tsx")).toMatch(/\{isManager && <AccrualsModal /);
  });

  it("a party typed by hand is screened on the sailing's card under its name, the dialog opening on its last result (Test Council S2-Q3, S2-16)", () => {
    const card = source("SailingScreeningCard.tsx");
    expect(card).toMatch(/await record\.mutateAsync\(typedScreeningRequest\(screeningOf, params\)\)/);
    expect(card).toMatch(/const dialog = typedScreeningDialog\(screeningOf\)/);
    expect(card).toMatch(/\{isTypedParty\(p\) && <TypedRecord /);
    // The customers' dialog is not Co-Loading's: its first result is initialScreeningResult's (customers/_lib/screening, tested there).
    const modal = readFileSync(join(__dirname, "../../customers/_components/RecordScreeningModal.tsx"), "utf8");
    expect(modal).toMatch(/useState<ScreeningResult \| null>\(initialScreeningResult\(current\)\)/);
    expect(modal).toMatch(/setResult\(initialScreeningResult\(current\)\)/);
  });

  it("the schedule says its reading and failed states, and the sailing's header the carrier's ETA (Test Council S2-10, S2-12)", () => {
    expect(source("ScheduleModal.tsx")).toMatch(/const view = scheduleView\(\{ isLoading, isError \}, schedule\)/);
    const page = source("CoLoadingSailingPage.tsx");
    expect(page).toMatch(/const arrival = sailing \? arrivalWords\(sailing, formatDate, masterJob\?\.masterJob\) : ""/);
  });

  it("the sailing's header takes the board's counts from the sailing's own read, and asks for no customer notices to count them again (Owl Council 2, S2, L6)", () => {
    const page = source("CoLoadingSailingPage.tsx");
    expect(page).toMatch(/sailingPageAttention\(sailing, box, screening, businessToday\(\), /);
    expect(page).not.toMatch(/useSailingNotices|notToldOf|shortShippedOf/);
  });

  it("a shipment's page marks the screening its sailing read carries by shipmentScreeningMarks: not read is said, a known match stays red (Test Council S2-15, Review 2 minor 8)", () => {
    const mark = readFileSync(join(__dirname, "../../../components/coLoading/ShipmentScreeningMark.tsx"), "utf8");
    expect(mark).toMatch(/const \{ known, notRead \} = shipmentScreeningMarks\(screening, screening\.read !== false\)/);
    const chip = readFileSync(join(__dirname, "../../../components/coLoading/ShipmentSailingChip.tsx"), "utf8");
    expect(chip).toMatch(/<ShipmentScreeningMark screening=\{place\.screening\} \/>/);
  });

  it("a move refused on the shipment's page is said in that page's words (Review R1-m9)", () => {
    const chip = readFileSync(join(__dirname, "../../../components/coLoading/ShipmentSailingChip.tsx"), "utf8");
    expect(chip).toMatch(/setError\(chipRefusalWords\(err, shipment\.jobNumber, dialog === "move" && on \? sailingTitle\(on\) : null\)\)/);
  });
});

// The medium faults of the same run: each screen's call of the helper its fix lives in.
describe("the medium faults of the system-31 run", () => {
  const hooks = readFileSync(join(__dirname, "../../../hooks/useCoLoadingServices.ts"), "utf8");

  it("the shipments waiting for a box are asked by the service's kind, before the list is cut to 100", () => {
    expect(source("WaitingShipments.tsx")).toMatch(/useWaitingShipments\(serviceName, serviceMode, serviceDirection\)/);
    expect(hooks).toMatch(/sailing: "waiting", boxMode: serviceMode, boxDirection: serviceDirection, limit: 100/);
  });

  it("Edit sailing puts locked fields back, and says a Master Job keeps the sailing before removing it", () => {
    const modal = source("EditSailingModal.tsx");
    expect(modal).toMatch(/putBackLocked\(form, shown, now, locks\)/);
    expect(modal).toMatch(/\[sailing, locked, dateLocked\]/);
    expect(modal).toMatch(/description=\{masterJobKeepsSailing\(masterJob\) \?\?/);
    expect(source("CoLoadingSailingPage.tsx")).toMatch(/masterJob=\{masterJob\?\.masterJob\?\.mczNumber\}/);
  });

  it("a hand-over note not saved yet is asked about on the way out, the sailing's own tabs too", () => {
    expect(source("SailingLogTab.tsx")).toMatch(/useUnsavedGuard\(noteUnsaved\(editor, stored\), "sailing-note"\)/);
    expect(source("CoLoadingSailingPage.tsx")).toMatch(/if \(key === tab \|\| !confirmLeave\(\)\) return;/);
  });

  it("a Short-shipped mark refused over a Master Job the page did not know of reads it again and asks", () => {
    expect(source("SailingShipmentsTab.tsx")).toMatch(/state === "short_shipped" && asksFirst\(\(await refetchMasterJob\(\)\)\.data \?\? null, shipmentIds\)/);
    const masterJob = hooks.slice(hooks.indexOf("export function useSailingMasterJob"));
    expect(masterJob.slice(0, masterJob.indexOf("const settle"))).toMatch(/refetchOnWindowFocus: true/);
  });

  it("Linked shipments shows no mark while the box is not read, a way to try again, and that the room is not known", () => {
    const tab = source("SailingShipmentsTab.tsx");
    expect(tab).toMatch(/\{!part \|\| !part\.counted \? \(/);
    expect(tab).toMatch(/\{!box && boxFailed && /);
    expect(tab).toMatch(/onClick=\{\(\) => void refetchBox\(\)\}/);
    expect(tab).toMatch(/\[cutoff, roomUnknownWords\(box, boxFailed\), warning, odd\]/);
  });

  it("marks a shipment that no longer matches the service, and warns of a customer told that it sailed", () => {
    expect(source("SailingShipmentsTab.tsx")).toMatch(/notThisServiceWords\(s, \{ serviceName, mode: serviceMode, direction: serviceDirection \}\)/);
    expect(source("RemoveFromSailingModal.tsx")).toMatch(/sailedToldWords\(notices, shipmentIds\)/);
  });
});

// The small faults of the Co-Loading test run on system-31.
describe("the small faults of the system-31 run", () => {
  it("a refused link reads the list again and drops the ticks no longer free", () => {
    const tab = source("SailingShipmentsTab.tsx");
    expect(tab).toMatch(/const \{ data \} = await results\.refetch\(\);\s+if \(data\) setSelected\(\(prev\) => stillToLink\(prev, candidates, data\.data/);
  });

  it("the Columns picker is told the list's lead column, so Sailing is said to be always shown", () => {
    const dir = join(__dirname, "../../shipments/_components");
    expect(readFileSync(join(dir, "ShipmentsTable.tsx"), "utf8")).toMatch(/<ColumnPicker\s+visible=\{visible\}\s+leadColumn=\{leadColumn\}/);
    const picker = readFileSync(join(dir, "ColumnPicker.tsx"), "utf8");
    expect(picker).toMatch(/const alwaysShown = \(key: string\) => isFixedColumn\(key\) \|\| key === leadColumn/);
    expect(picker).toMatch(/const fixed = alwaysShown\(col\.key\)/);
  });

  it("the Earnings tables hide their columns by the card's width, never the window's", () => {
    const tab = source("EarningsTab.tsx");
    expect(tab.match(/@container relative overflow-x-auto/g)).toHaveLength(2);
    expect(tab).not.toMatch(/[ `"](max-)?(sm|md|lg|xl):hidden/);
  });

  it("two clicks on Record at once record a screening once", () => {
    const modal = readFileSync(join(__dirname, "../../customers/_components/RecordScreeningModal.tsx"), "utf8");
    expect(modal).toMatch(/if \(sending\.current\) return;\s+sending\.current = true;/);
    expect(modal).toMatch(/finally \{\s+sending\.current = false;/);
  });
});
