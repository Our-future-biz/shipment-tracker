import { afterEach, describe, expect, it, vi } from "vitest";
import type { interfaces, lib } from "@/lib/api/client";
import { newDraftLine, type DraftLine } from "./cargoForm";
import { cargoDiffers } from "./cargoTools";
import {
  alreadyInPlan,
  carryDraft,
  forgetCarriedDraft,
  linkAfterSave,
  newerVersionStep,
  openingDraft,
  pdfJobName,
  planDraftOf,
  quoteReferenceTyped,
  quoteTakesNoContainers,
  rememberedUnit,
  rememberUnit,
  sailingOptions,
  shipmentLines,
  shipmentLookup,
  shipmentWithJobNumber,
  unfinishedJobWords,
} from "./plannerScreen";

const plan = (more: Partial<interfaces.LoadingPlanItem> = {}): interfaces.LoadingPlanItem => ({
  id: "p1",
  name: "Machines",
  linkKind: "shipment",
  linkId: "s1",
  linkRef: "CZLCL00000053",
  lines: [],
  nominated: null,
  createdBy: "eva@firma.cz",
  updatedBy: "eva@firma.cz",
  createdAt: "2026-11-20T08:00:00.000Z",
  updatedAt: "2026-11-20T08:00:00.000Z",
  linkGone: false,
  ...more,
});

describe("the unit sizes are typed in", () => {
  afterEach(() => vi.unstubAllGlobals());
  const storage = (stored: string | null, fails = false) => ({
    localStorage: {
      getItem: () => {
        if (fails) throw new Error("blocked");
        return stored;
      },
      setItem: () => {
        if (fails) throw new Error("blocked");
      },
    },
  });

  it("is the one remembered, or mm", () => {
    vi.stubGlobal("window", storage("cm"));
    expect(rememberedUnit()).toBe("cm");
    vi.stubGlobal("window", storage("inch"));
    expect(rememberedUnit()).toBe("mm");
    vi.stubGlobal("window", storage(null));
    expect(rememberedUnit()).toBe("mm");
  });

  it("falls back to mm where the browser keeps nothing, and is then simply not remembered", () => {
    vi.stubGlobal("window", storage("m", true));
    expect(rememberedUnit()).toBe("mm");
    expect(() => rememberUnit("m")).not.toThrow();
  });
});

describe("a plan saved", () => {
  const sent = { kind: "shipment" as const, id: "s1", ref: "CZ00000053" };

  it("names its job as the server calls it now", () => {
    expect(linkAfterSave(sent, plan())).toEqual({ kind: "shipment", id: "s1", ref: "CZLCL00000053" });
  });

  it("keeps a link changed while the save was on its way", () => {
    // Unlinked meanwhile: the plan stays unlinked, still to be saved.
    expect(linkAfterSave(null, plan())).toBeNull();
    // Linked to another job meanwhile.
    const other = { kind: "quote" as const, id: "q9", ref: "QCZ00000012" };
    expect(linkAfterSave(other, plan())).toBe(other);
    expect(linkAfterSave({ ...sent, id: "s2" }, plan())).toEqual({ ...sent, id: "s2" });
    // Linked while a plan without a link was being saved.
    expect(linkAfterSave(sent, plan({ linkKind: null, linkId: null, linkRef: "" }))).toBe(sent);
  });
});

describe("a newer version of the plan", () => {
  const opened = plan();
  const later = plan({ updatedAt: "2026-11-20T09:30:00.000Z", updatedBy: "jan@firma.cz" });

  it("is taken over at once while nothing is unsaved, and offered while something is", () => {
    expect(newerVersionStep(later, opened, false)).toBe("adopt");
    expect(newerVersionStep(later, opened, true)).toBe("offer");
  });

  it("is no news when it is the version on screen or an older one", () => {
    expect(newerVersionStep(opened, opened, true)).toBeNull();
    expect(newerVersionStep(opened, later, false)).toBeNull();
    expect(newerVersionStep(null, opened, false)).toBeNull();
    expect(newerVersionStep(later, null, false)).toBeNull();
  });

  it("the same version still tells that its job was deleted or renamed since (LP30-0440, LP30-0448)", () => {
    expect(newerVersionStep(plan({ linkGone: true }), opened, false)).toBe("link");
    expect(newerVersionStep(plan({ linkRef: "CZFCL00000053" }), opened, true)).toBe("link");
    expect(newerVersionStep(plan(), opened, true)).toBeNull();
    // An older copy tells nothing.
    expect(newerVersionStep(plan({ linkGone: true }), later, false)).toBeNull();
  });
});

