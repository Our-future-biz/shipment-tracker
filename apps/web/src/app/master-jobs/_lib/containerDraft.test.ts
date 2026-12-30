import { describe, expect, it } from "vitest";
import type { MasterJobContainerLine } from "@/hooks/useMasterJobs";
import { afterSave, blankContainer, containersSave, containersSavedText, draftChanged, draftOf, rebaseDraft, type DraftContainer } from "./containerDraft";

const line = (containerNumber: string, sealNumber = "", shipmentIds: string[] = [], id?: string): MasterJobContainerLine => ({
  ...(id ? { id } : {}),
  containerNumber,
  sealNumber,
  type: "20' DC",
  shipmentIds,
});
const change = (rows: DraftContainer[], number: string, patch: Partial<MasterJobContainerLine>) =>
  rows.map((r) => (r.containerNumber === number ? { ...r, ...patch } : r));
const shown = (rows: DraftContainer[]) => rows.map((r) => `${r.containerNumber}|${r.sealNumber}|${r.shipmentIds.join("+")}`);

const A = "MSKU1234565";
const B = "TGHU7000036";
const C = "OOLU7000057";
const base = [line(A, "S1", ["a"], "1"), line(B, "S2", ["b"], "2")];

describe("whether the containers hold something unsaved", () => {
  it("is so for a change, a new row and a deleted one, not for an untouched new row", () => {
    const rows = draftOf(base);
    expect(draftChanged(rows, base)).toBe(false);
    expect(draftChanged([...rows, blankContainer()], base)).toBe(false);
    expect(draftChanged([...rows, { ...blankContainer(), containerNumber: "M" }], base)).toBe(true);
    expect(draftChanged(change(rows, A, { sealNumber: "S7" }), base)).toBe(true);
    expect(draftChanged(rows.slice(1), base)).toBe(true);
    // A saved row emptied is a change, not an untouched one.
    expect(draftChanged(change(rows, A, { containerNumber: "", sealNumber: "", type: "", shipmentIds: [] }), base)).toBe(true);
  });
});

describe("what a save sends", () => {
  it("names the containers the page started from and the numbers corrected, and leaves out untouched rows", () => {
    const rows = [...change(draftOf(base), A, { containerNumber: C, sealNumber: "S1 " }), blankContainer()];
    expect(containersSave(rows, base)).toEqual({
      containers: [line(C, "S1", ["a"], "1"), base[1]],
      expectedContainers: base,
      renamed: [{ from: A, to: C }],
    });
    expect(containersSave(draftOf(base), base)).not.toHaveProperty("renamed");
  });
});

describe("what is said once the containers are saved", () => {
  it("names the ones not copied, as no shipment is picked for them (SHP-3209)", () => {
    expect(containersSavedText([line(A, "", ["h1"])])).toBe("Containers saved and copied to the shipments");
    expect(containersSavedText([line(A), line(B)])).toBe(`Containers saved. Not copied: no shipment is picked for ${A}, ${B}`);
    expect(containersSavedText([line(A, "", ["h1"]), line(B)])).toBe(`Containers saved and copied to the shipments. Not copied: no shipment is picked for ${B}`);
    expect(containersSavedText([])).toBe("Containers saved");
  });

  // MJ31 fault 2: "copied to the shipments" was said of a container the shipment no longer has.
  it("names the ones deleted on their shipment, and says copied only while one got something", () => {
    const deleted = { containerNumber: A, shipmentId: "h1", jobNumber: "CZ1", removed: true, changes: [] };
    expect(containersSavedText([line(A, "", ["h1"])], [deleted])).toBe(`Containers saved. Not copied: ${A} was deleted on CZ1`);
    expect(containersSavedText([line(A, "", ["h1", "h2"])], [deleted])).toBe(`Containers saved and copied to the shipments. Not copied: ${A} was deleted on CZ1`);
    expect(containersSavedText([line(A, "", ["h1"]), line(B)], [deleted])).toBe(`Containers saved. Not copied: no shipment is picked for ${B}; ${A} was deleted on CZ1`);
    // Only another seal there: it was copied.
    expect(containersSavedText([line(A, "", ["h1"])], [{ ...deleted, removed: false }])).toBe("Containers saved and copied to the shipments");
  });
});

