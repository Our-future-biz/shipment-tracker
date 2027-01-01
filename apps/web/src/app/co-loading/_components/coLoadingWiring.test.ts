import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// What the Co-Loading screens wire up, read from their source: what the pure helpers' tests can't show (review of system-25).
const source = (file: string) => readFileSync(join(__dirname, file), "utf8");
const chip = () => readFileSync(join(__dirname, "../../../components/coLoading/ShipmentSailingChip.tsx"), "utf8");
// The Co-Loading hooks, in the files they are split in.
const hooksSource = () => ["coLoadingKeys", "useCoLoadingServices", "useCoLoadingSailing", "useCoLoadingAgent"].map((f) => readFileSync(join(__dirname, `../../../hooks/${f}.ts`), "utf8")).join("\n");
const hook = (name: string) => {
  const hooks = hooksSource();
  const from = hooks.indexOf(`export function ${name}(`);
  return hooks.slice(from, hooks.indexOf("\n}\n", from));
};

describe("the Co-Loading screens' wiring", () => {
  // What a decimal comma typed in a figure reads as is tested in _lib/figures.test.ts. That the money and whole-number
  // fields are DecimalInput - never antd's InputNumber, whose own parser reads "2100,50" as 210050, "85,5" as 855 and
  // "1,5" as 15 (COL-0265) - only the source shows: the web has no component harness to render the dialogs.
  it("reads a decimal comma in every money and whole-number field as a decimal (DecimalInput), never as thousands (COL-0265)", () => {
    for (const file of readdirSync(__dirname).filter((f) => f.endsWith(".tsx"))) expect(source(file), file).not.toMatch(/<InputNumber\b/);
    const fields = [["ServiceMoneySection.tsx", 2], ["WhatIfCard.tsx", 3], ["TransitDaysSection.tsx", 2], ["CreateSailingModal.tsx", 1], ["EditSailingModal.tsx", 1]] as const;
    for (const [file, n] of fields) expect(source(file).match(/<DecimalInput\b/g), file).toHaveLength(n);
  });

  it("sends what each service and settings dialog showed when it opened, not the values read since", () => {
    expect(source("ServiceSettingsModal.tsx")).toMatch(/\.\.\.input, expected: shown \}/);
    expect(source("TransitDaysSection.tsx")).toMatch(/expected: \{ transitDays: shown\.sea, hubDays: shown\.hubTyped \}/);
    expect(source("InlandWeightSection.tsx")).toMatch(/expected: shown \}/);
    expect(source("HandlingAgentSection.tsx")).toMatch(/handlingAgentId: agent, expected: shown, \.\.\.\(agreed \? \{ despiteCargo: true \} : \{\}\) \}/);
    // Only companies with the Handling agent role are offered (owner's request, 30 Dec 2026).
    expect(source("HandlingAgentSection.tsx")).toMatch(/<AgentCompanySelect [^\n]*handlingAgents /);
    expect(source("ServiceMoneySection.tsx")).toMatch(/expected: moneyRequest\(shown\)/);
    expect(source("CoLoadingSettingsModal.tsx").match(/expected: shown/g)).toHaveLength(4);
  });

  it("says the handling agent's waiting bookings before the agent is changed, the service is closed or the sailing leaves", () => {
    expect(source("HandlingAgentSection.tsx")).toMatch(/shown !== null && waiting > 0 && \([\s\S]*?waitingOnServiceWords\(waiting\)/);
    expect(source("CloseServiceSection.tsx")).toMatch(/: closingWarning\(sailings, service\.direction, service\.agentWaiting\)/);
    expect(source("SailingStageControl.tsx")).toMatch(/\{leaving && \([\s\S]*?waitingBookingsWords\(waiting\.length\)/);
  });

  it("sends one request id for each opening of the agent's forms, so a second send books, charges and proposes nothing twice", () => {
    const form = (file: string) => readFileSync(join(__dirname, "../agent/_components", file), "utf8");
    // Made where the form is opened, and nowhere else.
    for (const [file, send] of [["AgentBookingModal.tsx", "book"], ["AgentChargeModal.tsx", "ask"], ["ProposeBoxModal.tsx", "propose"]] as const) {
      expect(form(file).match(/requestId\.current = /g), file).toHaveLength(1);
      expect(form(file), file).toMatch(/if \(!open\) return;[\s\S]*?requestId\.current = [\s\S]*?\}, \[open\]\);/);
      expect(form(file), file).toMatch(new RegExp(`${send}\\.mutateAsync\\(\\{[^\\n]*requestId: requestId\\.current`));
    }
    const modal = form("AgentBookingModal.tsx");
    expect(modal).toMatch(/book\.mutateAsync\(\{[^\n]*requestId: requestId\.current/);
    expect(modal).toMatch(/candidates\.more && /);
  });

  it("holds a save of box costs or money settings until an amount that reads two ways was said", () => {
    for (const file of ["BoxCostsModal.tsx", "ServiceMoneySection.tsx"]) expect(source(file), file).toMatch(/if \(read\.hold\([^\n]+\) return;\s*try \{/);
  });

  it("Set costs keeps an amount out of range as typed and says it, and takes in a colleague's change after a refusal (_lib/boxCostForm)", () => {
    const modal = source("BoxCostsModal.tsx");
    expect(modal).toMatch(/max=\{COST_MAX\}\s+keepOutOfRange/);
    expect(modal).toMatch(/const problem = costsProblem\(form\) \?\? [^\n]+\s+if \(problem\) return setError\(problem\);/);
    expect(modal.match(/refused\(err\);/g)).toHaveLength(2);
    expect(modal).toMatch(/edited\.refused\(apiErrorMessage\(err\)\)/);
  });

  it("asks What if I add this for its rate in the currency its sum is made in", () => {
    expect(source("WhatIfCard.tsx")).toMatch(/const currency = boxCurrency\(earnings\.totals\)/);
    expect(source("EarningsTab.tsx")).not.toMatch(/currency=\{mainCurrency\}/);
  });

  it("says in What if I add this that the box could not be read, instead of asking for the cargo already typed (CO31-2146)", () => {
    expect(source("EarningsTab.tsx")).toMatch(/<WhatIfCard earnings=\{earnings\} box=\{box\} boxFailed=\{boxFailed\} \/>/);
    expect(source("WhatIfCard.tsx")).toMatch(/!box \? \([\s\S]*?boxFailed \? "How full the box is could not be read/);
  });

  it("sends a box cost rounded as its field shows it, counts no currency of a cost not set as a change, and keeps the form on a double-click on Cancel (CO31-2075, CO31-2193, CO31-2091)", () => {
    const modal = source("BoxCostsModal.tsx");
    // The rounding, what it was shown and the currency of a cost not set: _lib/boxCostForm, tested there.
    expect(modal).toMatch(/\.\.\.costsRequest\(edited\)/);
    expect(modal).toMatch(/const dirty = costsChanged\(edited\)/);
    expect(modal).toMatch(/onClick=\{\(e\) => !isSecondClick\(e\) && close\(\)\}/);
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
    expect(tab).toMatch(/disabled=\{closed \|\| linked\.length === 0 \|\| factsLoading \|\| factsFailed\}/);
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
    expect(source("SailingLogTab.tsx")).toContain("onSave={(request) => note.mutateAsync(request)}");
    const tab = readFileSync(join(__dirname, "../../../components/HandoverNoteCard.tsx"), "utf8");
    expect(tab).toMatch(/const request = noteRequest\(editor\);\s*try \{\s*await onSave\(request\);/);
    expect(tab).toMatch(/message\.error\(apiErrorMessage\(err\)\)/);
    // A read of the log never simply overwrites the box.
    expect(tab).not.toMatch(/useEffect\(\(\) => setText\(stored\)/);
    expect(tab).toMatch(/setEditor\(\(now\) => noteEditorOnRead\(now, stored\)\)/);
    const hooks = hooksSource();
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
  it("hold a sailing's half-typed date back in both windows (MJ31-3874)", () => {
    for (const file of ["CreateSailingModal.tsx", "EditSailingModal.tsx"]) {
      const modal = source(file);
      expect(modal).not.toContain('type="date"');
      expect(modal).toMatch(/disabled=\{countProblem !== null \|\| cutoffProblem !== null \|\| docsProblem !== null \|\| departureProblem !== null/);
      expect(modal).toContain("countProblem || cutoffProblem || docsProblem || departureProblem) return;");
    }
    expect(source("SailingDayInput.tsx")).toContain("onBlur={(e) => onHalf(e.target.validity.badInput)}");
  });

  it("a refresh that fails keeps what was read, said by the one shared line", () => {
    for (const name of ["SailingsBoard", "CoLoadingOverview", "CoLoadingServicePage", "CoLoadingSailings", "ServiceTrendCard", "ServiceMonthsCard", "ServiceFillersCard", "SailingLogTab", "AgentBookingsCard"]) {
      expect(source(`${name}.tsx`), name).toMatch(/\{refreshFailed && /);
      expect(source(`${name}.tsx`), name).toMatch(/<RefreshFailed [^>]*onRetry=\{refetch\}/);
    }
    expect(source("SailingScreeningCard.tsx")).toMatch(/<RefreshFailed what="screening" onRetry=\{refetch\} \/>/);
  });

  it("Departed's dialog sends, previews and waits by its worked-out plan (Review R1-M2, R1-m4, R1-m10)", () => {
    const control = source("SailingStageControl.tsx");
    expect(control).toMatch(/const plan = departurePlan\(\{ sailing, rows, departure, today \}/);
    expect(control).toMatch(/useSailingDeparture\(sailing\.id, leaving && !!departure && plan\.preview !== null, plan\.preview \?\? \{\}\)/);
    expect(control).toMatch(/await send\(\{ stage: asked\.stage, \.\.\.plan\.send,/);
    expect(control).toMatch(/departureChecks\(plan, /);
    expect(control).toMatch(/disabled=\{leaving \? setWaits : asked\?\.kind === "back" && back\.setWaits\}/);
    expect(control).toMatch(/const back = setBackAtd\(\{ departureDate: sailing\.departureDate, departure, /);
    expect(control).toMatch(/departureMarksWords\(box \? rows : null, boxFailed\)/);
    expect(control).toMatch(/const screeningHits = knownScreeningHits\(screening\)/);
  });

  it("Short-shipped asks about the Master Job by shortShippedAsks, also while its read has not answered (Test Council S1-01)", () => {
    const tab = source("SailingShipmentsTab.tsx");
    expect(tab).toMatch(/shortShippedAsks\(\{ answered: !!masterJobData, /);
    expect(tab).toMatch(/asksFirst\(masterJobData, shortShipping\.ids\)\s*\? \{ number: masterJobData \? \(masterJobData\.masterJob\?\.mczNumber \?\? ""\) : null, failed: masterJobFailed/);
    expect(source("ShortShippedModal.tsx")).toMatch(/shortShippedWords\(\{ several, masterJob: masterJob\.number, failed: masterJob\.failed, on: masterJob\.on \}\)/);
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
    expect(tab).toMatch(/const answer = await link\.mutateAsync\(/);
    expect(tab).toMatch(/say\(linkWords\(answer, ids\.length, name\)\)/);
    // What already held another value is asked about, never written over (Council Outlay 19, K1).
    expect(tab).toMatch(/if \(answer\.differs\?\.length\) setDiffering\(/);
    // The screening comes with the candidates (Test Council S2-Q2), judged by each ticked one's own read.
    expect(tab).toMatch(/const ticked = tickedScreenings\(selected, screeningOf, cargoOf\);/);
    expect(tab).toMatch(/linkScreeningWarning\(ticked, tickedScreeningRead\(ticked\), managersOnly\)/);
    // Export cargo with no MRN is asked why on every way to Loaded (Council Outlay 19, C5).
    expect(tab.match(/asksMrn\(/g)).toHaveLength(2);
  });

  it("the hooks read again what a refused stage change and \"All invoices are in\" leave stale, whatever the answer (Review R1-m3, Review 2 money M2)", () => {
    const hooks = hooksSource();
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
    expect(page).toMatch(/const arrival = sailing && !cancelled \? arrivalWords\(sailing, formatDate, masterJob\?\.masterJob\) : ""/);
  });

  it("the sailing's header takes the board's counts from the sailing's own read, and asks for no customer notices to count them again (Owl Council 2, S2, L6)", () => {
    const page = source("CoLoadingSailingPage.tsx");
    expect(page).toMatch(/sailingPageAttention\(sailing, box, screeningForMarks\(screening, screeningFailed\), businessToday\(\), /);
    expect(page).not.toMatch(/useSailingNotices|notToldOf|shortShippedOf/);
  });

  it("a box that could not be read is said, on the sailing's header and wherever shipments are put or moved", () => {
    const page = source("CoLoadingSailingPage.tsx");
    expect(page).toMatch(/sailing && \(box \|\| boxFailed\)/);
    expect(page).toMatch(/\{!box && boxFailed && \([\s\S]{0,200}The box could not be read/);
    expect(source("WaitingShipments.tsx")).toMatch(/putFillWords\(box, boxFailed, /);
    expect(source("MoveShipmentModal.tsx")).toMatch(/moveFillWords\(targetBox, targetFailed, /);
    // The shipment's own cargo while the box it is in is not read: never 0.
    expect(chip()).toMatch(/moveFillWords\(boxThere, boxThereFailed, moveTo, movedCargo\(boxNow \? [^\n]+ : ownCargo\)\)/);
    // An empty list whose refresh failed is not "no agent booking waits".
    expect(source("AgentBookingsCard.tsx")).toMatch(/!made && !asked && !several && !refusing\) return refreshFailed \? <RefreshFailed /);
  });

  it("a link's notes are said wherever shipments are put on a sailing", () => {
    for (const [name, file] of [["WaitingShipments", source("WaitingShipments.tsx")], ["ShipmentSailingChip", chip()]] as const)
      expect(file, name).toMatch(/const \{ notes, filled, differs \} = await link\.mutateAsync\([^\n]+\);\s+(setReason\(""\);\s+)?message\.success\([^\n]+\);\s+for \(const note of notes \?\? \[\]\) message\.warning\(note\);/);
  });

  it("every write that changes a Master Job's shipments reads the Master Jobs again, where they stand too (afterShipmentSailingWrite)", () => {
    for (const name of ["useSailingStage", "useLinkToSailing", "useDecideAgentBooking", "useSailingMasterJob"]) expect(hook(name), name).toMatch(/afterShipmentSailingWrite\(qc\)/);
    expect(hook("useSailingShipmentLinks")).toMatch(/const settleAll = \(\) => afterShipmentSailingWrite\(qc\)/);
    expect(hook("useSailingShipmentFacts")).toMatch(/invalidateMasterJobViews\(qc, "none"\)/);
  });

  it("Inland weight says a text that is no one number, and Save waits", () => {
    const modal = source("InlandWeightSection.tsx");
    expect(modal).toMatch(/onInput=\{setTyped\}/);
    expect(modal).toMatch(/const unread = notOneNumber\(typed\);\s+const problem = unread \? /);
    expect(modal).toMatch(/canSave=\{kg !== shown && problem === null\}/);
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
  const hooks = hooksSource();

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
    expect(readFileSync(join(__dirname, "../../../components/HandoverNoteCard.tsx"), "utf8")).toMatch(/useUnsavedGuard\(noteUnsaved\(editor, stored\), "handover-note"\)/);
    expect(source("CoLoadingSailingPage.tsx")).toMatch(/if \(\(key === tab && !inside\) \|\| \(key !== tab && !confirmLeave\(\)\)\) return;/);
  });

  it("a Short-shipped mark refused over a Master Job the page did not know of reads it again and asks", () => {
    // The dialog stays open with the refusal, and asks about the Master Job once it is read.
    expect(source("SailingShipmentsTab.tsx")).toMatch(/await refetchMasterJob\(\);\s*throw err;/);
    const masterJob = hooks.slice(hooks.indexOf("export function useSailingMasterJob"));
    expect(masterJob.slice(0, masterJob.indexOf("const settle"))).toMatch(/refetchOnWindowFocus: true/);
  });

  it("Linked shipments shows no mark while the box is not read, a way to try again, and that the room is not known", () => {
    const tab = source("SailingShipmentsTab.tsx");
    expect(tab).toMatch(/\{!part \|\| !part\.counted \? \(/);
    expect(tab).toMatch(/\{!box && boxFailed && /);
    expect(tab).toMatch(/onClick=\{\(\) => void refetchBox\(\)\}/);
    expect(tab).toMatch(/\[tooManyWords\(selected\.length\), cutoff, roomUnknownWords\(box, boxFailed\), warning, odd\]/);
  });

  it("marks a shipment that no longer matches the service, and warns of a customer told that it sailed", () => {
    expect(source("SailingShipmentsTab.tsx")).toMatch(/notThisServiceWords\(s, \{ serviceName, mode: serviceMode, direction: serviceDirection \}\)/);
    expect(source("RemoveFromSailingModal.tsx")).toMatch(/sailedToldWords\(notices, shipmentIds, noticesFailed\)/);
  });
});

// The low faults of that run in the dialogs, the board and the cards: each screen's call of the helper its fix lives in.
describe("the low faults of the system-31 run: dialogs, board and cards", () => {
  const tellCustomer = readFileSync(join(__dirname, "../../../components/TellCustomerModal.tsx"), "utf8");

  it("a dialog with something typed asks before it closes, and does not close while it saves (CO31-0184, 0186, 0794, 0970, 0986, 2739)", () => {
    for (const file of ["NewServiceModal.tsx", "CreateSailingModal.tsx"]) {
      expect(source(file), file).toMatch(/useAskToDiscard\(\{ saving, unsaved: [^}]+, onClose: close \}\)/);
      expect(source(file), file).toMatch(/onCancel=\{ask\.close\}/);
      expect(source(file), file).toMatch(/<Button onClick=\{ask\.close\} disabled=\{saving\}>/);
    }
    const edit = source("EditSailingModal.tsx");
    expect(edit).toMatch(/useAskToDiscard\(\{ saving: busy, unsaved, onClose \}\)/);
    expect(edit).toMatch(/onClose=\{ask\.close\}/);
    expect(tellCustomer).toMatch(/useAskToDiscard\(\{ saving: tellCustomer\.isPending, unsaved: typed \|\| !!note\.trim\(\), onClose \}\)/);
    expect(tellCustomer).toMatch(/onClose=\{ask\.close\}/);
  });

  it("a day typed in part counts as typed: the dialog asks before it closes, and a list read again does not empty it", () => {
    const [create, edit] = [source("CreateSailingModal.tsx"), source("EditSailingModal.tsx")];
    expect(create).toMatch(/const typed = isEdited\(edited\) \|\| !!cutoffProblem \|\| !!docsProblem \|\| !!departureProblem;/);
    expect(create).toMatch(/unsaved: typed,/);
    expect(create).toMatch(/if \(open && !saving && !typed\) fillIn\(\);/);
    expect(edit).toMatch(/const unsaved = !same \|\| !!cutoffProblem \|\| !!docsProblem \|\| !!departureProblem;/);
    expect(edit).toMatch(/maskClosable=\{!unsaved\}/);
    // Esc pressed in the field itself never leaves it first.
    expect(source("SailingDayInput.tsx")).toMatch(/e\.key !== "Escape" \|\| half \|\| !e\.currentTarget\.validity\.badInput\) return;\s+e\.stopPropagation\(\);\s+onHalf\(true\);/);
  });

  it("Tell the customer asks before another kind or language writes over a typed message (CO31-2739)", () => {
    expect(tellCustomer).toMatch(/const pickKind = [^\n]+startAfresh\(\(\) => setKind\(next\)\)/);
    expect(tellCustomer).toMatch(/const pickLanguage = [^\n]+startAfresh\(\(\) => setLanguage\(next\)\)/);
    expect(tellCustomer).toMatch(/if \(!typed\) return go\(\);\s+modal\.confirm\(/);
  });

  it("Link shipments does not close while it links (CO31-1515)", () => {
    const tab = source("SailingShipmentsTab.tsx");
    expect(tab).toMatch(/onCancel=\{\(\) => !linking && close\(\)\}/);
    expect(tab).toMatch(/<Button onClick=\{close\} disabled=\{linking\}>/);
  });

  it("Create new sailing reads the sailings again, warns of one made twice and says when they are not read (CO31-0810, 0955, 0985)", () => {
    const list = source("CoLoadingSailings.tsx");
    expect(list).toMatch(/setCreating\(true\);[\s\S]{0,200}void refetch\(\);/);
    expect(list).toMatch(/listState=\{isLoading \? "reading" : isLoadingError \? "failed" : null\}/);
    const modal = source("CreateSailingModal.tsx");
    expect(modal).toMatch(/sameSailingWords\(form, sailings, businessToday\(\)\), weekMismatchWords\(form\.vessel, form\.departureDate\)/);
    // One column on a phone (CO31-0974).
    expect(modal).not.toMatch(/"grid grid-cols-2/);
  });

  it("Edit sailing sends the containers it knew to have box costs, and refuses a day to come for one that left (CO31-0997, 0647)", () => {
    const edit = source("EditSailingModal.tsx");
    expect(edit).toMatch(/expected: \{ \.\.\.shown, costedContainers: costed \}/);
    expect(edit).toMatch(/notYet !== null \|\| remove\.isPending/);
  });

  it("a tile marks a box without costs for managers, as the board does (CO31-0610)", () => {
    expect(source("CoLoadingOverview.tsx")).toMatch(/today, isManager && profit \? profit\.boxCostsSet : undefined\)/);
    expect(source("SailingsBoard.tsx")).toMatch(/\(id\) => \(isManager \? profits\.get\(id\)\?\.boxCostsSet : undefined\)/);
  });

  it("the service's shipments are the kind its box takes, asked so and held to it (CO31-0878)", () => {
    const grid = source("CoLoadingServiceShipments.tsx");
    expect(grid).toMatch(/boxMode: serviceMode, boxDirection: serviceDirection \}/);
    expect(grid).toMatch(/!oddInBox\(serviceMode, s, serviceDirection\)/);
    const shipments = readFileSync(join(__dirname, "../../../hooks/useShipments.ts"), "utf8");
    expect(shipments).toMatch(/boxMode \?\? "",\s+boxDirection \?\? "",\s+\],/);
    expect(shipments).toMatch(/shipmentList\(\{[^}]+boxMode, boxDirection/);
  });

  it("the cards say margin, status and customers told as the rest of the app does (CO31-0578, 0633, 1014)", () => {
    expect(source("ServiceTrendCard.tsx")).toMatch(/\{marginWords\(s\.marginPct\)\}/);
    expect(source("WaitingShipments.tsx")).toMatch(/\{statusLabel\(s\.status\)\}<\/span>/);
    expect(source("ServiceMonthsCard.tsx")).not.toMatch(/Customers told/);
  });

  it("Who fills the box is read again on coming back, and a refused link reads the sailings again (CO31-0693, 1016)", () => {
    expect(hook("useServiceFillers")).toMatch(/staleTime: 0, refetchOnWindowFocus: true/);
    expect(hook("useLinkToSailing")).toMatch(/onError: settle/);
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

  it("a PDF made without the font files says so in its download message, the schedule's as the load list's", () => {
    const tab = source("SailingShipmentsTab.tsx");
    expect(tab.match(/withFont = await downloadLoadListPdf\(/g)).toHaveLength(2);
    expect(tab).toMatch(/message\.warning\(`\$\{done\}\. \$\{NO_FONT_WORDS\}`\)/);
    const schedule = source("ScheduleModal.tsx");
    expect(schedule).toMatch(/const withFont = await downloadSchedulePdf\([\s\S]+NO_FONT_WORDS[\s\S]+\} catch \{\s+message\.error\("The schedule's PDF could not be made/);
  });

  it("a copy to shipments that wrote nothing is no success", () => {
    expect(source("SailingShipmentsTab.tsx")).toMatch(/result\.copied === 0\) message\.warning\(copyResultWords\(result\)\)/);
  });

  it("Tell the customer speaks of the message only by e-mail, when it names the dates of a roll not to be told", () => {
    const modal = readFileSync(join(__dirname, "../../../components/TellCustomerModal.tsx"), "utf8");
    expect(modal).toMatch(/\$\{channel === "email" \? "Not in the message" : "Not to be told"\}, as \$\{leftOutText\}/);
  });

  it("a shipment that leaves the sailing behind a dialog about the ticked ones is named, and none left disables it", () => {
    const tab = source("SailingShipmentsTab.tsx");
    expect(tab).toMatch(/const bulkLeft = bulk && !bulkBusy \? leftMeanwhileWords\(bulkOpened, linked\) : null/);
    expect(tab.match(/leftMeanwhile=\{bulkLeft\}/g)).toHaveLength(2);
    expect(tab).not.toMatch(/onClick=\{\(\) => setBulk\("/);
    expect(source("RemoveFromSailingModal.tsx")).toMatch(/disabled=\{noneLeft\}/);
    expect(source("MoveShipmentModal.tsx")).toMatch(/disabled=\{others\.length === 0 \|\| noneLeft\}/);
  });

  it("the ticked ones are marked without the cancelled, and unticked once marked", () => {
    const tab = source("SailingShipmentsTab.tsx");
    expect(tab).toMatch(/const \{ ids, leftOut \} = markTargets\(ticked, linked\)/);
    expect(tab).toMatch(/if \(bulk\) setTicked\(\[\]\)/);
    expect(tab).toMatch(/statusBeforeDeparture\(s\.status\) && loadStateOf\(partOf\.get\(s\.id\)\) !== "short_shipped"/);
  });

  it("a list that could not be read is said, never shown as empty", () => {
    expect(source("SailingShipmentsTab.tsx")).toMatch(/\{removedFailed && \(/);
    expect(source("MoveShipmentModal.tsx")).toMatch(/\{unread \? \(/);
  });

  it("the sailing and what was taken off it are read again on coming back, and a removal's reason goes in the body", () => {
    const hooks = hooksSource();
    for (const hook of ["useCoLoadingSailing", "useSailingRemoved"]) {
      const from = hooks.indexOf(`export function ${hook}(`);
      expect(hooks.slice(from, hooks.indexOf("\n}\n", from)), hook).toMatch(/staleTime: 0,\s+refetchOnWindowFocus: true/);
    }
    expect(hooks).not.toMatch(/coLoadingSailingUnlinkShipment\(/);
  });

  it("a closed service offers no schedule to send", () => {
    const page = source("CoLoadingServicePage.tsx");
    expect(page).toMatch(/\{!service\.closedAt && \(\s+<button type="button" onClick=\{\(\) => setScheduleOpen\(true\)\}/);
    expect(page).toMatch(/<ScheduleModal open=\{scheduleOpen && !service\.closedAt\}/);
  });

  it("a refused Record as told reads the customers to tell again, and a failed refresh keeps them", () => {
    const hooks = hooksSource();
    const notices = hooks.slice(hooks.indexOf("export function useSailingNotices"), hooks.indexOf("export type MasterJobPick"));
    expect(notices).toMatch(/onError: \(\) => qc\.invalidateQueries\(\{ queryKey: key \}\)/);
    expect(notices).toMatch(/isError: query\.isLoadingError/);
  });

  it("a customer told the same already is told again only on a second click, on the sailing's card and in Tell the customer (no. 192)", () => {
    const card = source("CustomersToldCard.tsx");
    expect(card).toMatch(/if \(toldAgain && !asked\) return setAsked\(true\);/);
    expect(card).toMatch(/seen: seenOf\(rows, ticked\)/);
    const modal = readFileSync(join(__dirname, "../../../components/TellCustomerModal.tsx"), "utf8");
    expect(modal).toMatch(/seenTold: toldAlready\?\.id \?\? ""/);
    expect(modal).toMatch(/\{toldAlready \? "Record again" : "Mark as told"\}/);
    // Sailed on a sailing that has not left is explained, and cannot be marked (no. 188).
    expect(modal).toMatch(/disabled=\{!!missingDate \|\| !!notSailed\}/);
  });

  it("two clicks on Record at once record a screening once", () => {
    const modal = readFileSync(join(__dirname, "../../customers/_components/RecordScreeningModal.tsx"), "utf8");
    expect(modal).toMatch(/if \(sending\.current\) return;\s+sending\.current = true;/);
    expect(modal).toMatch(/finally \{\s+sending\.current = false;/);
  });
});

describe("the history, and the costs checked after a move (owner's decisions, 29 Dec 2026)", () => {
  it("the service's page and the settings show who changed what", () => {
    expect(source("CoLoadingServicePage.tsx")).toMatch(/<ChangeHistory serviceId=\{service\.id\} \/>/);
    expect(source("CoLoadingSettingsModal.tsx")).toMatch(/<ChangeHistory serviceId=\{null\} \/>/);
  });

  it("Costs checked is sent for the date the note names, and the record is read again even when refused", () => {
    expect(source("EarningsTab.tsx")).toMatch(/confirmChecked\(moved\.to \|\| null\)/);
    const hooks = hooksSource();
    const from = hooks.indexOf("export function useSailingCostsChecked(");
    expect(hooks.slice(from, hooks.indexOf("\n}\n", from))).toMatch(/onSettled: \(\) => qc\.invalidateQueries/);
  });

  it("shows the handling agent one service at a time, and opens the booking form from Book cargo once (Council Outlay 18, H1-H3)", () => {
    const agent = (file: string) => readFileSync(join(__dirname, "../agent/_components", file), "utf8");
    expect(agent("AgentSailings.tsx")).toMatch(/!agent && takes && !agentRunsBoxes\(s\) \? \(\s*<Button[^\n]*agentSailingHref\(s\.id, agent, true\)/);
    expect(agent("AgentSailings.tsx").match(/s\.serviceId === service\.id/g)).toHaveLength(2);
    expect(agent("AgentSailingPage.tsx")).toMatch(/opened\.current\) return;\s+opened\.current = true;\s+router\.replace\([^\n]+\s+if \(isAgent && !fills && openForCargo\) openForm\(null\);/);
    // Two cards side by side with one key would be drawn double on every change of the page.
    const keys = [...agent("AgentHome.tsx").matchAll(/<Agent\w+ key=\{([^}]*\}?[^}]*)\}/g)].map((m) => m[1]);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
    // A box's own buttons stand above its meters (H6).
    expect(agent("AgentSailingPage.tsx").match(/<Meter kind="volume"/g)).toHaveLength(1);
    expect(agent("AgentSailingPage.tsx")).toMatch(/<AgentBoxWork [^>]*>\s*\{\(bar\) => inside\(box, data, bar\)\}/);
  });

  it("reminds the agent of what is ticked or of all that waits, hides it from an older API, and records only what the user says went (T4)", () => {
    const card = source("AgentQueueCard.tsx");
    expect(card).toMatch(/queue\.emailOn === undefined \? \[\] : \(withAgent\.length > 0 \? withAgent : shipments\)\.filter\(\(s\) => waitsFor\(s, today\) !== null\)/);
    const dialog = source("RemindAgentModal.tsx");
    expect(dialog.match(/void remind\(\)/g)).toHaveLength(1);
    expect(dialog).toMatch(/emailOn \? "Send" : "I sent it"/);
    expect(source("../agent/_components/AgentNews.tsx")).toMatch(/if \(news\.length === 0\) return mailChoice \|\| null;/);
  });

  it("writes every day of the agent portal in words, and says how long cargo stands with the agent on our side only (H7, H8)", () => {
    const dir = join(__dirname, "../agent/_components");
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".tsx"))) expect(readFileSync(join(dir, file), "utf8"), file).not.toMatch(/\bformatDate\b|\bage=/);
    expect(source("AgentQueueCard.tsx")).toMatch(/age=\{\(s\) => agentAge\(/);
    // A box still open past its date is marked, and not folded away with those that left.
    expect(source("CoLoadingSailings.tsx")).toMatch(/const \{ ahead, water, done \} = sailingGroups\(sailings, today\);/);
  });

  it("answers what the agent asks from long lists: searched, ticked, scrolled, and refused together with one reason", () => {
    for (const name of ["AgentQueueCard", "AgentBookingsCard", "AgentChangesCard", "AgentChargesCard", "AgentPapersCard"]) {
      const card = source(`${name}.tsx`);
      expect(card, name).toMatch(/className=\{REQUEST_LIST\}/);
      expect(card, name).toMatch(/<RequestTools list=/);
      expect(card, name).toMatch(/<RefuseModal items=/);
      // The reason has one field, with the usual ones to pick.
      expect(card, name).not.toMatch(/Why it is refused/);
    }
    // What is said once for all is never a cancellation, nor a charge for a box: those have their own question.
    expect(source("AgentChangesCard.tsx")).toMatch(/list\.ticked\.filter\(\(c\) => c\.kind !== "cancel" && noAcceptWhy\(c, isManager\) === null\)/);
    expect(source("AgentChargesCard.tsx")).toMatch(/list\.ticked\.filter\(\(c\) => c\.shipmentId\)/);
    // A sailing that left with a booking still to answer is not folded away.
    expect(readFileSync(join(__dirname, "../_lib/servicePage.ts"), "utf8")).toMatch(/stageBehind\(s, today\) \|\| !!s\.agentBookings/);
  });

  it("the agent's forms ask before typed work is lost, and one word is used for each answer", () => {
    const dir = join(__dirname, "../agent/_components");
    const agent = (name: string) => readFileSync(join(dir, name), "utf8");
    for (const form of ["AgentBookingModal", "AskChangeModal", "AgentChargeModal", "AgentFileModal", "BoxDetailsModal", "ReceivedModal", "HoldModal", "PickBoxModal", "ProposeBoxModal", "CorrectionModal", "AgentBoxWork"]) {
      expect(agent(`${form}.tsx`), form).toMatch(/useAskToDiscard\(\{/);
      expect(agent(`${form}.tsx`), form).toMatch(/<FormFooter\s/);
    }
    // Taking something back is asked, sent and answered in one place.
    for (const list of ["AgentQueue", "AgentCharges", "AgentChanges", "AgentFilesCard", "AgentSailingPage"]) expect(agent(`${list}.tsx`), list).toMatch(/\{\.\.\.back\.dialog\}/);
    // We accept or refuse, and what is not answered waits for our answer.
    const said = [...readdirSync(dir).filter((f) => f.endsWith(".tsx")).map(agent), ...["agentFiles", "agentChange", "agentMoney", "agentPortal"].map((f) => source(`../_lib/${f}.ts`))].join("\n");
    expect(said).not.toMatch(/"Waiting for us"|"Waiting for our check"|text: "Confirmed"|Book new cargo|once we approve/);
    // On a phone: a part of the queue at a time, thumb-sized fields and ticks, the words in reach on every page.
    expect(source("QueueTable.tsx")).toMatch(/shipments\.slice\(0, cards\)/);
    expect(agent("AgentFrame.tsx")).toMatch(/<ConfigProvider componentSize=\{narrow \? "large" : undefined\}/);
    expect(agent("AgentSailingPage.tsx")).toMatch(/<AgentWords \/>/);
    // The bar at the bottom covers nothing: the end of the page can be scrolled above it.
    expect(source("PhoneCards.tsx")).toMatch(/<div data-phone-bar className="fixed/);
    expect(agent("AgentFrame.tsx")).toMatch(/has-\[\[data-phone-bar\]\]:pb-/);
    expect(agent("AgentMoneyCard.tsx")).toMatch(/note=\{isAgent && <ChargeFromHome /);
  });
});

describe("the morning view (Council Outlay 19, step 3)", () => {
  it("does nothing with a shipment that a filter hides: a ticked one stays shown, and what a new filter leaves out is unticked", () => {
    const tab = source("SailingShipmentsTab.tsx");
    expect(tab).toMatch(/inOrder\.filter\(\(s\) => matches\(s, inside, search\) \|\| ticked\.includes\(s\.id\)\)/);
    expect(tab).toMatch(/setTicked\(\(prev\) => prev\.filter\(\(id\) => linked\.some\(\(s\) => s\.id === id && matches\(s, by, query\)\)\)\)/);
    expect(tab).toMatch(/setTicked\(e\.target\.checked \? shipments\.map/);
    // The load list and the manifest stay those of the whole box.
    expect(tab).toMatch(/loadListOf\(sailing, serviceLabel, linked, box\.rows/);
  });

  it("puts no button in a tile, which is a link itself", () => {
    expect(source("CoLoadingOverview.tsx")).not.toMatch(/onMissing/);
    expect(source("SailingsBoard.tsx").match(/onMissing=/g)).toHaveLength(1);
  });

  // Found in the browser (Council Outlay 19, step 10): the plan of a box showed a floor account the office's whole menu, and
  // the service's list did not say that a container was over its own limit.
  it("shows a floor account its box's loading plan with no office menu, and a container over its own limit on the service's list", () => {
    expect(readFileSync(join(__dirname, "../../AppShell.tsx"), "utf8")).toMatch(/isAgentAccount\(user\) \|\| isWarehouseHand\(user\) \|\| FULL_SCREEN_PATHS/);
    expect(source("CoLoadingSailings.tsx")).toContain("<AttentionChips flags={sailingListAttention(s, today)} />");
  });
});
