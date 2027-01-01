import { describe, expect, it } from "vitest";
import {
  mostPressingScreening,
  nameKeyOf,
  screeningProof,
  sailingScreening,
  shipmentsScreening,
  shipmentsTyping,
  typedNameKeysOf,
  typedNameRefusal,
  typedNameScreening,
  type LastScreening,
  type ShipmentParties,
  type TypedScreening,
} from "../lib/coLoadingScreening";

// Test Council fix step 1, part 3: a screening the desk records for a party typed by hand (S2-Q3), the
// screening of each shipment where people decide (S2-Q2), a match never hidden when the Customer
// Database does not answer (S2-15), and a company renamed since its clear screening (S2-14).

const CANCELLED = "Cancelled Shipment";
const TODAY = "2026-11-26";
const ACME = "a0000000-0000-4000-8000-000000000001";
const shipment = (jobNumber: string, more: Partial<ShipmentParties> = {}): ShipmentParties => ({
  shipmentId: `id-${jobNumber}`,
  jobNumber,
  status: "Booked",
  customerId: ACME,
  customer: "Acme s.r.o.",
  shipperId: null,
  shipper: "Ningbo Tools Co., Ltd.",
  consigneeId: null,
  consignee: "",
  ...more,
});
const typed = (name: string, result: string, at = "2026-11-20T09:00:00Z", more: Partial<TypedScreening> = {}): TypedScreening => ({ nameKey: nameKeyOf(name), result, lists: "EU, UN, OFAC", note: "", by: "petra@ourfuture.biz", at, ...more });
const acme = (result = "clear", screenedAt: string | null = "2026-06-01T08:00:00Z"): Map<string, LastScreening> => new Map([[ACME, { id: ACME, companyName: "Acme s.r.o.", result, screenedAt }]]);
const shipper = (s: ReturnType<typeof sailingScreening>) => s.parties.find((p) => p.customerId === null)!;

describe("a Short-shipped shipment (owner's decision, 29 Dec 2026)", () => {
  it("is out of the box, so its parties are not counted in the sailing's screening; every other mark is", () => {
    const hit = { typed: [typed("Ningbo Tools Co., Ltd.", "match")] };
    expect(sailingScreening([shipment("CZLCL1", { ...hit, loadState: "short_shipped" })], acme(), TODAY, CANCELLED)).toMatchObject({ hits: 0, unscreened: 0, parties: [] });
    for (const loadState of ["booked", "in_hub", "loaded"]) expect(sailingScreening([shipment("CZLCL1", { ...hit, loadState })], acme(), TODAY, CANCELLED).hits).toBe(1);
  });
});

