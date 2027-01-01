import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { REST_NOTE_MAX as SERVER_NOTE_MAX, restProblem } from "../../../../../api/services/shipments/lib/coLoadingRest";
import { CANCEL_REASON_MAX as SERVER_REASON_MAX } from "../../../../../api/services/shipments/lib/coLoadingCancel";
import { cleanDue, DUE_DAYS_MAX as SERVER_DAYS_MAX, dueWords } from "../../../../../api/services/shipments/lib/coLoadingChecklistDue";
import { sailingAttention, waterAttention, type AttentionSailing } from "./attention";
import { containerMeterWords, fillOfBox, fillWords, isContainerOver, nonStackableWords, notInContainersWords, pooledWords, removedReasonWords, type BoxMeter, type BoxUtilization } from "./boxUtilization";
import { CANCEL_REASON_MAX, cancelDoneWords, cancelMissing, mayCancel } from "./cancelSailing";
import { DUE_CHOICES, DUE_DAYS_MAX, dueAfterTyping, dueOnSailing, dueProblem, dueRows, dueToSend, withDueOf } from "./checklistDue";
import { REST_CHOICES, REST_NOTE_MAX, restComingWords, restLine, restMissing } from "./rest";

// Council Outlay 19, step 10: the box itself, in the screens' words.
const meter = (more: Partial<BoxMeter> = {}): BoxMeter => ({ used: 40, limit: 64.9, max: 76.4, pct: 61, free: 24.9, state: "room", ...more });
const container = (more: Partial<interfaces.ContainerFill> = {}): interfaces.ContainerFill => ({ containerNumber: "MSKU1", containerType: "40' HC", volume: meter(), weight: null, shipments: 2, partUnknown: [], ...more });
const over = container({ weight: meter({ used: 27000, limit: 26200, max: 28400, pct: 103, free: -800, state: "over" }) });
const capacity = { containers: 2 } as NonNullable<BoxUtilization["capacity"]>;

describe("the meters", () => {
  it("say a second figure only with non-stackable cargo (W8)", () => {
    expect([nonStackableWords(meter()), nonStackableWords(meter({ nonStackable: { cbm: 52.6, pct: 81 } }))]).toEqual(["", "81% with non-stackable cargo"]);
  });

  it("say what they are of when there are several containers, and each container's own state (W5)", () => {
    const per = { containers: [container(), over], notPlaced: [] };
    expect([pooledWords({ capacity: { ...capacity, containers: 1 } }), pooledWords({ capacity }), pooledWords({ capacity, perContainer: per }), pooledWords({ capacity: null })]).toEqual(["", "pooled over 2 containers", "all 2 containers together", ""]);
    expect([isContainerOver(container()), isContainerOver(over)]).toEqual([false, true]);
    expect([containerMeterWords("volume", meter()), containerMeterWords("weight", over.weight!), containerMeterWords("volume", meter({ free: 0 }))]).toEqual(["room for 24.9 cbm", "over by 800 kg", "full"]);
    expect(notInContainersWords({ containers: [container({ partUnknown: ["CZ2"] }), container({ partUnknown: ["CZ2"] })], notPlaced: ["CZ3"] })).toBe("In no container on the Master Job yet: CZ3. In several containers with no part given for each, so their figures are not complete: CZ2.");
    expect(notInContainersWords(per)).toBe("");
    const fill = fillOfBox({ capacity, volume: meter(), weight: null, fullPct: 61, totals: { shipments: 4 }, missing: { weight: 0, volume: 0 }, rows: [], perContainer: per } as unknown as BoxUtilization);
    expect(fill.containersOver).toBe(1);
    expect(fillWords(fill)).toContain("1 container over a limit of its own");
  });
});

describe("the rest of a shipment loaded in part (W4)", () => {
  const open: interfaces.RestOfShipment = { colli: 4, decision: null, note: "", byName: "", at: null };
  it("asks until it is said, and says it then", () => {
    expect(restLine(open)).toEqual({ open: true, text: "4 colli left: where did they go?" });
    expect(restLine({ ...open, sailingGone: true }).text).toBe("4 colli left: their sailing is gone, say again");
    expect(restLine({ ...open, decision: "sailing", sailing: { id: "s", name: "WEEK 52" }, note: "by truck" })).toEqual({ open: false, text: "4 colli on WEEK 52: by truck" });
    expect(restLine({ ...open, decision: "not_coming" }).text).toBe("4 colli not coming");
    expect(restComingWords({ shipmentId: "x", jobNumber: "CZ1", colli: 4, fromSailingId: "s", from: "WEEK 51" } as interfaces.RestComing)).toBe("4 colli of CZ1 from WEEK 51");
  });

  it("is held back exactly where the server refuses it", () => {
    expect(REST_NOTE_MAX).toBe(SERVER_NOTE_MAX);
    for (const { value } of REST_CHOICES) for (const to of [null, "s2"]) for (const note of ["", "by air"]) expect(restMissing({ decision: value, to, note }) === null, `${value} ${to} ${note}`).toBe(restProblem(value, to ?? undefined, note) === null);
    expect(restMissing({ decision: null, to: null, note: "" })).toBe("Say where the rest went.");
  });
});

