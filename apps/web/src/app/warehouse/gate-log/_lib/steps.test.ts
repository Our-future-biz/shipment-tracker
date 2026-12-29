import { describe, expect, it } from "vitest";
import { TERMS } from "../../_lib/glossary";
import {
  CUSTOMS_FROM_SHIPMENT,
  HELD_BY_CUSTOMS_STEP,
  MIN_REASON,
  QUEUEABLE_STAMPS,
  RECEIPT_FIRST,
  REWEIGH_FIRST,
  cargoLeg,
  containerHoldsRelease,
  customsFromShipment,
  gateSteps,
  isLooseImport,
  leavesByRelease,
  isQueueableStamp,
  jobCancelled,
  pinCheckMessage,
  reasonReady,
  receiptMissing,
  tallyFirst,
  tallyMissing,
  releaseTruckWarning,
  releaseConfirmText,
  stampConfirmText,
  stampPrecheck,
  stuffedHoldsGateOut,
  typedDateReceiptHint,
  voidBlocked,
  voidsGateOutToo,
  waitingGates,
  writesBack,
  notArrived,
} from "./steps";

type M = Parameters<typeof gateSteps>[0];
const T = "2026-10-14T08:00:00.000Z";
const base = (over: Partial<M> = {}): M => ({
  visit: "příjem",
  status: "Expected",
  armed: false,
  releaseGates: [],
  gateIn: null,
  gateOut: null,
  impRelease: null,
  expDraft: null,
  expReceipt: null,
  events: [],
  ...over,
});
const brief = (m: M) => gateSteps(m).map((s) => `${s.label}:${s.state}`);