describe("a party typed by hand, screened on the sailing's card (S2-Q3)", () => {
  it("is not screened until the desk records a screening for it", () => {
    const screening = sailingScreening([shipment("CZLCL1")], acme(), TODAY, CANCELLED);
    expect(shipper(screening)).toMatchObject({ name: "Ningbo Tools Co., Ltd.", roles: ["Shipper"], state: "none", screenedAt: null, recorded: null });
    expect(screening).toMatchObject({ unscreened: 1, hits: 0 });
  });

  it("counts like a company's screening once recorded: clear for a year, then due again; a match is a hit", () => {
    const clear = sailingScreening([shipment("CZLCL1", { typed: [typed("Ningbo Tools Co., Ltd.", "clear", "2026-11-20T09:00:00Z", { note: "EU Sanctions Map" })] })], acme(), TODAY, CANCELLED);
    expect(shipper(clear)).toMatchObject({ state: "clear", screenedAt: "2026-11-20T09:00:00Z", recorded: { result: "clear", lists: "EU, UN, OFAC", note: "EU Sanctions Map", by: "petra@ourfuture.biz", at: "2026-11-20T09:00:00Z" } });
    expect(clear).toMatchObject({ unscreened: 0, hits: 0 });
    const old = sailingScreening([shipment("CZLCL1", { typed: [typed("Ningbo Tools Co., Ltd.", "clear", "2025-11-01T09:00:00Z")] })], acme(), TODAY, CANCELLED);
    expect(shipper(old).state).toBe("due");
    const hit = sailingScreening([shipment("CZLCL1", { typed: [typed("ningbo tools co.,  ltd.", "match", "2026-11-20T09:00:00Z", { note: "OFAC SDN" })] })], acme(), TODAY, CANCELLED);
    expect(shipper(hit).state).toBe("match");
    expect(hit).toMatchObject({ unscreened: 0, hits: 1 });
  });

  it("on several shipments is as screened as the least screened of them", () => {
    const screened = shipment("CZLCL1", { typed: [typed("Ningbo Tools Co., Ltd.", "clear")] });
    const notYet = shipment("CZLCL2");
    const both = sailingScreening([screened, notYet], acme(), TODAY, CANCELLED);
    expect(shipper(both)).toMatchObject({ jobNumbers: ["CZLCL1", "CZLCL2"], state: "none", recorded: null });
    const matchedOnOne = sailingScreening([screened, shipment("CZLCL2", { typed: [typed("Ningbo Tools Co., Ltd.", "possible_match")] })], acme(), TODAY, CANCELLED);
    expect(shipper(matchedOnOne)).toMatchObject({ state: "possible_match", recorded: { result: "possible_match" } });
  });

  it("is a party nobody has screened once its name is changed on the shipment", () => {
    const renamed = sailingScreening([shipment("CZLCL1", { shipper: "Ningbo Tools Trading", typed: [typed("Ningbo Tools Co., Ltd.", "clear")] })], acme(), TODAY, CANCELLED);
    expect(shipper(renamed)).toMatchObject({ name: "Ningbo Tools Trading", state: "none" });
  });

  it("is found again whatever the spaces and the capitals", () => {
    expect(nameKeyOf("  Ningbo   Tools Co., LTD. ")).toBe("ningbo tools co., ltd.");
    expect(shipmentsTyping([shipment("CZLCL1"), shipment("CZLCL2", { shipper: "", consignee: "NINGBO TOOLS co., ltd." }), shipment("CZLCL3", { status: CANCELLED })], "Ningbo Tools Co., Ltd.", CANCELLED)).toEqual(["id-CZLCL1", "id-CZLCL2"]);
    // A party picked from the Customer Database is screened there, not here.
    expect(shipmentsTyping([shipment("CZLCL1", { shipperId: ACME })], "Ningbo Tools Co., Ltd.", CANCELLED)).toEqual([]);
  });

  it("needs the party's name", () => {
    expect(typedNameRefusal("  ")).toMatch(/which party/);
    expect(typedNameRefusal("x".repeat(301))).toMatch(/300/);
    expect(typedNameRefusal("Ningbo Tools")).toBeNull();
  });
});

