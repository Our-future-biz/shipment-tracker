import { describe, expect, it } from "vitest";
import type { ConsignmentListItem, HaulierIssueCode, HaulierListItem } from "../interfaces/interfaces";
import type { ConsignmentSignal, ConsignmentSignalKind } from "../lib/consignmentSignals";
import { COCKPIT_PLACE, COCKPIT_ROW_LIMIT, COCKPIT_SIGNALS, cockpitCards, cockpitCustomers, haulierFigures, isHandledBy, type JudgedConsignment } from "../lib/managersCockpit";

// Trucking → Managers, the Cockpit tab (Council Outlay 16, step 2): which card, tile and order.

const signal = (kind: ConsignmentSignalKind, urgent = false): ConsignmentSignal => ({ kind, text: kind, urgent, since: null });
const judged = (ref: string, signals: ConsignmentSignal[], over: Partial<ConsignmentListItem> = {}): JudgedConsignment => ({
  item: { id: ref, ref, shipmentId: "s1", jobNumber: "CZROAD00000001", scope: "FTL", status: "BOOKED", customerName: "Alfa", haulierName: null, pickupDate: "2026-11-18", promisedDate: null, marginApproved: false, ...over } as ConsignmentListItem,
  signals,
});
const refs = (list: { rows: { ref: string }[] }) => list.rows.map((r) => r.ref);

describe("the two cards", () => {
  it("leave a POD that came in today to the desk, and lead a claim's tag to the job's claims", () => {
    const { signals, attention } = cockpitCards([judged("A", [{ ...signal("pod_to_check"), early: true }]), judged("B", [signal("job_claim")])]);
    expect(refs(attention)).toEqual(["B"]);
    expect(attention.rows[0]!.tags).toEqual([{ text: "job_claim", urgent: false, kind: "exceptions", claimsOf: "s1" }]);
    expect(signals).toMatchObject({ podToCheck: 0, exceptions: 1 });
  });

  it("put a consignment in URGENT when any of its signals is, and leave out one with nothing wrong", () => {
    const { urgent, attention } = cockpitCards([judged("A", [signal("pod_to_check"), signal("late", true)]), judged("B", [signal("no_haulier")]), judged("C", [])]);
    expect(refs(urgent)).toEqual(["A"]);
    expect(refs(attention)).toEqual(["B"]);
    expect(urgent.rows[0]!.tags).toEqual([
      { text: "late", urgent: true, kind: "late" },
      { text: "pod_to_check", urgent: false, kind: "podToCheck" },
    ]);
  });

  it("order by what is worst, then by the earliest pick-up", () => {
    const { urgent } = cockpitCards([
      judged("late", [signal("late", true)]),
      judged("B", [signal("no_haulier", true)], { pickupDate: "2026-11-18" }),
      judged("A", [signal("no_haulier", true)], { pickupDate: "2026-11-17" }),
      judged("gone", [signal("not_picked_up", true)]),
    ]);
    expect(refs(urgent)).toEqual(["gone", "A", "B", "late"]);
  });

  it("leave out a customer not screened (a count of its own), and keep a sanctions match, urgent", () => {
    const { urgent, attention, signals } = cockpitCards([judged("A", [signal("screening")]), judged("B", [signal("screening_hit", true)])]);
    expect(refs(attention)).toEqual([]);
    expect(refs(urgent)).toEqual(["B"]);
    expect(signals.toApprove).toBe(1);
  });

  it("stop asking about a negative margin a manager approved", () => {
    const negative = [signal("margin_negative")];
    expect(cockpitCards([judged("A", negative)]).attention.total).toBe(1);
    expect(cockpitCards([judged("A", negative, { marginApproved: true })]).attention.total).toBe(0);
  });
});

describe("a job nobody handles (F5)", () => {
  const on = (ref: string, handledBy: string | null, over: Partial<ConsignmentListItem> = {}): JudgedConsignment => ({ ...judged(ref, [], over), ...(handledBy === null ? {} : { people: { handledBy, holidayCover: "" } }) });

  it("puts a live consignment in URGENT, with who handles it on every row; not one whose people were not read", () => {
    const { urgent, signals } = cockpitCards([on("A", ""), on("B", "jana@firma.cz"), on("C", null), on("D", "", { status: "READY_TO_BILL" }), on("E", " ", { status: "DELIVERED" })]);
    expect(refs(urgent)).toEqual(["A", "E"]);
    expect(signals.nobody).toBe(2);
    expect(urgent.rows[0]).toMatchObject({ handledBy: "", holidayCover: "", tags: [{ text: "Nobody in Handled By on the job", urgent: true, kind: "nobody" }] });
    expect(cockpitCards([judged("F", [signal("late", true)])]).urgent.rows[0]).toMatchObject({ handledBy: null, holidayCover: null });
  });

  it("is found by the word nobody, anybody else by their e-mail", () => {
    const all = [on("A", ""), on("B", "Jana@firma.cz"), on("C", null)];
    expect(all.filter((c) => isHandledBy(c, "nobody")).map((c) => c.item.ref)).toEqual(["A"]);
    expect(all.filter((c) => isHandledBy(c, "jana@firma.cz")).map((c) => c.item.ref)).toEqual(["B"]);
  });
});