describe("gateSteps", () => {
  it("orders inbound steps, one next, the rest later", () => {
    expect(brief(base())).toEqual(["Gate-in:next", "Draft receipt:later", "Receipt:later", "Gate-out:later"]);
    const s = gateSteps(base({ gateIn: T, events: [{ kind: "gateIn", label: "Gate-in", at: T, by: "Eva" }] }));
    expect(s[0]).toMatchObject({ state: "done", at: T, by: "Eva" });
    expect(s[1]!.state).toBe("next");
    expect(s[2]).toMatchObject({ state: "later", reason: "Stamp Draft receipt first" });
  });

  it("orders outbound steps and blocks WH release until the release gates are clear", () => {
    const m = base({
      visit: "výdej",
      gateIn: T,
      loadInDate: "2026-10-14",
      releaseGates: [
        { g: "Customs", s: "Pending", note: "" },
        { g: "Charges", s: "OK", note: "" },
        { g: "Empty return planned", s: "Pending", note: "" },
      ],
    });
    expect(brief(m)).toEqual([`${TERMS.gateInTruck}:done`, "WH release:blocked", "Gate-out:later"]);
    expect(gateSteps(m)[1]!.reason).toBe("Release gates blocked — waiting for: Customs");
    expect(brief({ ...m, armed: true })).toEqual([`${TERMS.gateInTruck}:done`, "WH release:next", "Gate-out:later"]);
  });

  it("an overridden position still blocked waits only for Customs, not the lines the override cleared (mock council S10-3)", () => {
    const m = base({
      visit: "výdej",
      gateIn: T,
      loadInDate: "2026-10-14",
      overridden: true,
      releaseGates: [
        { g: "B/L / release order", s: "Pending", note: "" },
        { g: "Customs", s: "Pending", note: "" },
        { g: "Charges", s: "Blocked", note: "" },
      ],
    });
    expect(gateSteps(m)[1]).toMatchObject({ state: "blocked", reason: HELD_BY_CUSTOMS_STEP });
    expect(HELD_BY_CUSTOMS_STEP).toMatch(/waiting for: Customs \(/);
    // The phone's readiness list names only Customs too.
    expect(waitingGates(m)).toEqual(["Customs"]);
    expect(waitingGates({ ...m, overridden: false })).toEqual(["B/L / release order", "Customs", "Charges"]);
    expect(brief({ ...m, armed: true })).toEqual([`${TERMS.gateInTruck}:done`, "WH release:next", "Gate-out:later"]);
    // Customs OK (cleared, or transit cargo with an MRN): an overridden position held for anything
    // else is not said to be held by Customs (review of S10-3).
    const customsOk = m.releaseGates.map((x) => (x.g === "Customs" ? { ...x, s: "OK" as const } : x));
    expect(gateSteps({ ...m, releaseGates: customsOk })[1]!.reason).not.toBe(HELD_BY_CUSTOMS_STEP);
    // Refused: the refusal says why, not Customs.
    expect(gateSteps({ ...m, status: "Refused" })[1]!.reason).toMatch(/^Refused/);
  });

  it("takes the outbound gate-out from the WH release", () => {
    const m = base({
      visit: "výdej",
      armed: true,
      gateIn: T,
      impRelease: T,
      gateOut: T,
      events: [{ kind: "impRelease", label: "WH release", at: T, by: "Jan" }],
    });
    const out = gateSteps(m)[2]!;
    expect(out).toMatchObject({ state: "done", by: "Jan", note: "Stamped with WH release" });
  });

  it("blocks every open step on a refused movement", () => {
    const s = gateSteps(base({ status: "Refused", gateIn: T }));
    expect(s.map((x) => x.state)).toEqual(["done", "blocked", "blocked", "blocked"]);
    expect(s[1]!.reason).toBe("Refused — see Release gates");
  });

  it("keeps stamps of the other direction as legacy steps", () => {
    const s = gateSteps(base({ impRelease: T }));
    expect(s.at(-1)).toMatchObject({ kind: "impRelease", legacy: true, state: "done" });
    const o = gateSteps(base({ visit: "výdej", expDraft: T }));
    expect(o.filter((x) => x.legacy).map((x) => x.kind)).toEqual(["expDraft"]);
  });

  it("uses the latest event of the kind for who stamped", () => {
    const s = gateSteps(
      base({
        gateIn: T,
        events: [
          { kind: "gateIn", label: "Gate-in", at: T, by: "Old" },
          { kind: "gateIn", label: "Gate-in", at: T, by: "New" },
        ],
      }),
    );
    expect(s[0]!.by).toBe("New");
  });
});

describe("pinCheckMessage", () => {
  it("says match, tries left, locked or no PIN", () => {
    expect(pinCheckMessage("match", 0)).toEqual({ tone: "g", text: "Match — Pick-up PIN verified is OK" });
    expect(pinCheckMessage("no_match", 1).text).toBe("No match — 2 tries left");
    expect(pinCheckMessage("no_match", 2).text).toBe("No match — 1 try left");
    expect(pinCheckMessage("locked", 3)).toMatchObject({ tone: "r", text: expect.stringMatching(/^Locked after 3 wrong tries — ask operations for a new PIN/) });
    expect(pinCheckMessage("no_pin", 0).text).toMatch(/^No pick-up PIN yet/);
  });
});

describe("voidBlocked", () => {
  it("voids later steps first", () => {
    const m = base({ gateIn: T, expDraft: T, expReceipt: T });
    expect(voidBlocked(m, "gateIn")).toBe("Void the Receipt and the Draft receipt first");
    expect(voidBlocked(m, "expDraft")).toBe("Void the Receipt first");
    expect(voidBlocked(m, "expReceipt")).toBeNull();
    expect(voidBlocked(base({ gateIn: T, expDraft: T }), "expDraft")).toBeNull();
    expect(voidBlocked(base({ gateIn: T, impRelease: T, gateOut: T }), "gateIn")).toBe("Void the WH release first");
    expect(voidBlocked(base({ gateIn: T, gateOut: T }), "gateIn")).toBe("Void the Gate-out first");
    expect(voidBlocked(base({ gateIn: T }), "gateIn")).toBeNull();
    expect(voidBlocked(base(), "gateOut")).toBe("Not stamped");
  });

  it("keeps a released record's gate-out and release consistent", () => {
    // A gate-out stamped with the WH release goes only with it.
    expect(voidBlocked(base({ impRelease: T, gateOut: T }), "gateOut")).toBe("The Gate-out was stamped with the WH release — void the WH release instead");
    // An outgoing gate-out stamped on its own is voided before its release.
    const later = "2026-10-14T09:00:00.000Z";
    expect(voidBlocked({ ...base({ impRelease: T, gateOut: later }), visit: "výdej" }, "impRelease")).toBe("Void the Gate-out first");
    expect(voidBlocked({ ...base({ impRelease: T, gateOut: later }), visit: "výdej" }, "gateOut")).toBeNull();
    expect(voidBlocked({ ...base({ impRelease: T, gateOut: T }), visit: "výdej" }, "impRelease")).toBeNull();
  });

  it("takes the gate-out stamped with the WH release along", () => {
    expect(voidsGateOutToo(base({ impRelease: T, gateOut: T }), "impRelease")).toBe(true);
    expect(voidsGateOutToo(base({ impRelease: T, gateOut: "2026-10-14T09:00:00.000Z" }), "impRelease")).toBe(false);
    expect(voidsGateOutToo(base({ impRelease: T, gateOut: T }), "gateOut")).toBe(false);
  });
});

describe("stamp confirmation (gate job and floor mode)", () => {
  const inbound = { visit: "příjem", gateIn: null, impRelease: null, gateRef: "WCZ2026000001" };
  const outbound = { ...inbound, visit: "výdej" };
  it("says what the stamp writes to the shipment: received date inbound only, released date on the release", () => {
    expect(writesBack(inbound, "gateIn")).toBe("received date");
    expect(writesBack(inbound, "expDraft")).toBe("received date");
    expect(writesBack({ ...inbound, gateIn: T }, "expDraft")).toBeNull();
    expect(writesBack(outbound, "gateIn")).toBeNull();
    expect(writesBack(outbound, "impRelease")).toBe("released date and plate");
    expect(writesBack(inbound, "gateOut")).toBeNull();
  });
  it("words the confirmation as the gate job always did", () => {
    expect(stampConfirmText(inbound, "gateIn", "Gate-in")).toBe(
      "Stamp the Gate-in on WCZ2026000001? Only a manager can void the stamp afterwards. It sets the linked shipment's received date (if any).",
    );
    expect(stampConfirmText({ ...inbound, gateIn: T }, "expReceipt", "Receipt")).toBe("Stamp the Receipt on WCZ2026000001? Only a manager can void the stamp afterwards.");
    // The WH release says the same on the computer and the phone (WC-0582).
    expect(releaseConfirmText(inbound, "WH release")).toMatch(/ Who takes the cargo is kept on the record with the release\.$/);
  });
  it("warns in the WH release confirmation when the outgoing truck has no plate or driver (W9)", () => {
    const leg = (plate: string, driver: string) => [{ leg: "OUT" as const, company: "", plate, driver, phone: "", gateTime: "" }];
    expect(releaseTruckWarning({ ...outbound, transportLegs: leg("1AB 2345", "Jan Novak") })).toBe("");
    expect(releaseTruckWarning({ ...outbound, transportLegs: leg("", "") })).toBe("The outgoing truck has no plate and no driver's name yet — check the truck before you release.");
    expect(releaseTruckWarning({ ...outbound, transportLegs: leg("", "Jan Novak") })).toMatch(/has no plate yet/);
    expect(releaseTruckWarning({ ...outbound, transportLegs: [], plate: "1AB 2345", driver: "" })).toMatch(/has no driver's name yet/);
    // Domestic cargo leaves on its OUT leg only — never the grid's plate of the truck that brought it.
    expect(releaseTruckWarning({ ...inbound, handling: "Domestic", transportLegs: [], plate: "1AB 2345", driver: "Jan" })).toMatch(/no plate and no driver/);
    expect(stampConfirmText({ ...outbound, transportLegs: leg("", "") }, "impRelease", "WH release")).toBe(
      "Stamp the WH release on WCZ2026000001? Only a manager can void the stamp afterwards. It sets the linked shipment's released date and plate (if any). The outgoing truck has no plate and no driver's name yet — check the truck before you release.",
    );
    expect(stampConfirmText({ ...outbound, transportLegs: leg("", "") }, "gateIn", TERMS.gateInTruck)).not.toMatch(/outgoing truck/);
  });
  it("answers an already stamped step or an outbound gate-out with information, not a confirmation", () => {
    expect(stampPrecheck(inbound, "gateIn", "Gate-in", T, () => "14 Oct 10:00")).toBe("Gate-in was already stamped 14 Oct 10:00");
    expect(stampPrecheck(outbound, "gateOut", "Gate-out", null, String)).toMatch(/leaves through WH release/);
    expect(stampPrecheck(inbound, "gateOut", "Gate-out", null, String)).toBeNull();
  });
  it("queues offline every stamp but the WH release and the outbound gate-out it stamps", () => {
    expect([...QUEUEABLE_STAMPS]).toEqual(["gateIn", "expDraft", "expReceipt", "gateOut"]);
    expect(isQueueableStamp(inbound, "gateOut")).toBe(true);
    expect(isQueueableStamp(outbound, "gateIn")).toBe(true);
    expect(isQueueableStamp(outbound, "impRelease")).toBe(false);
    expect(isQueueableStamp(outbound, "gateOut")).toBe(false);
  });
});

describe("re-weigh and the container hold the steps", () => {
  const container = (over: Record<string, unknown> = {}) =>
    ({
      id: "c1",
      number: "MSKU1234565",
      equipment: "40' HC",
      direction: "Loading",
      kind: "export",
      status: "Stuffing",
      seal: "",
      gateInAt: T,
      gateOutAt: null,
      stuffedAt: null,
      stuffedBy: "",
      tallyOutcome: "",
      tallyPieces: null,
      tallyCondition: "",
      tallyLocation: "",
      tickedAt: null,
      tickedBy: "",
      tallyRequired: false,
      ...over,
    }) as NonNullable<M["container"]>;
  const reweigh = { id: "r", movementId: "m", weighedKg: 1200, declaredKg: 1180, declaredSource: "shipment", variancePct: 0.0169, flagged: false, weighedBy: "Eva", weighedAt: T, fileIds: [], note: "", createdAt: T };

  it("blocks the receipt of LCL cargo until it is re-weighed", () => {
    const lcl = base({ gateIn: T, expDraft: T, needsReweigh: true, reweigh: null });
    const receipt = gateSteps(lcl).find((s) => s.kind === "expReceipt")!;
    expect(receipt).toMatchObject({ state: "blocked", reason: REWEIGH_FIRST, needs: "reweigh" });
    expect(gateSteps({ ...lcl, reweigh }).find((s) => s.kind === "expReceipt")!.state).toBe("next");
    // FCL cargo is not re-weighed here.
    expect(gateSteps(base({ gateIn: T, expDraft: T, needsReweigh: false })).find((s) => s.kind === "expReceipt")!.state).toBe("next");
  });

  it("keeps stuffed inbound cargo off the WH release: it leaves with its container", () => {
    expect(containerHoldsRelease({ visit: "příjem", container: container({ stuffedAt: T }) })?.reason).toMatch(/leaves with the container's gate-out/);
    expect(containerHoldsRelease({ visit: "příjem", container: container() })).toBeNull();
    expect(containerHoldsRelease({ visit: "příjem", leftAt: T, container: container({ stuffedAt: T }) })?.reason).toMatch(/Left the warehouse in container MSKU1234565/);
  });

  it("holds the WH release of an import house until it is ticked off at the tally", () => {
    const house = container({ direction: "Unloading", kind: "import", tallyRequired: true });
    const out = base({ visit: "výdej", gateIn: T, armed: true, container: house });
    const release = gateSteps(out).find((s) => s.kind === "impRelease")!;
    expect(release).toMatchObject({ state: "blocked", needs: "tally" });
    expect(release.reason).toMatch(/tick this house off at the stripping tally of container MSKU1234565/);
    expect(gateSteps({ ...out, container: { ...house, tallyOutcome: "received" } }).find((s) => s.kind === "impRelease")!.state).toBe("next");
    // An old one-position container (linked by the migration) keeps the received date typed by hand.
    expect(gateSteps({ ...out, container: { ...house, tallyRequired: false } }).find((s) => s.kind === "impRelease")!.state).toBe("next");
  });
});

// Three handlings, three step bars: inbound (Export), outbound (Import) and Domestic (Trucking's
// LTL through our hub: the gate-in is the receipt, no draft receipt / receipt / re-weigh).
describe("gateSteps by handling", () => {
  const clear = [{ g: "Charges", s: "OK" as const, note: "" }];

  it("Export (inbound): Gate-in → Draft receipt → Receipt → Gate-out", () => {
    expect(brief(base({ handling: "Export" }))).toEqual(["Gate-in:next", "Draft receipt:later", "Receipt:later", "Gate-out:later"]);
  });

  it("Import (outbound): Pick-up truck in → WH release → Gate-out", () => {
    expect(brief(base({ handling: "Import", visit: "výdej", loadInDate: "2026-10-14" }))).toEqual([`${TERMS.gateInTruck}:next`, "WH release:later", "Gate-out:later"]);
  });

  // Q19 (User Council, 20 Nov): loose import cargo is received by its receipt before the truck that collects it.
  it("Import with no container: the truck stamp and the WH release wait for the receipt", () => {
    const loose = base({ handling: "Import", visit: "výdej", container: null, loadInDate: "" });
    expect(receiptMissing(loose)).toBe(true);
    expect(brief(loose)).toEqual([`${TERMS.gateInTruck}:blocked`, "WH release:later", "Gate-out:later"]);
    expect(gateSteps(loose)[0]).toMatchObject({ reason: RECEIPT_FIRST, needs: "receipt" });
    // LCL cargo is re-weighed first.
    expect(gateSteps({ ...loose, needsReweigh: true, reweigh: null })[0]).toMatchObject({ reason: REWEIGH_FIRST, needs: "reweigh" });
    // Received by the receipt, or by the typed date: the truck is next.
    expect(brief({ ...loose, receivedAt: T })[0]).toBe(`${TERMS.gateInTruck}:next`);
    expect(brief({ ...loose, loadInDate: "2026-10-14" })[0]).toBe(`${TERMS.gateInTruck}:next`);
    // A truck stamped before the rule: the WH release waits for the receipt.
    const gated = gateSteps({ ...loose, gateIn: T, armed: true });
    expect(gated[1]).toMatchObject({ kind: "impRelease", state: "blocked", needs: "receipt" });
    // Released cargo and inbound cargo have no receipt to wait for.
    expect(receiptMissing({ ...loose, impRelease: T })).toBe(false);
    expect(receiptMissing({ ...loose, visit: "příjem" })).toBe(false);
  });

  // Review of step 7: import cargo that comes in a container has no loose-cargo receipt, even
  // without a container house here (Import FCL → FCL stripping, a container number, the yard).
  it("Import in a container (FCL / container number / yard) is not loose cargo: no receipt wait", () => {
    const loose = base({ handling: "Import", visit: "výdej", container: null, loadInDate: "", operationType: "LCL consolidation", containerNumber: "" });
    expect(isLooseImport(loose)).toBe(true);
    for (const over of [{ operationType: "FCL stripping" }, { operationType: "Container yard storage" }, { operationType: "FCL transload (cross-stuff)" }, { containerNumber: "MSKU6119027" }]) {
      expect(isLooseImport({ ...loose, ...over })).toBe(false);
      expect(receiptMissing({ ...loose, ...over })).toBe(false);
      expect(brief({ ...loose, ...over })[0]).toBe(`${TERMS.gateInTruck}:next`);
    }
    expect(isLooseImport({ ...loose, containerNumber: "  " })).toBe(true);
  });

  // Owl Council 2, W1: a consol box's house carries the box's number, and the number alone is no receipt.
  it("Import with a container number but no receipt: the truck may come in, the WH release waits", () => {
    const house = base({ handling: "Import", visit: "výdej", container: null, loadInDate: "", operationType: "LCL consolidation", containerNumber: "MSKU6119027" });
    expect(tallyMissing(house)).toBe(true);
    expect(brief(house)[0]).toBe(`${TERMS.gateInTruck}:next`);
    const gated = gateSteps({ ...house, gateIn: T, armed: true });
    expect(gated[1]).toMatchObject({ kind: "impRelease", state: "blocked", reason: tallyFirst("MSKU6119027") });
    // Received by a tally tick or the typed date: the release is next.
    expect(gateSteps({ ...house, gateIn: T, armed: true, receivedAt: T })[1]).toMatchObject({ kind: "impRelease", state: "next" });
    expect(gateSteps({ ...house, gateIn: T, armed: true, loadInDate: "2026-10-14" })[1]).toMatchObject({ kind: "impRelease", state: "next" });
    // A full container and the yard are not counted piece by piece.
    for (const over of [{ operationType: "FCL stripping" }, { operationType: "Container yard storage" }, { containerNumber: "" }, { impRelease: T }, { visit: "příjem" }]) {
      expect(tallyMissing({ ...house, ...over }), JSON.stringify(over)).toBe(false);
    }
  });

  // A Trucking pick-up run bringing the cargo in on the IN leg: its gate-in is the cargo arriving.
  it("Import brought in by a pick-up run: plain Gate-in, not waiting for the receipt; the WH release still does", () => {
    const run = [{ leg: "IN" as const, company: "", plate: "", driver: "", phone: "", gateTime: "", source: { kind: "trucking", tripRef: "LCZ1", tripKind: "PICKUP_RUN" } }];
    const loose = base({ handling: "Import", visit: "výdej", container: null, loadInDate: "", transportLegs: run as M["transportLegs"] });
    expect(brief(loose)).toEqual(["Gate-in:next", "WH release:later", "Gate-out:later"]);
    expect(gateSteps({ ...loose, gateIn: T, armed: true })[1]).toMatchObject({ kind: "impRelease", state: "blocked", needs: "receipt" });
    expect(gateSteps(loose)[1]).toMatchObject({ state: "later", reason: "Stamp Gate-in first" });
  });

  it("the phone's receipt entry says the count keeps a typed day (today or earlier)", () => {
    expect(typedDateReceiptHint("2026-11-18", "2026-11-20")).toMatch(/keeps that date/);
    expect(typedDateReceiptHint("2026-11-20", "2026-11-20")).toMatch(/keeps that date/);
    expect(typedDateReceiptHint("2026-11-22", "2026-11-20")).toMatch(/sets today/);
  });

  it("Domestic: Gate-in → WH release → Gate-out stamped with the release, never a receipt or re-weigh", () => {
    const dom = base({ handling: "Domestic", needsReweigh: true, reweigh: null });
    expect(brief(dom)).toEqual(["Gate-in:next", "WH release:later", "Gate-out:later"]);
    const arrived = { ...dom, gateIn: T, status: "In Warehouse", releaseGates: clear };
    expect(brief(arrived)).toEqual(["Gate-in:done", "WH release:blocked", "Gate-out:later"]);
    expect(brief({ ...arrived, armed: true })).toEqual(["Gate-in:done", "WH release:next", "Gate-out:later"]);
    const gone = gateSteps({ ...arrived, armed: true, impRelease: T, gateOut: T, events: [{ kind: "impRelease", label: "WH release", at: T, by: "Jan" }] });
    expect(gone.map((s) => s.state)).toEqual(["done", "done", "done"]);
    expect(gone[2]).toMatchObject({ by: "Jan", note: "Stamped with WH release" });
    // A receipt stamped before Domestic had its own flow is kept, greyed out.
    expect(gateSteps({ ...arrived, expDraft: T }).at(-1)).toMatchObject({ kind: "expDraft", legacy: true, note: "Not a Domestic step — kept from before" });
  });

  it("Domestic in the stamp checks: gate-out and receipts point to the right step; the gate-out never waits in the phone queue", () => {
    const m = { visit: "příjem", handling: "Domestic", gateIn: T, impRelease: null };
    expect(stampPrecheck(m, "gateOut", "Gate-out", null, (x) => x)).toMatch(/Domestic cargo leaves through WH release/);
    expect(stampPrecheck(m, "expDraft", "Draft receipt", null, (x) => x)).toMatch(/its Gate-in is the receipt/);
    expect(isQueueableStamp(m, "gateOut")).toBe(false);
    expect(isQueueableStamp(m, "gateIn")).toBe(true);
    expect(isQueueableStamp({ visit: "příjem", handling: "Export" }, "gateOut")).toBe(true);
    expect(writesBack(m, "impRelease")).toBe("released date and plate");
  });

  it("Domestic leaves through the WH release on its OUT leg once it has arrived", () => {
    expect(leavesByRelease({ visit: "příjem", handling: "Domestic" })).toBe(true);
    expect(leavesByRelease({ visit: "příjem", handling: "Export" })).toBe(false);
    expect(leavesByRelease({ visit: "výdej" })).toBe(true);
    expect(cargoLeg({ visit: "příjem", handling: "Domestic", gateIn: null })).toBe("IN");
    expect(cargoLeg({ visit: "příjem", handling: "Domestic", gateIn: T })).toBe("OUT");
    expect(cargoLeg({ visit: "příjem", handling: "Export", gateIn: T })).toBe("IN");
    expect(cargoLeg({ visit: "výdej", gateIn: null })).toBe("OUT");
  });
});

// Review of the step 7 fixes.
describe("what the job's screens let a person type", () => {
  it("a linked record's customs status follows its shipment (Q18 (b)); a record of its own or a Domestic one is typed", () => {
    expect(customsFromShipment({ shipmentId: "s-1", handling: "Import" })).toBe(true);
    expect(customsFromShipment({ shipmentId: "s-1", handling: "Export" })).toBe(true);
    expect(customsFromShipment({ shipmentId: "s-1", handling: "Domestic" })).toBe(false);
    expect(customsFromShipment({ shipmentId: null, handling: "Import" })).toBe(false);
    expect(CUSTOMS_FROM_SHIPMENT).toMatch(/follows the shipment/);
  });

  it("a reason the server refuses (under 3 characters, blanks not counted) cannot be sent", () => {
    expect(MIN_REASON).toBe(3);
    expect(reasonReady("ok", MIN_REASON)).toBe(false);
    expect(reasonReady("  ok  ", MIN_REASON)).toBe(false);
    expect(reasonReady("typo", MIN_REASON)).toBe(true);
    // Without a minimum, anything but blanks.
    expect(reasonReady("x")).toBe(true);
    expect(reasonReady("   ")).toBe(false);
    expect(reasonReady("", 0)).toBe(false);
  });
});

describe("gate-out of a house stuffed in an export container", () => {
  const stuffed = { kind: "export", number: "MSCU4440004", stuffedAt: T } as NonNullable<M["container"]>;
  it("is blocked, not asked for and not queued offline, as the server refuses it", () => {
    const m = base({ gateIn: T, expDraft: T, expReceipt: T, container: stuffed });
    expect(gateSteps(m).find((s) => s.kind === "gateOut")).toMatchObject({ state: "blocked", needs: "container" });
    expect(stampPrecheck(m, "gateOut", "Gate-out", null, String)).toMatch(/leaves with the container/);
    expect(isQueueableStamp(m, "gateOut")).toBe(false);
  });
  it("leaves a house not stuffed alone", () => {
    expect(stuffedHoldsGateOut({ container: { ...stuffed, stuffedAt: null } })).toBeNull();
    expect(stuffedHoldsGateOut({})).toBeNull();
  });
});

describe("cargo that has not arrived (its release cannot be asked for)", () => {
  type M = Parameters<typeof notArrived>[0];
  const at = "2026-12-17T08:00:00Z";
  const out = { visit: "výdej", impRelease: null, container: null, containerNumber: "", operationType: "LCL consolidation", receivedAt: null, loadInDate: "", gateIn: null } as unknown as M;
  const house = (over: object) => ({ ...out, containerNumber: "MSKU6119027", container: { tallyRequired: true, gateInAt: null, ...over } }) as unknown as M;
  it("holds loose import cargo until its receipt, its typed date or the pick-up run bringing it", () => {
    expect(notArrived(out)).toBe(true);
    expect(notArrived({ ...out, receivedAt: at })).toBe(false);
    expect(notArrived({ ...out, loadInDate: "2026-12-16" })).toBe(false);
    expect(notArrived({ ...out, gateIn: at })).toBe(false);
  });
  it("holds a house until its container is at the gate, and one with only a container number until it is received", () => {
    expect(notArrived(house({}))).toBe(true);
    expect(notArrived(house({ gateInAt: at }))).toBe(false);
    expect(notArrived({ ...out, containerNumber: "MSKU6119027" })).toBe(true);
  });
  it("never holds FCL cargo, which has no arrival of its own here", () => {
    expect(notArrived({ ...out, operationType: "FCL stripping" })).toBe(false);
  });
  it("holds inbound cargo until its gate-in or receipt", () => {
    const inbound = { ...out, visit: "příjem" } as M;
    expect(notArrived(inbound)).toBe(true);
    expect(notArrived({ ...inbound, gateIn: at })).toBe(false);
    expect(notArrived({ ...inbound, expDraft: at })).toBe(false);
    expect(notArrived({ ...inbound, expReceipt: at })).toBe(false);
  });
});

describe("a job cancelled in Shipments", () => {
  it("is told while its cargo is here", () => {
    const releaseGates = [{ g: "Job not cancelled", s: "Blocked" }];
    const lifecycle = { steps: [{ stage: "arrived", done: true }, { stage: "received", done: true }] };
    expect(jobCancelled({ releaseGates, lifecycle })).toBe(true);
    // Never received: no cargo here to ask about (the release line holds it all the same).
    expect(jobCancelled({ releaseGates, lifecycle: { steps: [{ stage: "arrived", done: true }, { stage: "received", done: false }] } })).toBe(false);
    expect(jobCancelled({ releaseGates })).toBe(false);
    expect(jobCancelled({ releaseGates, lifecycle, impRelease: "2026-12-20T10:00:00.000Z" })).toBe(false);
    expect(jobCancelled({ releaseGates, lifecycle, leftAt: "2026-12-20T10:00:00.000Z" })).toBe(false);
    expect(jobCancelled({ lifecycle, releaseGates: [{ g: "Customs", s: "Pending" }] })).toBe(false);
  });
});