describe("a typed name's screening follows the name (Review money M2)", () => {
  // WEEK 48's desk recorded a Match (OFAC) for "Ningbo Tools Co" typed on CZLCL…301; WEEK 49 carries the
  // same name typed on CZLCL…315, which nobody screened.
  const week48Match = typed("Ningbo Tools Co", "match", "2026-11-20T09:00:00.000Z", { note: "OFAC SDN", recordedOn: "CZLCL00000301" });
  const company = (result: string, screenedAt: string | null, name = "Ningbo Tools Co"): LastScreening => ({ id: "C0000000-0000-4000-8000-00000000000C", companyName: name, result, screenedAt });

  it("reads the names typed by hand on shipments, each once, by key: none for a party picked from the Customer Database", () => {
    expect(typedNameKeysOf([shipment("CZLCL1", { shipper: " Ningbo  Tools Co ", consignee: "NINGBO TOOLS CO" }), shipment("CZLCL2", { shipper: "", consignee: "Other Ltd" })])).toEqual(["ningbo tools co", "other ltd"]);
    expect(typedNameKeysOf([shipment("CZLCL1", { shipperId: ACME, shipper: "Ningbo Tools Co", consignee: "  " })])).toEqual([]);
  });

  it("shows a match recorded on another sailing's shipment, saying where it was recorded", () => {
    const week49 = sailingScreening([shipment("CZLCL00000315", { shipper: "Ningbo Tools Co", typed: [week48Match] })], acme(), TODAY, CANCELLED);
    expect(shipper(week49)).toMatchObject({ state: "match", recorded: { result: "match", note: "OFAC SDN", recordedOn: "CZLCL00000301" } });
    expect(week49).toMatchObject({ hits: 1, unscreened: 0 });
  });

  it("counts a Customer Database company of the same name that matched as a match of the name, a possible match too", () => {
    const counted = typedNameScreening("ningbo tools co", [], [company("match", "2026-11-02T08:00:00.000Z")]);
    expect(counted).toEqual({ nameKey: "ningbo tools co", result: "match", lists: "", note: "", by: "", at: "2026-11-02T08:00:00.000Z", company: { id: "c0000000-0000-4000-8000-00000000000c", name: "Ningbo Tools Co" } });
    expect(typedNameScreening("ningbo tools co", [], [company("possible_match", "2026-11-02T08:00:00.000Z")])).toMatchObject({ result: "possible_match", company: { name: "Ningbo Tools Co" } });
    // Found by a name it had before it was renamed: said so.
    expect(typedNameScreening("ningbo tools co", [], [company("match", "2026-11-02T08:00:00.000Z", "Blue Harbour Ltd")])).toMatchObject({ company: { name: "Blue Harbour Ltd", formerly: true } });
    // Only a match or a possible match: a company of the name that is clear, due or never screened says nothing of the name.
    expect(typedNameScreening("ningbo tools co", [], [company("clear", "2026-11-02T08:00:00.000Z"), company("", "2026-11-02T08:00:00.000Z"), company("match", null)])).toBeNull();
    expect(typedNameScreening("ningbo tools co", [], [])).toBeNull();
  });

  it("puts the company's match on every shipment that types the name, so the sailing, Link shipments and the shipment's page all read it", () => {
    const matched = new Map([["ningbo tools co", [company("match", "2026-11-02T08:00:00.000Z")]]]);
    const shipments = [shipment("CZLCL1", { shipper: "Ningbo Tools Co" }), shipment("CZLCL2", { shipper: "Other Typed Ltd" })];
    const screening = sailingScreening(shipments, acme(), TODAY, CANCELLED, matched);
    expect(screening.parties.find((p) => p.name === "Ningbo Tools Co")).toMatchObject({ customerId: null, state: "match", recorded: { result: "match", company: { id: "c0000000-0000-4000-8000-00000000000c", name: "Ningbo Tools Co" } } });
    expect(screening.parties.find((p) => p.name === "Other Typed Ltd")).toMatchObject({ state: "none" });
    expect(screening.hits).toBe(1);
    expect(shipmentsScreening(shipments, acme(), TODAY, CANCELLED, matched).shipments.map((s) => s.hits)).toEqual([1, 0]);
    // Not read: the Customer Database's companies are not known, the name's own match still is.
    expect(sailingScreening([shipment("CZLCL1", { shipper: "Ningbo Tools Co", typed: [week48Match] })], null, TODAY, CANCELLED)).toMatchObject({ read: false, hits: 1 });
  });
});