describe("the customers (Owl Council 4, K18)", () => {
  const of = (customerId: string, ref: string, signals: ConsignmentSignal[], over: Partial<ConsignmentListItem> = {}) => judged(ref, signals, { customerId, customerName: customerId, ...over });
  it("come with the most URGENT rows first; one with nothing in work nor on the cards is left out", () => {
    const customers = cockpitCustomers([
      of("calm", "A", []),
      of("busy", "B", [signal("late", true), signal("no_haulier")]),
      of("busy", "C", [signal("late", true)]),
      of("some", "D", [signal("late", true)]),
      of("some", "E", [signal("notice")], { status: "CANCELLED" }),
      of("gone", "F", [], { status: "READY_TO_BILL" }),
    ]);
    expect(customers).toEqual([
      { id: "busy", name: "busy", inWork: 2, urgent: 2, attention: 0 },
      { id: "some", name: "some", inWork: 1, urgent: 1, attention: 1 },
      { id: "calm", name: "calm", inWork: 1, urgent: 0, attention: 0 },
    ]);
  });
});

describe("the signal tiles", () => {
  const all = [judged("A", [signal("no_haulier"), signal("order_changed"), signal("late", true)]), judged("B", [signal("order_not_sent")]), judged("C", [signal("late", true)])];

  it("count a consignment once, whatever the cards are narrowed to", () => {
    for (const only of [null, "late", "podMissing"] as const) expect(cockpitCards(all, only).signals).toMatchObject({ noTruck: 2, late: 2, podMissing: 0 });
  });

  it("narrow the cards to the rows they count, each in the card its worst signal puts it in", () => {
    const { urgent, attention } = cockpitCards(all, "noTruck");
    expect([refs(urgent), refs(attention)]).toEqual([["A"], ["B"]]);
  });

  it("open every row they count: narrowed before the card is cut", () => {
    const many = Array.from({ length: COCKPIT_ROW_LIMIT + 5 }, (_, i) => judged(`N${String(i).padStart(4, "0")}`, [signal("not_picked_up", true)]));
    const cards = cockpitCards([...many, judged("last", [signal("late", true)])]);
    expect(cards.urgent.total).toBe(COCKPIT_ROW_LIMIT + 6);
    expect(cards.urgent.rows).toHaveLength(COCKPIT_ROW_LIMIT);
    expect(refs(cards.urgent)).not.toContain("last");
    expect(refs(cockpitCards([...many, judged("last", [signal("late", true)])], "late").urgent)).toEqual(["last"]);
  });

  it("each have a signal that fills them", () => {
    const used = new Set(Object.values(COCKPIT_PLACE).flatMap((p) => (p ? [p.signal] : [])));
    // Shipments knows it, not a consignment's own signals.
    expect([...used, "nobody"].sort()).toEqual([...COCKPIT_SIGNALS].sort());
  });
});

describe("the hauliers line", () => {
  const haulier = (id: string, codes: HaulierIssueCode[], over: Partial<HaulierListItem> = {}) =>
    ({ customerId: id, hasProfile: true, insuranceValidTo: "2027-06-01", licenceValidTo: "2027-06-01", issues: codes.map((code) => ({ code, severity: "warn", message: code })), ...over }) as HaulierListItem;

  it("counts what waits for approval, who is blocked and whose papers end within 30 days", () => {
    const figures = haulierFigures(
      [
        haulier("stopped", ["blocked"]),
        haulier("last-day", [], { insuranceValidTo: "2026-12-18" }),
        haulier("day-after", [], { insuranceValidTo: "2026-12-19" }),
        haulier("today", [], { licenceValidTo: "2026-11-18" }),
        haulier("ended", [], { licenceValidTo: "2026-11-17" }),
      ],
      // As the Approvals tab: what a manager can answer, with the new companies, apart from what is not ready (Owl Council 4, m4).
      [{ missing: null }, { missing: "the licence" }],
      1,
      "2026-11-18",
    );
    expect(figures).toEqual({ waitingApproval: 2, notReady: 1, blocked: 1, blockedIds: ["stopped"], expiring: 2 });
  });
});
