import { describe, expect, it } from "vitest";
import type { SalesQuoteRecord } from "../../schemas/quote.schema";
import { shownDocument, STATES_UNAVAILABLE, TEMPLATES_UNAVAILABLE_MESSAGE, toItem } from "../../utils/salesQuoteItem.utils";
import { deletedTermsGateMessage, SHIPPING_TERMS_FIRST, shippingTermsGateMessage } from "../../utils/shippingTerms.utils";
import { pricedCargoGateMessage } from "../../utils/pricedCargo.utils";

// 10 October 2026, noon in Prague.
const NOW = new Date("2026-10-10T10:00:00.000Z");
const SENT = new Date("2026-10-01T08:00:00.000Z");

const row = (over: Partial<SalesQuoteRecord> = {}): SalesQuoteRecord => ({
  id: "0b8d5a0e-6a43-4f4a-9a53-5d0d3a2b6c11",
  companyId: "86f202b1-7449-441b-9c5b-5bf4d89f8d88",
  quoteNumber: "QCZ20261010001",
  data: { reference: "QCZ20261010001", quoteStatus: "draft", origin: "Praha" },
  terms: "Net 30",
  createdAt: new Date("2026-09-15T08:00:00.123Z"),
  updatedAt: new Date("2026-10-02T09:30:00.456Z"),
  deletedAt: null,
  status: "draft",
  substatus: null,
  lostReason: null,
  lostComment: null,
  sentAt: null,
  firstSentAt: null,
  decidedAt: null,
  validUntil: null,
  lastContactAt: null,
  ownerUserId: null,
  ownerLabel: "",
  ownerMatchCheckedAt: null,
  shipmentId: null,
  shipmentJobNumber: null,
  deletedBy: null,
  dataVersion: 1,
  customerId: null,
  ...over,
});

// The users' e-mails by id: a person is shown by e-mail.
const emails = new Map([
  ["user-1", "martin@forwarder.cz"],
  ["user-2", "jana@forwarder.cz"],
]);
const manager = { userID: "user-9", role: "manager" };
const martin = { userID: "user-1", role: "user" };