describe("a clear after a hit counts only on the shipments it was recorded with (Review 2, R2-M1)", () => {
  const company = (result: string, screenedAt: string, name = "Ningbo Tools Co"): LastScreening => ({ id: "C0000000-0000-4000-8000-00000000000C", companyName: name, result, screenedAt });
  const KEY = "ningbo tools co";
  // What the shipments database hands each shipment: the name's newest of each result anywhere, and the shipment's own newest.
  const match20 = typed("Ningbo Tools Co", "match", "2026-11-20T09:00:00.000Z", { note: "OFAC SDN", recordedOn: "CZLCL00000301" });
  const clear22 = typed("Ningbo Tools Co", "clear", "2026-11-22T09:00:00.000Z", { note: "Another company of the same name, Yiwu", by: "manager@ourfuture.biz", recordedOn: "CZLCL00000315" });
  const own = (t: TypedScreening): TypedScreening => ({ ...t, own: true });

  it("keeps WEEK 48's match on WEEK 48 when a manager clears WEEK 49's party of the same name - the review's first scenario", () => {
    // 20 Nov: Match on WEEK 48's CZLCL…301, the listed company. 22 Nov: a manager's Clear on WEEK 49's CZLCL…315, another company.
    const anywhere = [clear22, match20];
    const week48 = sailingScreening([shipment("CZLCL00000301", { shipper: "Ningbo Tools Co", typed: [...anywhere, own(match20)] })], acme(), TODAY, CANCELLED);
    expect(shipper(week48)).toMatchObject({ state: "match", recorded: { result: "match", note: "OFAC SDN", recordedOn: "CZLCL00000301" } });
    // Its red mark stays on the board, and "Departed" still asks for the manager's step: the step reads these hits.
    expect(week48).toMatchObject({ hits: 1 });
    const week49 = sailingScreening([shipment("CZLCL00000315", { shipper: "Ningbo Tools Co", typed: [...anywhere, own(clear22)] })], acme(), TODAY, CANCELLED);
    expect(shipper(week49)).toMatchObject({ state: "clear", recorded: { result: "clear", note: "Another company of the same name, Yiwu", recordedOn: "CZLCL00000315" } });
    expect(week49).toMatchObject({ hits: 0, unscreened: 0 });
    // A new shipment of the name, on no sailing yet, has no clear of its own: the match, in Link shipments and on its page.
    expect(shipmentsScreening([shipment("CZLCL00000340", { shipper: "Ningbo Tools Co", typed: anywhere })], acme(), TODAY, CANCELLED).shipments[0]).toMatchObject({ hits: 1 });
  });

  it("keeps a Customer Database company's match on a new shipment of the name after a manager cleared another sailing's party - the review's second scenario", () => {
    // 2 Nov: the listed company matched in the Customer Database. 10 Nov: a manager clears the typed name on WEEK 49 for
    // another company. 27 Nov: WEEK 52's new house CZLCL…340 types the name for the listed company itself.
    const matched = new Map([[KEY, [company("match", "2026-11-02T08:00:00.000Z")]]]);
    const clear10 = typed("Ningbo Tools Co", "clear", "2026-11-10T09:00:00.000Z", { note: "Another company: Yiwu", recordedOn: "CZLCL00000315" });
    const week52 = sailingScreening([shipment("CZLCL00000340", { shipper: "Ningbo Tools Co", typed: [clear10] })], acme(), TODAY, CANCELLED, matched);
    expect(shipper(week52)).toMatchObject({ state: "match", recorded: { result: "match", company: { name: "Ningbo Tools Co" } } });
    expect(week52.hits).toBe(1);
    // WEEK 49's party, cleared by the manager after the company's match, stays clear.
    const week49 = sailingScreening([shipment("CZLCL00000315", { shipper: "Ningbo Tools Co", typed: [clear10, own(clear10)] })], acme(), TODAY, CANCELLED, matched);
    expect(shipper(week49)).toMatchObject({ state: "clear" });
    // Link shipments and the shipment's page read the same.
    expect(shipmentsScreening([shipment("CZLCL00000340", { shipper: "Ningbo Tools Co", typed: [clear10] })], acme(), TODAY, CANCELLED, matched).shipments[0]).toMatchObject({ hits: 1 });
  });

  it("lets a newer hit beat every older clear, a shipment's own too", () => {
    const possible25 = typed("Ningbo Tools Co", "possible_match", "2026-11-25T09:00:00.000Z", { note: "Same name as an SDN entry", recordedOn: "CZLCL00000360" });
    expect(typedNameScreening(KEY, [clear22, match20, possible25, own(clear22)], [])).toBe(possible25);
    expect(typedNameScreening(KEY, [clear22, own(clear22)], [company("match", "2026-11-26T08:00:00.000Z")])).toMatchObject({ result: "match", company: { name: "Ningbo Tools Co" } });
    // A hit at the very moment of the clear still counts: the clear is not after it.
    expect(typedNameScreening(KEY, [own(clear22)], [company("possible_match", clear22.at)])).toMatchObject({ result: "possible_match" });
  });

  it("shows the most pressing of the hits that count, of two alike the newest: a later possible match never hides a match", () => {
    const possible25 = typed("Ningbo Tools Co", "possible_match", "2026-11-25T09:00:00.000Z", { recordedOn: "CZLCL00000360" });
    expect(typedNameScreening(KEY, [match20, possible25], [])).toBe(match20);
    expect(typedNameScreening(KEY, [match20], [company("possible_match", "2026-11-26T08:00:00.000Z")])).toBe(match20);
    expect(typedNameScreening(KEY, [match20], [company("match", "2026-11-26T08:00:00.000Z")])).toMatchObject({ result: "match", company: { name: "Ningbo Tools Co" } });
    // This shipment's own clear came after the match but before the possible match: only the possible match counts here.
    expect(typedNameScreening(KEY, [clear22, match20, possible25, own(clear22)], [])).toBe(possible25);
    expect(mostPressingScreening([clear22, possible25, match20])).toBe(match20);
    expect(mostPressingScreening([])).toBeNull();
  });

  it("lets a clear with no hit before it follow the name, as before; a shipment's own newest decides only after a hit", () => {
    const clear01 = typed("Ningbo Tools Co", "clear", "2026-11-01T09:00:00.000Z", { recordedOn: "CZLCL00000290" });
    expect(typedNameScreening(KEY, [clear01], [])).toBe(clear01);
    expect(sailingScreening([shipment("CZLCL00000340", { shipper: "Ningbo Tools Co", typed: [clear01] })], acme(), TODAY, CANCELLED)).toMatchObject({ hits: 0, unscreened: 0 });
    // A shipment's own clear older than the name's newest clear: the newest decides.
    expect(typedNameScreening(KEY, [clear22, own(clear01)], [])).toBe(clear22);
    // A shipment's own match: a hit like any other.
    expect(typedNameScreening(KEY, [match20, own(match20)], [])).toMatchObject({ result: "match" });
  });
});