describe("the checklist's due days (K13)", () => {
  const steps = ["VGM sent", "Seal"];
  const vgm = { step: "VGM sent", days: 2, side: "before", from: "cutoff" };
  it("are one row per step, and only those with days are sent - as the server takes them", () => {
    expect(dueRows(steps, [vgm])).toEqual([vgm, { step: "Seal", days: null, side: "before", from: "cutoff" }]);
    const typed = withDueOf([vgm], { step: "Seal", days: 0, side: "after", from: "eta" });
    expect(dueToSend(steps, typed)).toEqual([vgm, { step: "Seal", days: 0, side: "before", from: "eta" }]);
    expect(cleanDue(steps, dueToSend(steps, typed))).toEqual({ due: dueToSend(steps, typed) });
    expect(DUE_DAYS_MAX).toBe(SERVER_DAYS_MAX);
    for (const c of DUE_CHOICES) expect(`2 ${c.label}`).toBe(dueWords({ days: 2, side: c.value.split(":")[0]!, from: c.value.split(":")[1]! }));
  });

  it("go with a step renamed in its place, and not with one put in or taken out", () => {
    expect(dueAfterTyping(steps, ["VGM sent off", "Seal"], [vgm])).toEqual([{ ...vgm, step: "VGM sent off" }]);
    expect(dueAfterTyping(steps, ["Seal", "VGM sent"], [vgm])).toEqual([vgm]);
    expect(dueAfterTyping(steps, ["New", ...steps], [vgm])).toEqual([vgm]);
    expect(dueToSend(["Seal"], dueAfterTyping(steps, ["Seal"], [vgm]))).toEqual([]);
  });

  it("say what is wrong before they are sent, and when a step is due on a sailing", () => {
    expect(dueProblem(steps, [vgm])).toBeNull();
    for (const days of [1.5, -1, 61]) expect(dueProblem(steps, [{ ...vgm, days }]), String(days)).toMatch(/^VGM sent: give the days/);
    expect(dueOnSailing({ words: "2 days before cut-off", day: "2027-01-08" })).toBe("due 08.01.2027 · 2 days before cut-off");
    expect(dueOnSailing({ words: "3 days before ETA", day: null })).toBe("3 days before ETA (that day is not known yet)");
  });
});

describe("the marks of a sailing", () => {
  const TODAY = "2027-01-04";
  const sailing = (more: Partial<AttentionSailing> = {}) => ({ stage: "open", cutoffDate: "2027-01-20", departureDate: "2027-01-25", fill: null, ...more }) as AttentionSailing;
  const marks = (s: AttentionSailing) => sailingAttention(s, TODAY).map((f) => [f.key, f.tone, f.text]);
  it("name an overdue step, colli left behind and a container over its own limit, all amber", () => {
    expect(marks(sailing({ checklist: { overdue: ["VGM sent"] }, restOpen: 4, fill: { volume: null, weight: null, fullPct: 60, shipments: 3, missing: 0, containersOver: 1 } }))).toEqual([["container-over", "amber", "1 container over its own limit"], ["overdue", "amber", "Overdue: VGM sent"], ["rest", "amber", "4 colli left: say where"]]);
    expect(marks(sailing({ checklist: { overdue: ["a", "b"] }, restOpen: 0 }))).toEqual([["overdue", "amber", "2 checklist steps overdue"]]);
    expect(marks(sailing({ checklist: { overdue: [] } }))).toEqual([]);
  });

  it("stay on a sailing that left", () => {
    const left = sailing({ stage: "departed", departureDate: "2027-01-02", checklist: { overdue: ["Pre-alert"] }, restOpen: 4 });
    for (const flags of [waterAttention(left as never, TODAY), sailingAttention(left, TODAY)]) expect(flags.map((f) => f.key)).toEqual(expect.arrayContaining(["rest", "overdue"]));
  });
});

describe("cancelling a sailing (K14)", () => {
  it("is offered to managers before it has left, while its service is open", () => {
    const open = { closedAt: null };
    expect(mayCancel({ stage: "open" }, open, true)).toBe(true);
    expect([mayCancel({ stage: "open" }, open, false), mayCancel({ stage: "departed" }, open, true), mayCancel({ stage: "open" }, { closedAt: "2027-01-01" }, true), mayCancel({ stage: "open" }, null, true), mayCancel({ stage: "open", cancellation: {} }, open, true)]).toEqual([false, false, false, false, false]);
  });

  it("asks for a target and a reason, and says what it did", () => {
    expect(CANCEL_REASON_MAX).toBe(SERVER_REASON_MAX);
    expect(cancelMissing({ moves: true, to: null, reason: "x" })).toMatch(/Pick the sailing/);
    expect(cancelMissing({ moves: false, to: null, reason: " " })).toBe("Say why the sailing is cancelled.");
    expect(cancelMissing({ moves: true, to: "s", reason: "x" })).toBeNull();
    expect(cancelDoneWords("WEEK 51", { moved: 3, waiting: 1 }, "WEEK 52")).toBe("WEEK 51 cancelled: 3 shipments moved to WEEK 52, 1 shipment sent to the waiting list");
    expect(cancelDoneWords("WEEK 51", { moved: 0, waiting: 0 }, "")).toBe("WEEK 51 cancelled");
    expect(removedReasonWords({ reason: "cancelled", note: "Blank sailing" })).toBe("To the waiting list: the sailing was cancelled: Blank sailing");
  });
});