describe("cargo read twice", () => {
  const read = (more: Partial<lib.CargoLineRead> = {}): lib.CargoLineRead => ({ name: "Case", lengthMm: 2500, widthMm: 1200, heightMm: 1800, weightKg: 950, colli: 2, stackable: null, note: "", ...more });
  const have: DraftLine[] = [{ ...newDraftLine("a"), name: " case ", lengthMm: 2500, widthMm: 1200, heightMm: 1800, weightKg: 950, colli: 2 }];

  it("is pointed out when its name and every figure are already in the plan", () => {
    expect(alreadyInPlan(read(), have)).toBe(true);
    expect(alreadyInPlan(read({ weightKg: 900 }), have)).toBe(false);
    expect(alreadyInPlan(read({ colli: 3 }), have)).toBe(false);
    expect(alreadyInPlan(read({ name: "Crate" }), have)).toBe(false);
    expect(alreadyInPlan(read(), [])).toBe(false);
  });

  it("is not pointed out while a figure is missing", () => {
    const unfinished: DraftLine[] = [{ ...have[0]!, weightKg: null }];
    expect(alreadyInPlan(read({ weightKg: null }), unfinished)).toBe(false);
  });
});

describe("the shipment a plan is linked to", () => {
  const id = "0b7c2e1a-1111-4111-8111-111111111111";
  const row = (more: Partial<interfaces.CargoDimensionLine> = {}): interfaces.CargoDimensionLine => ({
    pieces: "4",
    lengthCm: "120",
    widthCm: "80",
    heightCm: "100",
    weightPerPcKg: "400",
    packageType: "Pallet",
    stackable: "",
    ...more,
  });
  let n = 0;
  const newId = () => `id-${++n}`;

  it("is looked up by its id, or by the job number typed", () => {
    expect(shipmentLookup(id)).toEqual({ id });
    expect(shipmentLookup(" CZ00000053 ")).toEqual({ jobNumber: "CZ00000053" });
  });

  it("is the one the search found under that number, whatever letters it carries now", () => {
    const found = [{ id: "a", jobNumber: "CZLCL00000530" }, { id: "b", jobNumber: "CZLCL00000053" }, { id: "c", jobNumber: null }];
    expect(shipmentWithJobNumber(found, "CZ00000053")?.id).toBe("b");
    expect(shipmentWithJobNumber(found, "CZ00000054")).toBeUndefined();
  });

  it("gives its own Dimensions rows, or else the ones booked with its quote", () => {
    const own = [row()];
    const booked = [row({ packageType: "Crate", pieces: "1" })];
    expect(shipmentLines({ cargoDimensions: own, bookedDimensions: booked }, newId).map((l) => l.name)).toEqual(["Pallet"]);
    expect(shipmentLines({ cargoDimensions: [], bookedDimensions: booked }, newId).map((l) => l.name)).toEqual(["Crate"]);
    expect(shipmentLines({ cargoDimensions: null, bookedDimensions: booked }, newId).map((l) => l.name)).toEqual(["Crate"]);
    // Own rows with nothing in them count as none.
    expect(shipmentLines({ cargoDimensions: [row({ pieces: "", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "", packageType: "" })], bookedDimensions: booked }, newId)).toHaveLength(1);
    expect(shipmentLines({ cargoDimensions: null, bookedDimensions: [] }, newId)).toEqual([]);
  });

  it("is all dangerous goods when the shipment is marked so, whichever rows it gives", () => {
    const marks = (dangerous: string | null | undefined, own = [row()]) => shipmentLines({ cargoDimensions: own, bookedDimensions: [row()], dangerous }, newId).map((l) => l.dg ?? false);
    expect(marks("Yes")).toEqual([true]);
    expect(marks(" yes ", [])).toEqual([true]);
    for (const none of ["No", "", null, undefined]) expect(marks(none)).toEqual([false]);
  });

  it("does not differ from a plan saved before the mark came with it", () => {
    const rows = { cargoDimensions: [row()], bookedDimensions: [] };
    expect(cargoDiffers(shipmentLines(rows, newId), shipmentLines({ ...rows, dangerous: "Yes" }, newId))).toBe(false);
  });
});

describe("what was typed while a plan was first being saved (LP30-0114, LP30-0186)", () => {
  afterEach(() => forgetCarriedDraft());
  const typed = { ...planDraftOf(plan()), note: "typed late" };

  it("opens with the plan's own page, and only once", () => {
    carryDraft(plan(), typed);
    expect(openingDraft(plan()).note).toBe("typed late");
    forgetCarriedDraft();
    expect(openingDraft(plan()).note).toBe("");
  });

  it("goes to no other plan, nor to a later version of this one", () => {
    carryDraft(plan(), typed);
    expect(openingDraft(plan({ id: "p2" })).note).toBe("");
    expect(openingDraft(plan({ updatedAt: "2026-11-20T09:30:00.000Z" })).note).toBe("");
  });
});