describe("when the Customer Database does not answer (S2-15)", () => {
  it("judges none of its companies, but never hides a match recorded for a typed name", () => {
    const screening = sailingScreening([shipment("CZLCL1", { typed: [typed("Ningbo Tools Co., Ltd.", "match")] }), shipment("CZLCL2", { shipper: "Other Typed Ltd" })], null, TODAY, CANCELLED);
    expect(screening.read).toBe(false);
    expect(screening.parties.map((p) => [p.name, p.state])).toEqual([["Ningbo Tools Co., Ltd.", "match"]]);
    expect(screening).toMatchObject({ unscreened: 0, hits: 1 });
  });
});

describe("a company renamed or given another VAT number since its clear screening (S2-14)", () => {
  it("is due again, and says why", () => {
    const screening = sailingScreening([shipment("CZLCL1", { shipper: "" })], acme("", "2026-11-02T08:00:00Z"), TODAY, CANCELLED);
    expect(screening.parties).toEqual([{ customerId: ACME, name: "Acme s.r.o.", roles: ["Customer"], jobNumbers: ["CZLCL1"], state: "due", screenedAt: "2026-11-02T08:00:00Z", changedSince: true }]);
    expect(screening.unscreened).toBe(1);
  });
});

describe("each shipment's screening, where people decide (S2-Q2)", () => {
  it("is judged shipment by shipment, as on a sailing", () => {
    const answer = shipmentsScreening([shipment("CZLCL1"), shipment("CZLCL2", { shipper: "", typed: [] }), shipment("CZLCL3", { status: CANCELLED })], acme("match", "2026-11-01T08:00:00Z"), TODAY, CANCELLED);
    expect(answer.read).toBe(true);
    expect(answer.shipments.map((s) => [s.shipmentId, s.hits, s.unscreened, s.parties.map((p) => p.state)])).toEqual([
      ["id-CZLCL1", 1, 1, ["match", "none"]],
      ["id-CZLCL2", 1, 0, ["match"]],
      // A cancelled shipment's cargo goes nowhere: nothing to judge.
      ["id-CZLCL3", 0, 0, []],
    ]);
    expect(shipmentsScreening([shipment("CZLCL1")], null, TODAY, CANCELLED)).toEqual({ read: false, shipments: [{ shipmentId: "id-CZLCL1", parties: [], unscreened: 0, hits: 0 }] });
  });
});