describe("toItem", () => {
  it("hands out the document, the row's own facts and the version of the document", () => {
    const item = toItem(row({ dataVersion: 7, customerId: "946e01e8-a4ed-4aa7-932b-2c5d5e991c30" }), emails, manager, NOW);
    expect(item).toMatchObject({
      id: "0b8d5a0e-6a43-4f4a-9a53-5d0d3a2b6c11",
      quoteNumber: "QCZ20261010001",
      data: { reference: "QCZ20261010001", quoteStatus: "draft", origin: "Praha" },
      terms: "Net 30",
      createdAt: "2026-09-15T08:00:00.123Z",
      updatedAt: "2026-10-02T09:30:00.456Z",
      dataVersion: 7,
      customerId: "946e01e8-a4ed-4aa7-932b-2c5d5e991c30",
    });
  });

  it("carries the whole item of a new Draft", () => {
    expect(toItem(row({ ownerUserId: "user-1", ownerLabel: "martin@forwarder.cz" }), emails, martin, NOW)).toEqual({
      id: "0b8d5a0e-6a43-4f4a-9a53-5d0d3a2b6c11",
      quoteNumber: "QCZ20261010001",
      data: { reference: "QCZ20261010001", quoteStatus: "draft", origin: "Praha" },
      terms: "Net 30",
      createdAt: "2026-09-15T08:00:00.123Z",
      updatedAt: "2026-10-02T09:30:00.456Z",
      dataVersion: 1,
      status: "draft",
      effectiveStatus: "draft",
      allowedTransitions: ["ready_to_send", "quoted", "lost"],
      substatus: null,
      lostReason: null,
      lostComment: null,
      customerId: null,
      sentAt: null,
      firstSentAt: null,
      decidedAt: null,
      validUntil: null,
      lastContactAt: null,
      followUpDue: false,
      ownerUserId: "user-1",
      ownerName: "martin@forwarder.cz",
      ownerLabel: "martin@forwarder.cz",
      shipmentId: null,
      shipmentJobNumber: null,
      roadMargin: null,
      // A new draft has no Shipping terms template yet.
      sendBlocked: expect.stringContaining(SHIPPING_TERMS_FIRST),
      permissions: { canEdit: true, canChangeOwner: "own", canDelete: true, canApproveMargin: false },
    });
  });

  it("gives times as ISO strings and the validity as a day", () => {
    const item = toItem(
      row({ status: "lost", sentAt: SENT, firstSentAt: SENT, decidedAt: new Date("2026-10-05T08:00:00.000Z"), validUntil: "2026-10-16", lostReason: "Pricing: Price too high", lostComment: "too late" }),
      emails,
      manager,
      NOW,
    );
    expect(item).toMatchObject({
      status: "lost",
      effectiveStatus: "lost",
      allowedTransitions: ["draft"],
      sentAt: "2026-10-01T08:00:00.000Z",
      firstSentAt: "2026-10-01T08:00:00.000Z",
      decidedAt: "2026-10-05T08:00:00.000Z",
      validUntil: "2026-10-16",
      lostReason: "Pricing: Price too high",
      lostComment: "too late",
    });
  });

  describe("a Quoted quote whose validity has passed", () => {
    const expired = row({ status: "quoted", sentAt: SENT, firstSentAt: SENT, lastContactAt: SENT, validUntil: "2026-10-09" });

    it("shows as Expired, keeps its stored status and offers only the ways out", () => {
      expect(toItem(expired, emails, manager, NOW)).toMatchObject({
        status: "quoted",
        effectiveStatus: "expired",
        allowedTransitions: ["draft", "revised"],
        followUpDue: false,
      });
    });

    it("is still Quoted through its last day - which ends at midnight in Prague, not in UTC", () => {
      const lastDay = row({ status: "quoted", sentAt: SENT, firstSentAt: SENT, validUntil: "2026-10-10" });
      expect(toItem(lastDay, emails, manager, new Date("2026-10-10T21:59:00.000Z")).effectiveStatus).toBe("quoted");
      expect(toItem(lastDay, emails, manager, new Date("2026-10-10T22:00:00.000Z")).effectiveStatus).toBe("expired");
    });
  });

  describe("the follow-up", () => {
    it("is due once the last contact is three days old, and says when that contact was", () => {
      const waiting = row({ status: "quoted", sentAt: SENT, firstSentAt: SENT, lastContactAt: new Date("2026-10-07T10:00:00.000Z") });
      expect(toItem(waiting, emails, manager, NOW)).toMatchObject({ followUpDue: true, lastContactAt: "2026-10-07T10:00:00.000Z" });
      const fresh = row({ status: "quoted", sentAt: SENT, firstSentAt: SENT, lastContactAt: new Date("2026-10-07T10:00:00.001Z") });
      expect(toItem(fresh, emails, manager, NOW).followUpDue).toBe(false);
    });

    it("counts from the sending when no contact was recorded", () => {
      expect(toItem(row({ status: "feedback", sentAt: SENT }), emails, manager, NOW)).toMatchObject({
        followUpDue: true,
        lastContactAt: "2026-10-01T08:00:00.000Z",
      });
    });
  });

  it("offers Won on an open quote that has a shipment", () => {
    const linked = toItem(row({ shipmentId: "5f0c1c5e-3a0d-4d0e-9a39-7c2a4b1d9e10", shipmentJobNumber: "CZ2610001" }), emails, manager, NOW);
    expect(linked.allowedTransitions).toEqual(["ready_to_send", "quoted", "lost", "won"]);
    expect(linked).toMatchObject({ shipmentId: "5f0c1c5e-3a0d-4d0e-9a39-7c2a4b1d9e10", shipmentJobNumber: "CZ2610001" });
  });

  describe("the owner", () => {
    it("shows under the user's current e-mail, next to the label as stored", () => {
      expect(toItem(row({ ownerUserId: "user-1", ownerLabel: "Martin" }), emails, manager, NOW)).toMatchObject({
        ownerUserId: "user-1",
        ownerName: "martin@forwarder.cz",
        ownerLabel: "Martin",
      });
    });

    it("shows as the stored label when it is not linked to a user", () => {
      expect(toItem(row({ ownerLabel: "Petr" }), emails, manager, NOW)).toMatchObject({ ownerUserId: null, ownerName: "Petr", ownerLabel: "Petr" });
    });

    it("falls back to the label when the user's e-mail cannot be resolved", () => {
      expect(toItem(row({ ownerUserId: "user-gone", ownerLabel: "Karel" }), emails, manager, NOW).ownerName).toBe("Karel");
      expect(toItem(row({ ownerUserId: "user-1", ownerLabel: "Martin" }), new Map(), manager, NOW).ownerName).toBe("Martin");
    });

    it("is nobody on a quote without one", () => {
      expect(toItem(row(), emails, manager, NOW)).toMatchObject({ ownerUserId: null, ownerName: "", ownerLabel: "" });
    });
  });

  describe("permissions", () => {
    const MANAGERS_ONLY = "only a manager can delete this quote";
    const REASSIGN_MANAGERS_ONLY = "Only a manager can reassign this quote";
    const SHIPMENT = { shipmentId: "5f0c1c5e-3a0d-4d0e-9a39-7c2a4b1d9e10", shipmentJobNumber: "CZ2610001" };
    const BLOCKED_BY_SHIPMENT = "shipment CZ2610001 was created from this quote - remove the Sales Reference from the shipment first";
    const permissions = (over: Partial<SalesQuoteRecord>, actor: { userID: string; role: string }) => toItem(row(over), emails, actor, NOW).permissions;

    it("lets a manager reassign any quote that is open, and delete any Draft that never went out", () => {
      for (const role of ["superadmin", "admin", "manager"]) {
        expect(permissions({ ownerUserId: "user-2" }, { userID: "user-9", role })).toEqual({
          canEdit: true,
          canChangeOwner: "any",
          canDelete: true,
          canApproveMargin: true,
        });
        expect(permissions({ ownerUserId: "user-2", status: "revised", sentAt: SENT, firstSentAt: SENT }, { userID: "user-9", role })).toEqual({
          canEdit: true,
          canChangeOwner: "any",
          canDelete: false,
          deleteBlockedReason: "the quote is Revised - only a Draft can be deleted; mark it Lost instead",
          deleteBlockedBy: "status",
          canApproveMargin: true,
        });
      }
    });

    it("lets nobody delete a quote from Ready to Send on - a manager neither - and says why, for the screen to show", () => {
      for (const actor of [manager, martin]) {
        expect(permissions({ ownerUserId: "user-1", status: "ready_to_send" }, actor), actor.role).toMatchObject({
          canDelete: false,
          deleteBlockedReason: "the quote is Ready to Send - only a Draft can be deleted; mark it Lost instead",
          deleteBlockedBy: "status",
        });
        expect(permissions({ ownerUserId: "user-1", status: "replaced", sentAt: SENT, firstSentAt: SENT }, actor), actor.role).toMatchObject({
          canDelete: false,
          deleteBlockedReason: "the quote is Replaced - it stays for the reports as what the customer was given; work on its revision instead",
          deleteBlockedBy: "status",
        });
      }
    });

    it("lets nobody delete the revision of a Replaced quote when that was looked up, naming the quote once", () => {
      expect(toItem(row({ ownerUserId: "user-1" }), emails, manager, NOW, undefined, undefined, "QCZ20261010001").permissions).toMatchObject({
        canDelete: false,
        deleteBlockedReason: "it is the revision that replaced QCZ20261010001 - deleted, it would leave QCZ20261010001 Replaced for good; mark it Lost instead, or keep working on it",
        deleteBlockedBy: "status",
      });
      expect(toItem(row({ ownerUserId: "user-1" }), emails, manager, NOW, undefined, undefined, null).permissions.canDelete).toBe(true);
    });

    it("tells a plain user what they may do with the owner: hand over their own, take an unowned one, nothing else", () => {
      expect(permissions({ ownerUserId: "user-1" }, martin).canChangeOwner).toBe("own");
      expect(permissions({ ownerLabel: "Petr" }, martin).canChangeOwner).toBe("claim");
      expect(permissions({ ownerUserId: "user-2" }, martin)).toMatchObject({ canChangeOwner: "none", ownerChangeBlockedReason: REASSIGN_MANAGERS_ONLY });
    });

    // Nobody could until the owner's decision of 22 Dec 2026: a manager hands a sent quote over (SA30-5270).
    it("lets only a manager change the owner of a closed quote, and says so; the revision of a Won quote its salesperson too", () => {
      const CLOSED = "Only a manager can change Quoted by on a closed quote";
      for (const status of ["quoted", "feedback", "won", "lost", "expired", "replaced"]) {
        expect(permissions({ ownerUserId: "user-1", status, sentAt: SENT, firstSentAt: SENT }, manager).canChangeOwner, status).toBe("any");
        expect(permissions({ ownerUserId: "user-1", status, sentAt: SENT, firstSentAt: SENT }, martin), status).toMatchObject({ canChangeOwner: "none", ownerChangeBlockedReason: CLOSED });
        // One that is nobody's may be taken, or nobody but a manager could work with it.
        expect(permissions({ ownerUserId: null, status, sentAt: SENT, firstSentAt: SENT }, martin).canChangeOwner, status).toBe("claim");
      }
      const wonRevision = { ownerUserId: "user-1", status: "won", data: { reference: "QCZ20261010001-2", quoteStatus: "won", wonRevisionOf: "QCZ20261010001" } };
      expect(permissions(wonRevision, martin).canChangeOwner).toBe("own");
      expect(permissions(wonRevision, martin)).not.toHaveProperty("ownerChangeBlockedReason");
    });

    it("lets a plain user delete their own Draft that was never sent - and says why not for anything else", () => {
      expect(permissions({ ownerUserId: "user-1" }, martin)).toEqual({ canEdit: true, canChangeOwner: "own", canDelete: true, canApproveMargin: false });
      // A colleague's Draft, and one that belongs to no user until it is taken.
      expect(permissions({ ownerUserId: "user-2" }, martin)).toEqual({
        canEdit: false,
        editBlockedReason: "only jana@forwarder.cz (Quoted by) or a manager can change this quote",
        canChangeOwner: "none",
        ownerChangeBlockedReason: REASSIGN_MANAGERS_ONLY,
        canDelete: false,
        deleteBlockedReason: MANAGERS_ONLY,
        deleteBlockedBy: "role",
        canApproveMargin: false,
      });
      expect(permissions({ ownerLabel: "Petr" }, martin)).toEqual({ canEdit: false, editBlockedReason: "Quoted by (Petr) names no user - put yourself there to change this quote, or ask a manager", canChangeOwner: "claim", canDelete: false, deleteBlockedReason: MANAGERS_ONLY, deleteBlockedBy: "role", canApproveMargin: false });
      // Their own quote that is with the customer, and one that was and is a Draft again: kept for the reports.
      expect(permissions({ ownerUserId: "user-1", status: "quoted", sentAt: SENT, firstSentAt: SENT }, martin)).toMatchObject({
        canDelete: false,
        deleteBlockedReason: "the quote is Quoted - it went to the customer and stays for the reports; mark it Lost instead, or revise it",
        deleteBlockedBy: "status",
      });
      expect(permissions({ ownerUserId: "user-1", status: "draft", sentAt: SENT, firstSentAt: SENT }, martin)).toMatchObject({
        canDelete: false,
        deleteBlockedReason: SENT_BEFORE,
        deleteBlockedBy: "status",
      });
    });

    const SENT_BEFORE = "the quote went to the customer before and stays for the reports; mark it Lost instead";

    it("reads from the history whether a Draft ever went out: one that left Quoted without a sent date stays for the reports", () => {
      const history = (...timeline: Record<string, unknown>[]) => ({
        ownerUserId: "user-1",
        data: { reference: "QCZ20261010001", quoteStatus: "draft", timeline },
      });
      const at = SENT.toISOString();
      // Set to Quoted in bulk before sendings were dated, then Lost, then a Draft again.
      const reopened = history({ kind: "status", status: "lost", from: "quoted", at }, { kind: "status", status: "draft", at });
      expect(permissions(reopened, martin)).toEqual({ canEdit: true, canChangeOwner: "own", canDelete: false, deleteBlockedReason: SENT_BEFORE, deleteBlockedBy: "status", canApproveMargin: false });
      expect(permissions(reopened, manager).canDelete).toBe(false);
      // A Draft whose history shows no sending - also one a shipment had made Won for a while.
      const neverSent = history(
        { kind: "status", status: "draft", at },
        { kind: "status", status: "won", from: "draft", shipmentId: SHIPMENT.shipmentId, jobNumber: "CZ2610001", at },
        { kind: "status", status: "draft", shipmentId: SHIPMENT.shipmentId, jobNumber: "CZ2610001", at },
      );
      expect(permissions(neverSent, martin)).toEqual({ canEdit: true, canChangeOwner: "own", canDelete: true, canApproveMargin: false });
      // A document that is no object has no history to read.
      expect(permissions({ ownerUserId: "user-1", data: [] }, martin).canDelete).toBe(true);
    });

    it("lets nobody delete a quote a shipment is linked to, and names the shipment", () => {
      expect(permissions({ ownerUserId: "user-1", ...SHIPMENT }, martin)).toMatchObject({ canDelete: false, deleteBlockedReason: BLOCKED_BY_SHIPMENT, deleteBlockedBy: "shipment" });
      expect(permissions({ ownerUserId: "user-1", ...SHIPMENT }, manager)).toEqual({
        canEdit: true,
        canChangeOwner: "any",
        canDelete: false,
        deleteBlockedReason: BLOCKED_BY_SHIPMENT,
        deleteBlockedBy: "shipment",
        canApproveMargin: true,
      });
    });

    it("judges the delete on the status shown: an expired quote is told as Expired", () => {
      const expired = { ownerUserId: "user-1", status: "quoted", sentAt: SENT, firstSentAt: SENT, validUntil: "2026-10-09" };
      for (const actor of [martin, manager]) {
        expect(permissions(expired, actor), actor.role).toMatchObject({
          canDelete: false,
          deleteBlockedReason: "the quote is Expired - it went to the customer and stays for the reports; revise it instead",
        });
      }
    });

    it("carries no reason when the quote may be deleted", () => {
      expect(permissions({ ownerUserId: "user-1" }, martin)).not.toHaveProperty("deleteBlockedReason");
    });
  });
});