describe("a box plan whose shipment's number changed its letters", () => {
  it("shows the number of today, and nothing else changes (LP30-2596)", () => {
    const line = (id: string, name: string, group?: string) => ({ id, name, lengthMm: 1200, widthMm: 800, heightMm: 1000, weightKg: 400, colli: 2, canTurn: true, stackable: true, ...(group ? { group } : {}) });
    const sailing = { sailingId: "x", serviceId: "y", reference: "WEEK 51", containerType: "40' HC", containerCount: 1, shipments: [{ shipmentId: "s", jobNumber: "CZFCL00000013", lines: [], totalsOnly: false }] };
    const saved = plan({ linkKind: "sailing", linkId: "x", lines: [line("a", "CZLCL00000013 · Pallet", "CZLCL00000013"), line("b", "My own name", "CZLCL00000013"), line("c", "CZLCL00000014 · Case", "CZLCL00000014"), line("d", "Loose")], jobCargo: { sailing } });
    expect(planDraftOf(saved).lines.map((l) => [l.name, l.group])).toEqual([["CZFCL00000013 · Pallet", "CZFCL00000013"], ["My own name", "CZFCL00000013"], ["CZLCL00000014 · Case", "CZLCL00000014"], ["Loose", undefined]]);
  });
});

describe("the job a plan is made for, in words", () => {
  it("keeps the letters of its name and speaks of one line as one (LP30-0341, LP30-2633)", () => {
    const whole = { ...newDraftLine("a"), lengthMm: 1000, widthMm: 1000, heightMm: 1000, weightKg: 100, colli: 1 };
    const noColli = { ...whole, colli: null };
    const bare = { ...noColli, lengthMm: null, weightKg: null };
    // Only what is missing is asked for.
    expect(unfinishedJobWords([whole, noColli], "shipment", "CZ00000124")).toBe("1 of 2 cargo lines of shipment CZ00000124 has no colli yet. Fill in what is missing to plan it.");
    expect(unfinishedJobWords([whole, noColli, bare, bare], "quote", "QCZLCL20261109001")).toMatch(/^3 of 4 cargo lines of quote QCZLCL20261109001 have no sizes, weight or colli yet/);
  });

  it("is named once on the PDF of a plan called after it (LP30-2095)", () => {
    const link = { kind: "shipment" as const, id: "s1", ref: "CZ00000124" };
    expect(pdfJobName("Shipment CZ00000124", link)).toBe("");
    expect(pdfJobName("Machines", link)).toBe("Shipment CZ00000124");
    expect(pdfJobName("Machines", null)).toBe("");
  });
});

describe("a quote", () => {
  it("is found by its reference in small letters too (LP30-0384)", () => {
    expect(quoteReferenceTyped(" qczlcl20261109001 ")).toBe("QCZLCL20261109001");
  });

  it("is offered no containers when its letters or the server say it takes none (LP30-2340)", () => {
    expect(quoteTakesNoContainers("QCZLCL20261109001")).toBe(true);
    expect(quoteTakesNoContainers("QCZFCL20261109001")).toBe(false);
    expect(quoteTakesNoContainers("QCZFCL20261109001", false)).toBe(true);
    expect(quoteTakesNoContainers("QCZFCL20261109001", true)).toBe(false);
  });
});

describe("the sailings a plan can be linked to (LP30-2625)", () => {
  it("are those still to come and those on the water, by what people know them by", () => {
    const sailing = (id: string, vessel: string, voyage: string) =>
      ({ id, vessel, voyage, serviceLabel: "Import from Shanghai", pol: "Shanghai", pod: "Hamburg", containerCount: 1, containerType: "40' HC" }) as interfaces.CoLoadingBoardSailing;
    expect(sailingOptions({ sailings: [sailing("a", "WEEK 51", "")], onTheWater: [sailing("b", "EVER GIVEN", "012W")] })).toEqual([
      { value: "a", label: "WEEK 51 · Import from Shanghai · Shanghai → Hamburg · 1 × 40' HC" },
      { value: "b", label: "EVER GIVEN 012W · Import from Shanghai · Shanghai → Hamburg · 1 × 40' HC" },
    ]);
    expect(sailingOptions(null)).toEqual([]);
  });
});