describe("the containers read again while somebody edits them", () => {
  // MJ30-1101: the connection came back, a colleague had saved another container.
  it("keep what was typed and take the colleague's other changes", () => {
    const mine = change(draftOf(base), A, { sealNumber: "S6" });
    const server = [line(A, "S1", ["a"], "11"), line(B, "S8", ["b"], "12"), line(C, "", ["c"], "13")];
    const { rows, lost } = rebaseDraft(mine, base, server);
    expect(shown(rows)).toEqual([`${A}|S6|a`, `${B}|S8|b`, `${C}||c`]);
    expect(lost).toEqual([]);
    expect(draftChanged(rows, server)).toBe(true);
    // The row keeps its key, and with it the cursor.
    expect(rows[0]!.key).toBe(mine[0]!.key);
  });

  // MJ30-1099, decision 1: the colleague's value is shown, the person decides.
  it("show the colleague's value where both changed the same one, and name what was typed", () => {
    const { rows, lost } = rebaseDraft(change(draftOf(base), A, { sealNumber: "S7" }), base, [line(A, "S-OPRAVA", ["a"], "11"), base[1]!]);
    expect(shown(rows)).toEqual([`${A}|S-OPRAVA|a`, `${B}|S2|b`]);
    expect(lost).toEqual([`${A}: Seal Number is now "S-OPRAVA", you had "S7"`]);
    expect(draftChanged(rows, [line(A, "S-OPRAVA", ["a"], "11"), base[1]!])).toBe(false);
  });

  it("join the shipments both assigned and took off", () => {
    const { rows, lost } = rebaseDraft(change(draftOf(base), A, { shipmentIds: ["c"] }), base, [line(A, "S1", ["a", "d"], "11"), base[1]!]);
    expect(rows[0]!.shipmentIds).toEqual(["d", "c"]);
    expect(lost).toEqual([]);
  });

  it("keep a container deleted here deleted, unless it was changed meanwhile", () => {
    const mine = draftOf(base).slice(1);
    expect(shown(rebaseDraft(mine, base, [line(A, "S1", ["a"], "11"), line(B, "S2", ["b"], "12")]).rows)).toEqual([`${B}|S2|b`]);
    const { rows, lost } = rebaseDraft(mine, base, [line(A, "S9", ["a"], "11"), line(B, "S2", ["b"], "12")]);
    expect(shown(rows)).toEqual([`${B}|S2|b`, `${A}|S9|a`]);
    expect(lost).toEqual([`${A} was changed, so it is back in the list`]);
  });

  it("drop a container a colleague deleted, and say so when it was being changed", () => {
    expect(rebaseDraft(draftOf(base), base, [base[1]!])).toMatchObject({ rows: [{ containerNumber: B }], lost: [] });
    expect(rebaseDraft(change(draftOf(base), A, { sealNumber: "S7" }), base, [base[1]!]).lost).toEqual([`${A} is no longer on the master job`]);
  });

  it("keep new rows, and make one of two added with the same number", () => {
    const mine = [...draftOf(base), { ...blankContainer(), containerNumber: C, sealNumber: "X" }, blankContainer()];
    const { rows } = rebaseDraft(mine, base, [...base, line(C, "", ["c"], "3")]);
    expect(shown(rows)).toEqual([`${A}|S1|a`, `${B}|S2|b`, `${C}|X|c`, "||"]);
  });
});

// MJ30-1044: typed while the save was on its way, gone with its answer.
describe("what is typed while the containers are being saved", () => {
  it("is still there, and still unsaved, once the save is answered", () => {
    const sent = [...change(draftOf(base), A, { sealNumber: "S8" }), { ...blankContainer(), containerNumber: C }];
    const save = containersSave(sent, base);
    const typed = [...change(change(sent, A, { sealNumber: "S9" }), C, { sealNumber: "X" }), { ...blankContainer(), containerNumber: "CMAU7000049" }];
    const saved = afterSave(typed, sent, save);
    // The server gives every container a new id.
    const server = save.containers.map((c, i) => ({ ...c, id: `new-${i}` }));
    const { rows, lost } = rebaseDraft(saved.rows, saved.base, server);
    expect(shown(rows)).toEqual([`${A}|S9|a`, `${B}|S2|b`, `${C}|X|`, "CMAU7000049||"]);
    expect(lost).toEqual([]);
    expect(draftChanged(rows, server)).toBe(true);
  });

  it("leaves nothing unsaved when nothing was typed, a corrected number included", () => {
    const sent = change(draftOf(base), A, { containerNumber: C });
    const save = containersSave(sent, base);
    const saved = afterSave(sent, sent, save);
    const server = save.containers.map((c, i) => ({ ...c, id: `new-${i}` }));
    const { rows, lost } = rebaseDraft(saved.rows, saved.base, server);
    expect(draftChanged(saved.rows, saved.base)).toBe(false);
    expect(draftChanged(rows, server)).toBe(false);
    expect(lost).toEqual([]);
  });
});