describe("everyone aboard is screened (Council Outlay 19, C2)", () => {
  const AGENT = "a0000000-0000-4000-8000-000000000002";
  const HANDLER = "a0000000-0000-4000-8000-000000000003";
  it("counts the shipment's agent and customs party, by their roles", () => {
    const s = sailingScreening([shipment("J1", { shipper: "", agentId: AGENT, agent: "Ningbo Agent Ltd.", principalParty: "Broker s.r.o." })], acme(), TODAY, CANCELLED);
    expect(s.parties.map((p) => p.roles.join())).toEqual(expect.arrayContaining(["Customer", "Agent", "Customs party"]));
    expect(s.unscreened).toBe(2);
  });
  it("counts the service's handling agent once, on no one shipment", () => {
    const s = sailingScreening([shipment("J1", { shipper: "" })], acme(), TODAY, CANCELLED, undefined, { id: HANDLER, name: "The service's handling agent" });
    const handler = s.parties.find((p) => p.roles.includes("Handling agent"))!;
    expect(handler).toMatchObject({ customerId: HANDLER, jobNumbers: [] });
    expect(s.unscreened).toBe(1);
  });
  it("adds the role to a company already aboard under another", () => {
    const s = sailingScreening([shipment("J1", { shipper: "" })], acme(), TODAY, CANCELLED, undefined, { id: ACME, name: "x" });
    expect(s.parties).toHaveLength(1);
    expect(s.parties[0]!.roles).toEqual(expect.arrayContaining(["Customer", "Handling agent"]));
    expect(s.unscreened).toBe(0);
  });
});

describe("how long a clear screening counts, and the proof kept as the box leaves (Council Outlay 19, C7, C8)", () => {
  const read = (at: string, validDays?: number) => sailingScreening([shipment("CZ1", { shipper: "" })], acme("clear", at), TODAY, CANCELLED, undefined, null, validDays);

  it("runs out after the company's days, and is softly marked after 90", () => {
    expect(read("2026-11-01T08:00:00Z").parties[0]).not.toHaveProperty("ageing");
    // 90 days before the day is not more than 90.
    expect(read("2026-08-28T08:00:00Z").parties[0]).not.toHaveProperty("ageing");
    expect(read("2026-08-27T08:00:00Z")).toMatchObject({ unscreened: 0, parties: [{ state: "clear", ageing: true }] });
    expect(read("2026-08-27T08:00:00Z", 60)).toMatchObject({ unscreened: 1 });
    expect(read("2026-08-27T08:00:00Z", 60).parties[0]).not.toHaveProperty("ageing");
  });

  it("names each party, its roles, its state and the day of its last screening", () => {
    expect(screeningProof(sailingScreening([shipment("CZ1")], acme(), TODAY, CANCELLED))).toMatch(/Acme s\.r\.o\. \(Customer\): .+ 01\.06\.2026/);
    expect(screeningProof({ read: true, parties: [] })).toBe("no party in the box");
    expect(screeningProof({ read: false, parties: [] })).toBe("the Customer Database could not be read");
  });
});