describe("shippingTermsGateMessage", () => {
  it("holds a quote until a Shipping terms template is chosen", () => {
    expect(shippingTermsGateMessage({})).toContain(SHIPPING_TERMS_FIRST);
    // What to do when there is none to choose (SHP-0306).
    expect(shippingTermsGateMessage({ serviceType: "Road" })).toBe(`${SHIPPING_TERMS_FIRST}. If there is none for Road yet, a manager adds one in Sales Settings, Terms & Conditions`);
    expect(shippingTermsGateMessage({ shippingTerms: "  " })).toContain(SHIPPING_TERMS_FIRST);
    expect(shippingTermsGateMessage(null)).toContain(SHIPPING_TERMS_FIRST);
    expect(shippingTermsGateMessage({ shippingTerms: "AIR EXPORT" })).toBeNull();
  });
});

describe("toItem's sendBlocked: the gates the sending is refused by, said beforehand", () => {
  it("holds a Sea LCL quote priced below 1 W/M, so no shipment is made from it either, but not a Won quote's revision", () => {
    // 1 cbm of cargo: priced for 1 W/M, the line is in step with it.
    const data = { serviceType: "Sea LCL", shippingTerms: "Standard", cbm: 1, sellingLines: [{ type: "Freight", currency: "EUR", basis: "wm", qty: 0.2, unitPrice: 5500, amount: 1100 }] };
    expect(toItem(row({ data }), emails, manager, NOW).sendBlocked).toMatch(/^It is priced for 0.2 W\/M/);
    expect(toItem(row({ data: { ...data, sellingLines: [{ ...data.sellingLines[0], qty: 1, amount: 5500 }] } }), emails, manager, NOW).sendBlocked ?? "").not.toMatch(/W\/M/);
    expect(toItem(row({ status: "won", data: { ...data, wonRevisionOf: "QCZ20261010001" } }), emails, manager, NOW).sendBlocked ?? "").not.toMatch(/W\/M/);
  });

  it("holds a quote priced for another cargo than it has now, as the transition does, so no shipment is made from it either - but not a Won quote's revision", () => {
    const data = { serviceType: "Sea LCL", shippingTerms: "Standard", cbm: 14.4, sellingLines: [{ type: "Freight", currency: "EUR", basis: "wm", qty: 7, unitPrice: 50, amount: 350 }] };
    expect(pricedCargoGateMessage(data)).toMatch(/^It is priced for 7 W\/M, and its cargo is 14.4 W\/M now/);
    expect(toItem(row({ data }), emails, manager, NOW).sendBlocked).toBe(pricedCargoGateMessage(data));
    expect(toItem(row({ status: "won", data: { ...data, wonRevisionOf: "QCZ20261010001" } }), emails, manager, NOW).sendBlocked ?? "").not.toMatch(/W\/M/);
  });

  it("holds a quote whose Shipping terms template was deleted, when the templates were asked, as the transition does (SA30-4265)", () => {
    const data = { serviceType: "Air", shippingTerms: "AIR EXPORT" };
    const withTemplates = (templates: readonly string[] | typeof STATES_UNAVAILABLE, status = "draft", more: object = {}) =>
      toItem(row({ status, data: { ...data, ...more } }), emails, manager, NOW, undefined, undefined, undefined, undefined, templates).sendBlocked;
    expect(withTemplates(["SEA EXPORT"])).toBe(deletedTermsGateMessage(data, ["SEA EXPORT"]));
    expect(withTemplates(["air export"])).toBeNull();
    // Not known, it holds the quote too - never let through unasked.
    expect(withTemplates(STATES_UNAVAILABLE)).toBe(TEMPLATES_UNAVAILABLE_MESSAGE);
    // Not asked: nothing to say; a Won quote's revision keeps the terms it was won with.
    expect(toItem(row({ data }), emails, manager, NOW).sendBlocked).toBeNull();
    expect(withTemplates(["SEA EXPORT"], "won", { wonRevisionOf: "QCZ20261010001" })).toBeNull();
  });

  it("holds a container too heavy for its type until the quote is won - a Won quote's revision keeps its cargo (SA30-1187)", () => {
    const data = { serviceType: "Sea FCL", direction: "Export", shippingTerms: "Standard", containers: [{ qty: 1, type: "40' HC", weight: 30000 }], sellingLines: [{ basis: "container", unitPrice: 100, amount: 100, currency: "EUR" }] };
    expect(toItem(row({ data }), emails, manager, NOW).sendBlocked).toMatch(/^30,000 kg is too heavy for a 40' HC/);
    expect(toItem(row({ status: "won", data: { ...data, wonRevisionOf: "QCZ20261010001" } }), emails, manager, NOW).sendBlocked).toBeNull();
  });

  const ready = { reference: "QCZ20261010001", quoteStatus: "draft", serviceType: "Air", shippingTerms: "AIR EXPORT" };
  const CUSTOMER = "946e01e8-a4ed-4aa7-932b-2c5d5e991c30";

  it("holds a quote while a new tariff rate waits for approval", () => {
    const data = { ...ready, buyingLines: [{ tariffRef: "collection:v1", amount: 100 }], tariffUpdates: [{ oldRef: "collection:v1", kind: "collection" }] };
    expect(toItem(row({ data }), emails, manager, NOW).sendBlocked).toMatch(/^A tariff has a new rate — approve it in Pricing/);
    // Approved: the buying line is priced again, whatever a selling line copied from it is tagged.
    const approved = { ...data, buyingLines: [{ tariffRef: "collection:v2", amount: 110 }], sellingLines: [{ tariffRef: "collection:v1", amount: 150 }] };
    expect(toItem(row({ data: approved }), emails, manager, NOW).sendBlocked).toBeNull();
  });

  it("holds a quote for a customer that waits for a manager, or was declined, in the transition's words", () => {
    const data = { ...ready, customerId: CUSTOMER };
    const waiting = new Map([[CUSTOMER, { companyName: "ACME s.r.o.", status: "pending" as const, comment: "" }]]);
    expect(toItem(row({ data }), emails, manager, NOW, undefined, waiting).sendBlocked).toBe(
      "ACME s.r.o. waits for a manager's approval (Sales → Managers → Company approval) — the quote can be sent once it is approved",
    );
    const declined = new Map([[CUSTOMER, { companyName: "ACME s.r.o.", status: "declined" as const, comment: "duplicate" }]]);
    expect(toItem(row({ data }), emails, manager, NOW, undefined, declined).sendBlocked).toBe("A manager declined ACME s.r.o. (duplicate) — choose another customer");
    // Not asked, or approved: nothing to say beforehand.
    expect(toItem(row({ data }), emails, manager, NOW).sendBlocked).toBeNull();
    expect(toItem(row({ data }), emails, manager, NOW, undefined, new Map([[CUSTOMER, { companyName: "ACME s.r.o.", status: "" as const, comment: "" }]])).sendBlocked).toBeNull();
  });

  it("holds a quote whose buying line's supplier a manager declined: Create shipment trusts this, so a Draft is never Won past it", () => {
    const SUPPLIER = "5b1f3c2e-8d4a-4f6b-9c1e-2a3b4c5d6e7f";
    const data = { ...ready, customerId: CUSTOMER, buyingLines: [{ type: "Air freight", supplier: "Bad Bank Air", supplierCustomerId: SUPPLIER, amount: 100 }] };
    const states = new Map([
      [CUSTOMER, { companyName: "ACME s.r.o.", status: "" as const, comment: "" }],
      [SUPPLIER, { companyName: "Bad Bank Air", status: "declined" as const, comment: "bad bank" }],
    ]);
    expect(toItem(row({ data }), emails, manager, NOW, undefined, states).sendBlocked).toBe("A manager declined the supplier Bad Bank Air (bad bank) — pick another supplier on its buying line");
    // A supplier only typed holds it too, as the transition does.
    const typed = { ...ready, buyingLines: [{ type: "Air freight", supplier: "Somebody Air", amount: 100 }] };
    expect(toItem(row({ data: typed }), emails, manager, NOW, undefined, new Map()).sendBlocked).toMatch(/is only typed/);
  });

  it("holds a quote linked to companies whose standing could not be read, rather than let it through", () => {
    const data = { ...ready, customerId: CUSTOMER };
    expect(toItem(row({ data }), emails, manager, NOW, undefined, STATES_UNAVAILABLE).sendBlocked).toMatch(/could not be read/);
    // A linked company missing from the answer (the quote changed since it was read) is no pass either.
    expect(toItem(row({ data }), emails, manager, NOW, undefined, new Map()).sendBlocked).toMatch(/could not be read/);
  });
});

describe("shownDocument (mock council S4-1)", () => {
  const OLD_POL = "Shanghai Hongqiao International Apt (CNSHA)";

  it("shows a sea quote's carrier-code port by its port name, leaving the stored row as it is", () => {
    const data = { serviceType: "Sea FCL", pol: OLD_POL, pod: "Hamburg (DEHAM)" };
    const item = toItem(row({ data }), emails, manager, NOW);
    expect(item.data).toMatchObject({ serviceType: "Sea FCL", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)" });
    expect(data.pol).toBe(OLD_POL);
  });

  it("keeps the airport by air and an unset mode, and hands out an unchanged document as it is", () => {
    const air = { serviceType: "Air", pol: OLD_POL };
    expect(shownDocument(air)).toBe(air);
    const none = { pol: OLD_POL };
    expect(shownDocument(none)).toBe(none);
    const sea = { serviceType: "Sea LCL", pol: "Shanghai (CNSHA)", pod: 7 };
    expect(shownDocument(sea)).toBe(sea);
    expect(shownDocument(null)).toBe(null);
    expect(shownDocument({ serviceType: "Sea LCL", pod: OLD_POL })).toEqual({ serviceType: "Sea LCL", pod: "Shanghai (CNSHA)" });
  });
});
