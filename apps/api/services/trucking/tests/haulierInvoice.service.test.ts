import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Haulier invoices run for real against in-memory repositories (no database): exact matching,
// the VAT block nobody can override, manager approval / rejection with reasons, duplicates, a
// trip on two invoices, the real cost to Road jobs (and not to internal ones), and candidates.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({
  customers: { _internalHaulierList: vi.fn(), _internalScreeningOf: vi.fn(async ({ customerIds }: { customerIds: string[] }) => ({ parties: customerIds.map((id) => ({ id, companyName: "", result: "clear", screenedAt: new Date().toISOString() })) })) },
  shipments: { _internalShipmentBasics: vi.fn() },
  // The ČNB rate an EUR invoice's 50,000 CZK is counted at (none unless a test gives one).
  fx: { fxResolve: vi.fn(async () => ({ rate: null, date: "", fixingDate: null })) },
}));
vi.mock("../db/db", () => ({ db: {}, inTx: async <T>(work: (tx: unknown) => Promise<T>) => work({ fake: "tx" }) }));
vi.mock("../storage/documentBucket", () => ({ truckingDocumentBucket: { upload: vi.fn(async () => undefined), remove: vi.fn(async () => undefined), download: vi.fn(async () => Buffer.from("%PDF-1.4 x")) } }));
vi.mock("../services/truckingOutbox.service", () => ({
  deliverDue: vi.fn(async () => ({ sent: 0, retry: 0, failed: 0 })),
  addUnsentReasons: vi.fn(async (_companyId: string, items: unknown[]) => items),
}));
vi.mock("../services/settings.service", () => ({ settingsService: { get: vi.fn(), vehicleCodes: vi.fn(async () => []) } }));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Jana Nováková") }));

// The rows the fakes keep (only the columns they read are typed).
interface InvRow {
  id: string;
  status: string;
  haulierCustomerId: string;
  invoiceNumberKey: string;
  invoiceNumber: string;
  version: number;
  fileStorageKey: string | null;
  [column: string]: unknown;
}
interface LineRow {
  id: string;
  invoiceId: string;
  live: boolean;
  deletedAt: Date | null;
  targetKind: string;
  targetId: string;
  allocations?: unknown;
  [column: string]: unknown;
}
interface TripRow {
  id: string;
  ref: string;
  kind: string;
  status: string;
  haulierCustomerId: string;
  cancelledAt: Date | null;
  plannedPickupDate: string;
  buy: unknown;
}
interface LegRow {
  id: string;
  tripId: string | null;
  consignmentId: string;
  kind: string;
  status: string;
  costShareCzk: number | null;
  haulierCustomerId: string | null;
  buy: unknown;
}
interface ConsignmentRow {
  id: string;
  ref: string;
  shipmentId: string;
  tripId: string | null;
  cancelledAt: Date | null;
  deliveredAt: Date | null;
  pickupDate: string;
}
interface OutboxRow {
  kind: string;
  shipmentId: string;
  payload: { sourceRef: string; realLines: { amount: number }[] };
  [column: string]: unknown;
}

// Since when payments are noted (trucking migration 0013); null = no row (every invoice counts as tracked).
const trackingSince = vi.hoisted(() => ({ value: null as Date | null }));
const mem = vi.hoisted(() => ({
  invoices: [] as InvRow[],
  lines: [] as LineRow[],
  trips: [] as TripRow[],
  legs: [] as LegRow[],
  consignments: [] as ConsignmentRow[],
  profiles: new Map<string, Record<string, unknown>>(),
  outbox: [] as OutboxRow[],
  events: [] as Record<string, unknown>[],
}));

vi.mock("../repositories/haulier.repository", () => ({
  haulierRepository: {
    find: vi.fn(async (_c: string, id: string) => (mem.profiles.has(id) ? { profile: mem.profiles.get(id), lanes: [] } : null)),
    findMany: vi.fn(async (_c: string, ids: string[]) => ids.filter((id) => mem.profiles.has(id)).map((id) => ({ profile: mem.profiles.get(id), lanes: [] }))),
  },
}));
vi.mock("../repositories/trip.repository", () => ({
  tripRepository: {
    find: vi.fn(async (_c: string, id: string) => mem.trips.find((t) => t.id === id) ?? null),
    findMany: vi.fn(async (_c: string, ids: string[]) => mem.trips.filter((t) => ids.includes(t.id))),
  },
}));
vi.mock("../repositories/leg.repository", () => ({
  legRepository: {
    find: vi.fn(async (_c: string, id: string) => mem.legs.find((l) => l.id === id) ?? null),
    findMany: vi.fn(async (_c: string, ids: string[]) => mem.legs.filter((l) => ids.includes(l.id))),
    forTrips: vi.fn(async (_c: string, ids: string[]) => mem.legs.filter((l) => !!l.tripId && ids.includes(l.tripId))),
  },
}));
vi.mock("../repositories/consignment.repository", () => ({
  consignmentRepository: {
    findMany: vi.fn(async (_c: string, ids: string[]) => mem.consignments.filter((c) => ids.includes(c.id))),
    findByTrip: vi.fn(async (_c: string, tripId: string) => mem.consignments.find((c) => c.tripId === tripId) ?? null),
    findByTrips: vi.fn(async (_c: string, tripIds: string[]) => mem.consignments.filter((c) => !!c.tripId && tripIds.includes(c.tripId))),
    addNotice: vi.fn(async (_tx: unknown, _c: string, id: string, notice: { key: string }) => {
      const c = mem.consignments.find((x) => x.id === id) as unknown as { notices?: { key: string }[] } | undefined;
      if (!c || (c.notices ?? []).some((n) => n.key === notice.key)) return false;
      c.notices = [...(c.notices ?? []), notice];
      return true;
    }),
  },
}));
// The delivery exceptions open per consignment (none unless a test opens one).
const openExceptions = vi.hoisted(() => new Map<string, number>());
// The exceptions open on a pick-up leg, by leg id (Test Council S6-02).
const openOnLegs = vi.hoisted(() => new Map<string, number>());
vi.mock("../repositories/exception.repository", () => ({
  exceptionRepository: {
    openCounts: vi.fn(async (_c: string, ids: string[]) => new Map(ids.filter((id) => openExceptions.has(id)).map((id) => [id, openExceptions.get(id)!]))),
    openOnLegs: vi.fn(async (_c: string, ids: string[]) => new Map(ids.filter((id) => openOnLegs.has(id)).map((id) => [id, openOnLegs.get(id)!]))),
  },
}));
// The consignments with a POD file on record: all of them unless a test takes one away (Test Council S6-Q2 (c)).
const noPodFile = vi.hoisted(() => new Set<string>());
vi.mock("../repositories/truckingDocument.repository", () => ({
  truckingDocumentRepository: { withPod: vi.fn(async (_c: string, ids: string[]) => new Set(ids.filter((id) => !noPodFile.has(id)))) },
}));
vi.mock("../repositories/truckingOutbox.repository", () => ({
  truckingOutboxRepository: { enqueue: vi.fn(async (_tx: unknown, _c: string, rows: unknown[]) => void mem.outbox.push(...(rows as OutboxRow[]))) },
}));
vi.mock("../repositories/event.repository", () => ({ appendEvent: vi.fn(async (_tx: unknown, _c: string, e: Record<string, unknown>) => void mem.events.push(e)),
  lastInvoicePaidEvent: vi.fn(async (_c: string, _h: string, id: string) => [...mem.events].reverse().find((e: Record<string, unknown>) => e.kind === "haulier_invoice_paid" && (e.payload as { facts: { invoiceId: string } }).facts.invoiceId === id) ?? null),
}));

// The invoice repository as the database would behave, unique indexes included.
vi.mock("../repositories/haulierInvoice.repository", () => {
  const unique = (err: string) => Object.assign(new Error(err), { cause: { code: "23505" } });
  const checkUnique = () => {
    const live = mem.invoices.filter((i) => i.status !== "REJECTED");
    const keys = live.map((i) => `${i.haulierCustomerId}|${i.invoiceNumberKey}`);
    if (new Set(keys).size !== keys.length) throw unique("number");
    // A credit note's lines give back on a target: never its one live invoice line.
    const targets = mem.lines.filter((l) => l.live && !l.deletedAt && !l.credit).map((l) => `${l.targetKind}|${l.targetId}`);
    if (new Set(targets).size !== targets.length) throw unique("target");
  };
  const linesOf = (id: string) => mem.lines.filter((l) => l.invoiceId === id && !l.deletedAt);
  const addLines = (invoiceId: string, rows: Record<string, unknown>[]) =>
    rows.map((l) => {
      const row = { ...l, id: randomUUID(), invoiceId, createdAt: new Date(), deletedAt: null } as unknown as LineRow;
      mem.lines.push(row);
      return row;
    });
  return {
    haulierInvoiceRepository: {
      paymentTrackingSince: vi.fn(async () => trackingSince.value),
      lockBankEntry: vi.fn(async (_tx: unknown, _c: string, entryId: string) => mem.invoices.filter((i) => i.paidBankEntryId === entryId)),
      forBank: vi.fn(async () => mem.invoices),
      paidFromBankNamed: vi.fn(async () => mem.invoices),
      viewCounts: vi.fn(async () => ({ toPay: 0, overdue: 0, notInPohoda: 0 })),
      lockHaulier: vi.fn(async () => undefined),
      findByNumber: vi.fn(async (_tx: unknown, _c: string, h: string, key: string, except?: string) =>
        mem.invoices.find((i) => i.haulierCustomerId === h && i.invoiceNumberKey === key && i.status !== "REJECTED" && i.id !== except) ?? null,
      ),
      targetUses: vi.fn(async (_c: string, targets: { kind: string; id: string }[], except?: string) =>
        mem.lines
          .filter((l) => l.live && !l.deletedAt && !l.credit && l.invoiceId !== except && targets.some((t) => t.kind === l.targetKind && t.id === l.targetId))
          .map((l) => {
            const inv = mem.invoices.find((i) => i.id === l.invoiceId)!;
            return { targetKind: l.targetKind, targetId: l.targetId, invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, status: inv.status };
          }),
      ),
      creditsFor: vi.fn(async (_c: string, targets: { kind: string; id: string }[], except?: string) => {
        const out = new Map<string, { approved: number; open: number }>();
        for (const l of mem.lines.filter((x) => x.live && !x.deletedAt && x.credit && x.invoiceId !== except && targets.some((t) => t.kind === x.targetKind && t.id === x.targetId))) {
          const inv = mem.invoices.find((i) => i.id === l.invoiceId)!;
          if (inv.status === "REJECTED") continue;
          const key = `${l.targetKind}:${l.targetId}`;
          const now = out.get(key) ?? { approved: 0, open: 0 };
          now[inv.status === "APPROVED" ? "approved" : "open"] += l.invoiced as number;
          out.set(key, now);
        }
        return out;
      }),
      creditNotesOf: vi.fn(async (_c: string, ids: string[]) =>
        mem.invoices
          .filter((i) => i.kind === "CREDIT_NOTE" && ids.includes(i.creditsInvoiceId as string) && i.status !== "REJECTED")
          .map((i) => ({ id: i.id, creditsInvoiceId: i.creditsInvoiceId, invoiceNumber: i.invoiceNumber, status: i.status, totalNet: i.totalNet, currency: i.currency })),
      ),
      standingOf: vi.fn(async (_c: string, ids: string[]) => mem.invoices.filter((i) => ids.includes(i.id)).map((i) => ({ id: i.id, status: i.status, paidOn: i.paidOn ?? null }))),
      insert: vi.fn(async (_tx: unknown, values: Record<string, unknown>, lines: Record<string, unknown>[]) => {
        const invoice = { approvedAt: null, approvedBy: null, approvalReason: null, rejectedAt: null, fileName: null, fileStorageKey: null, ...values, id: randomUUID(), createdAt: new Date() } as unknown as InvRow;
        mem.invoices.push(invoice);
        const rows = addLines(invoice.id, lines);
        checkUnique();
        return { invoice, lines: rows };
      }),
      update: vi.fn(async (_tx: unknown, _c: string, id: string, version: number, statuses: string[], values: Record<string, unknown>) => {
        const row = mem.invoices.find((i) => i.id === id);
        if (!row || row.version !== version || !statuses.includes(row.status)) return null;
        Object.assign(row, values, { version: row.version + 1 });
        checkUnique();
        return row;
      }),
      // As the SQL: the mark only while no export filed it, taken back only while it is the mark.
      setPohodaByHand: vi.fn(async (_tx: unknown, _c: string, id: string, version: number, mark: { by: string; reason: string } | null) => {
        const row = mem.invoices.find((i) => i.id === id);
        if (!row || row.version !== version || row.status !== "APPROVED" || (mark ? !!row.pohodaExportedAt : !row.pohodaByHandBy)) return null;
        const values = mark
          ? { pohodaExportedAt: new Date(), pohodaExportId: null, pohodaByHandBy: mark.by, pohodaByHandReason: mark.reason }
          : { pohodaExportedAt: null, pohodaExportId: null, pohodaByHandBy: null, pohodaByHandReason: null };
        Object.assign(row, values, { version: row.version + 1 });
        return row;
      }),
      replaceLines: vi.fn(async (_tx: unknown, _c: string, invoiceId: string, lines: Record<string, unknown>[]) => {
        for (const l of linesOf(invoiceId)) Object.assign(l, { deletedAt: new Date(), live: false });
        const rows = addLines(invoiceId, lines);
        checkUnique();
        return rows;
      }),
      releaseLines: vi.fn(async (_tx: unknown, _c: string, invoiceId: string) => {
        for (const l of linesOf(invoiceId)) l.live = false;
      }),
      setAllocations: vi.fn(async (_tx: unknown, _c: string, lineId: string, allocations: unknown) => {
        mem.lines.find((l) => l.id === lineId)!.allocations = allocations;
      }),
      find: vi.fn(async (_c: string, id: string) => {
        const invoice = mem.invoices.find((i) => i.id === id);
        return invoice ? { invoice, lines: linesOf(id) } : null;
      }),
      statusCounts: vi.fn(async (_c: string, haulierCustomerId?: string) => {
        const n = new Map<string, number>();
        for (const i of mem.invoices.filter((x) => !haulierCustomerId || x.haulierCustomerId === haulierCustomerId)) n.set(i.status, (n.get(i.status) ?? 0) + 1);
        return [...n].map(([status, count]) => ({ status, n: count }));
      }),
      list: vi.fn(async (_c: string, f: { statuses?: string[]; haulierCustomerId?: string }) =>
        mem.invoices
          .filter((i) => (!f.statuses || f.statuses.includes(i.status)) && (!f.haulierCustomerId || i.haulierCustomerId === f.haulierCustomerId))
          .map((invoice) => ({ invoice, lines: linesOf(invoice.id) })),
      ),
      oldestOpen: vi.fn(async (_c: string, statuses: string[], limit: number) =>
        mem.invoices
          .filter((i) => statuses.includes(i.status))
          .sort((x, y) => (x.createdAt as Date).getTime() - (y.createdAt as Date).getTime())
          .slice(0, limit)
          .map((invoice) => ({ invoice, lines: linesOf(invoice.id) })),
      ),
      page: vi.fn(async (_c: string, f: { statuses?: string[]; ids?: string[] }, limit: number, offset: number) => {
        const all = mem.invoices.filter((i) => (!f.statuses && !f.ids) || (f.statuses ?? []).includes(i.status) || (f.ids ?? []).includes(i.id));
        return { stored: all.slice(offset, offset + limit).map((invoice) => ({ invoice, lines: linesOf(invoice.id) })), total: all.length };
      }),
      unpaidApproved: vi.fn(async (_c: string, h: string, limit: number) =>
        mem.invoices
          .filter((i) => i.haulierCustomerId === h && i.status === "APPROVED" && !i.paidOn)
          .sort((a, b) => String(a.dueDate ?? "9999").localeCompare(String(b.dueDate ?? "9999")))
          .slice(0, limit),
      ),
      doneTrips: vi.fn(async (_c: string, h: string) =>
        mem.trips.filter(
          (t) =>
            t.haulierCustomerId === h &&
            ((t.status === "DONE" && !t.cancelledAt && t.buy) ||
              (t.cancelledAt && t.kind === "FTL" && (t as { charges?: { kind: string; haulier: unknown } }).charges?.kind === "CANCELLED" && (t as { charges?: { haulier: unknown } }).charges?.haulier)),
        ),
      ),
      donePartnerLegs: vi.fn(async (_c: string, h: string) =>
        mem.legs
          .filter((l) => l.haulierCustomerId === h && l.kind === "DELIVERY" && !l.tripId && l.status === "DONE" && l.buy)
          .map((leg) => ({ leg, consignment: mem.consignments.find((c) => c.id === leg.consignmentId)! })),
      ),
    },
  };
});

import { APIError } from "encore.dev/api";
import { customers, fx, shipments } from "~encore/clients";
import { APPROVE_NEEDS_PAPERS, COPY_NEEDED, DUZP_NEEDED } from "../lib/haulierInvoiceRules";
import { haulierInvoiceService, POHODA_MARK_CONFLICT, TARGETS_CHANGED } from "../services/haulierInvoice.service";
import { haulierInvoiceRepository } from "../repositories/haulierInvoice.repository";
import { setClaimsSource, noClaims, CLAIMS_UNREADABLE } from "../lib/haulierClaims";
import { AMOUNTS_CORRECTED, CLAIMS_NOT_READ, FIGURES_CHANGED, FOUR_EYES } from "../lib/haulierInvoiceRules";
import type { HaulierInvoiceInput } from "../interfaces/haulierInvoice.interfaces";
import type { PriceSnapshot } from "../interfaces/interfaces";

const COMPANY = "00000000-0000-0000-0000-000000000001";
const U = "00000000-0000-0000-0000-000000000002";
const H = "00000000-0000-0000-0000-0000000000a1";
const H2 = "00000000-0000-0000-0000-0000000000a2";
const S_ROAD = "00000000-0000-0000-0000-0000000000d1";
const S_ROAD2 = "00000000-0000-0000-0000-0000000000d2";
const S_OPS = "00000000-0000-0000-0000-0000000000d3";
const ACCOUNT = "19-2000145399/0800";

const user = { userID: U, companyID: COMPANY, role: "user" };
// Another person than `user` (who enters the invoices): the payment needs four eyes.
const M = "00000000-0000-0000-0000-000000000003";
const manager = { userID: M, companyID: COMPANY, role: "manager" };
const admin = { userID: U, companyID: COMPANY, role: "admin" };

const snapshot = (amounts: number[], currency: "CZK" | "EUR" = "CZK"): PriceSnapshot => ({
  source: "TARIFF",
  tariffId: null,
  tariffVersionId: null,
  versionNo: null,
  tariffName: "Buy",
  serviceLevel: null,
  currency,
  total: amounts.reduce((a, b) => a + b, 0),
  totalCzk: amounts.reduce((a, b) => a + b, 0),
  lines: amounts.map((amount, i) => ({ code: `L${i}`, label: `Line ${i}`, qty: 1, unit: "trip", unitPrice: amount, amount })),
  ratedAt: "2026-10-01T00:00:00Z",
  overrideReason: null,
});

const profile = (over: Record<string, unknown> = {}) => ({
  customerId: H,
  insurer: "",
  insurancePolicyNo: "",
  insuranceLimit: null,
  insuranceCurrency: "EUR",
  insuranceValidTo: null,
  licenceNo: "",
  licenceValidTo: null,
  licenceUnlimited: true,
  adrCapable: false,
  vehicleTypes: [],
  paymentDays: 30,
  currency: "CZK",
  vatUnreliable: false,
  bankAccountPublished: true,
  bankAccounts: [ACCOUNT],
  // Checked today: a check covers an approval or a payment for 7 days (Owl Council 3, D14 (a)).
  vatCheckedAt: CHECKED_TODAY,
  costSplitBasis: "chargeable_weight",
  blocked: false,
  blockReason: "",
  blockedAt: null,
  blockedBy: null,
  notes: "",
  version: 3,
  ...over,
});

/** Today in Prague: the test haulier's VAT register was checked today. */
const CHECKED_TODAY = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Prague" });

let FTL: string;
let LTL: string;
let LEG: string;

function seed() {
  FTL = randomUUID();
  LTL = randomUUID();
  LEG = randomUUID();
  const checked = { podReceivedAt: new Date("2026-10-05T12:00:00Z"), podCheckedAt: new Date("2026-10-05T13:00:00Z") };
  const c1 = { id: randomUUID(), ref: "TCZ2026000001", shipmentId: S_ROAD, tripId: FTL, cancelledAt: null, deliveredAt: new Date("2026-10-05T10:00:00Z"), pickupDate: "2026-10-04", ...checked };
  // Both came in on the pick-up run and were gated in by our warehouse: the run's proof (Test Council S6-02).
  const gatedIn = { gateInAt: new Date("2026-10-06T15:00:00Z") };
  const c2 = { id: randomUUID(), ref: "TCZ2026000002", shipmentId: S_ROAD2, tripId: null, cancelledAt: null, deliveredAt: null, pickupDate: "2026-10-06", podReceivedAt: null, podCheckedAt: null, ...gatedIn };
  const c3 = { id: randomUUID(), ref: "TCZ2026000003", shipmentId: S_OPS, tripId: null, cancelledAt: null, deliveredAt: new Date("2026-10-08T09:00:00Z"), pickupDate: "2026-10-06", ...checked, ...gatedIn };
  mem.consignments.push(c1, c2, c3);
  mem.trips.push(
    { id: FTL, ref: "LCZ2026000001", kind: "FTL", status: "DONE", haulierCustomerId: H, cancelledAt: null, plannedPickupDate: "2026-10-04", buy: snapshot([9000, 1000]) },
    { id: LTL, ref: "LCZ2026000002", kind: "PICKUP_RUN", status: "DONE", haulierCustomerId: H, cancelledAt: null, plannedPickupDate: "2026-10-06", buy: snapshot([1000]) },
    { id: randomUUID(), ref: "LCZ2026000003", kind: "FTL", status: "IN_TRANSIT", haulierCustomerId: H, cancelledAt: null, plannedPickupDate: "2026-10-09", buy: snapshot([500]) },
    { id: randomUUID(), ref: "LCZ2026000004", kind: "FTL", status: "DONE", haulierCustomerId: H2, cancelledAt: null, plannedPickupDate: "2026-10-04", buy: snapshot([700]) },
  );
  mem.legs.push(
    // The LTL pick-up run carries a Road job (2 legs worth 600) and an Operations job (400).
    { id: randomUUID(), tripId: LTL, consignmentId: c2.id, kind: "PICKUP", status: "DONE", costShareCzk: 600, haulierCustomerId: null, buy: null },
    { id: randomUUID(), tripId: LTL, consignmentId: c3.id, kind: "PICKUP", status: "DONE", costShareCzk: 400, haulierCustomerId: null, buy: null },
    { id: LEG, tripId: null, consignmentId: c3.id, kind: "DELIVERY", status: "DONE", costShareCzk: null, haulierCustomerId: H, buy: snapshot([800]) },
  );
}

// The gross total follows the net and VAT given (net + VAT = gross is checked on save).
const invoice = (over: Partial<HaulierInvoiceInput> = {}): HaulierInvoiceInput => ({
  haulierCustomerId: H,
  invoiceNumber: "FV 2026/101",
  issueDate: "2026-10-10",
  dueDate: "2026-11-09",
  duzp: "2026-10-09",
  currency: "CZK",
  totalNet: 10000,
  vatAmount: 2100,
  bankAccount: "CZ65 0800 0000 1920 0014 5399",
  lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10000, note: "" }],
  // The invoice's copy: no payment is approved without it (Owl Council 3, F7).
  fileName: "invoice.pdf",
  fileBase64: Buffer.from("%PDF-1.4 x").toString("base64"),
  ...over,
  totalGross: over.totalGross ?? Math.round(((over.totalNet ?? 10000) + (over.vatAmount ?? 2100)) * 100) / 100,
});

beforeEach(() => {
  vi.clearAllMocks();
  openExceptions.clear();
  openOnLegs.clear();
  noPodFile.clear();
  mem.invoices = [];
  mem.lines = [];
  mem.trips = [];
  mem.legs = [];
  mem.consignments = [];
  mem.outbox = [];
  mem.events = [];
  mem.profiles = new Map([[H, profile()]]);
  setClaimsSource(noClaims);
  seed();
  vi.mocked(customers._internalHaulierList).mockImplementation((async ({ ids }: { ids?: string[] }) => ({
    hauliers: [
      { id: H, companyName: "Bravo Trans", ico: "1", dic: "CZ1", city: "Brno", country: "CZ" },
      { id: H2, companyName: "Gama", ico: "2", dic: "CZ2", city: "Praha", country: "CZ" },
    ].filter((h) => !ids || ids.includes(h.id)),
  })) as never);
  vi.mocked(shipments._internalShipmentBasics).mockImplementation((async ({ ids }: { ids: string[] }) => ({
    shipments: ids.map((id) => ({ id, jobNumber: id.slice(-4), department: id === S_OPS ? "Operations" : "Road Department" })),
  })) as never);
});

describe("matching", () => {
  it("approves an exact match automatically and sends the real cost to the Road job's trip rows", async () => {
    const inv = await haulierInvoiceService.create(user, invoice());
    expect(inv).toMatchObject({
      status: "APPROVED",
      invoiceNumber: "FV 2026/101",
      bankAccount: ACCOUNT,
      bankAccountCheck: { published: true, checkedAt: CHECKED_TODAY },
      difference: 0,
      blockReasons: [],
      approval: { byName: "Exact match (automatic)" },
      lines: [{ target: { kind: "TRIP", id: FTL, ref: "LCZ2026000001" }, expected: 10000, claimed: 0, invoiced: 10000, difference: 0 }],
    });
    expect(mem.outbox).toEqual([
      expect.objectContaining({
        kind: "real_costs",
        shipmentId: S_ROAD,
        payload: {
          sourceRef: `trucking:trip:${FTL}`,
          realLines: [
            { description: "LCZ2026000001 · Line 0", amount: 9000, currency: "CZK", invoiceNumber: "FV 2026/101" },
            { description: "LCZ2026000001 · Line 1", amount: 1000, currency: "CZK", invoiceNumber: "FV 2026/101" },
          ],
        },
      }),
    ]);
    expect(mem.events.map((e) => e.kind)).toEqual(["haulier_invoice_entered", "haulier_invoice_approved"]);
  });

  it("needs approval for any difference, and sends nothing until approved", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 10000.5, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10000.5, note: "" }] }));
    expect(inv).toMatchObject({ status: "NEEDS_APPROVAL", difference: 0.5, approval: null, lines: [{ difference: 0.5 }] });
    expect(mem.outbox).toEqual([]);
  });

  it("needs approval when the net total does not match the lines", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 10100 }));
    expect(inv).toMatchObject({ status: "NEEDS_APPROVAL", difference: 100, lines: [{ difference: 0 }] });
  });

  it("says the total matches but the lines do not, never \"difference 0.00\", in the history", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 10000, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10100, note: "" }] }));
    expect(inv).toMatchObject({ status: "NEEDS_APPROVAL", difference: 0, lines: [{ difference: 100 }] });
    const summary = String((mem.events[0]!.payload as { summary: string }).summary);
    expect(summary).toMatch(/entered: the total matches but the lines do not: Line 1: invoiced more than expected by 100\.00; .*needs a manager's approval/);
    expect(summary).not.toMatch(/difference 0\.00/);
  });

  it("expects the cost less what is claimed against the haulier and accepted", async () => {
    setClaimsSource({ claimsFor: async () => new Map([[FTL, { accepted: 1500, open: 0 }]]) });
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 8500, vatAmount: 1785, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 8500, note: "" }] }));
    expect(inv).toMatchObject({ status: "APPROVED", lines: [{ expected: 8500, claimed: 1500, difference: 0 }] });
  });

  it("refuses a trip that is not done, of another haulier, or priced in another currency", async () => {
    const running = mem.trips.find((t) => t.ref === "LCZ2026000003")!;
    const other = mem.trips.find((t) => t.ref === "LCZ2026000004")!;
    await expect(haulierInvoiceService.create(user, invoice({ lines: [{ targetKind: "TRIP", targetId: running.id, invoiced: 500, note: "" }] }))).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringMatching(/not done/) });
    await expect(haulierInvoiceService.create(user, invoice({ lines: [{ targetKind: "TRIP", targetId: other.id, invoiced: 700, note: "" }] }))).rejects.toMatchObject({ message: expect.stringMatching(/another haulier/) });
    await expect(haulierInvoiceService.create(user, invoice({ currency: "EUR" }))).rejects.toMatchObject({ message: expect.stringMatching(/priced in CZK/) });
  });
});

describe("VAT block: nobody can approve", () => {
  const cases: [string, Record<string, unknown>, RegExp][] = [
    ["unreliable VAT payer", { vatUnreliable: true }, /unreliable VAT payer/],
    ["account not published", { bankAccountPublished: false }, /not marked as published/],
    ["account not in the list", { bankAccounts: ["DE89370400440532013000"] }, /is not one of the haulier's accounts/],
    ["haulier blocked", { blocked: true, blockReason: "Claims" }, /blocked: Claims/],
  ];
  for (const [what, over, why] of cases) {
    it(`blocks the invoice when ${what}, even on an exact match; manager and admin are refused`, async () => {
      mem.profiles.set(H, profile(over));
      const inv = await haulierInvoiceService.create(user, invoice());
      expect(inv.status).toBe("BLOCKED");
      expect(inv.blockReasons).toEqual([expect.stringMatching(why)]);
      expect(mem.outbox).toEqual([]);
      for (const who of [manager, admin]) {
        await expect(haulierInvoiceService.approve(who, inv.id, "Pay anyway please")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(why) });
      }
      expect(mem.invoices[0]!.status).toBe("BLOCKED");
      expect(mem.outbox).toEqual([]);
    });
  }

  it("a haulier blocked for its work or its papers is still paid, by a manager; one blocked for fraud is not, reason or no reason (Owl Council 4, K23)", async () => {
    for (const blockKind of ["QUALITY", "PAPERS"]) {
      mem.invoices = [];
      mem.lines = [];
      mem.profiles.set(H, profile({ blocked: true, blockKind, blockReason: "Late twice" }));
      const held = await haulierInvoiceService.create(user, invoice());
      expect(held).toMatchObject({ status: "NEEDS_APPROVAL", blockReasons: [], holdReasons: [expect.stringContaining("blocked: Late twice")] });
      expect((await haulierInvoiceService.approve(manager, held.id, "The work was done")).status).toBe("APPROVED");
    }
    const id = mem.invoices[0]!.id;
    mem.profiles.set(H, profile({ blocked: true, blockKind: "FRAUD", blockReason: "False POD" }));
    await expect(haulierInvoiceService.markPaid(manager, id, undefined, "Pay it all the same")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("blocked for fraud") });
    mem.invoices = [];
    mem.lines = [];
    expect((await haulierInvoiceService.create(user, invoice())).status).toBe("BLOCKED");
  });

  it("a haulier without a profile is blocked", async () => {
    mem.profiles.clear();
    expect((await haulierInvoiceService.create(user, invoice())).status).toBe("BLOCKED");
  });

  it("once the profile is fixed, a manager may approve a blocked invoice (checked again now)", async () => {
    mem.profiles.set(H, profile({ bankAccounts: [] }));
    const inv = await haulierInvoiceService.create(user, invoice());
    mem.profiles.set(H, profile());
    const approved = await haulierInvoiceService.approve(manager, inv.id, "Account confirmed in the register");
    expect(approved).toMatchObject({ status: "APPROVED", blockReasons: [], approval: { byName: "Jana Nováková", reason: "Account confirmed in the register" } });
    expect(mem.outbox).toHaveLength(1);
  });

  it("shows a blocked invoice as waiting for approval once the profile is fixed (no re-save), never approved by itself", async () => {
    mem.profiles.set(H, profile({ vatUnreliable: true }));
    const inv = await haulierInvoiceService.create(user, invoice());
    expect(inv.status).toBe("BLOCKED");
    mem.profiles.set(H, profile());
    expect(await haulierInvoiceService.get(user, inv.id)).toMatchObject({ status: "NEEDS_APPROVAL", blockReasons: [], approval: null });
    expect((await haulierInvoiceService.list(user, { status: "NEEDS_APPROVAL" })).invoices.map((i) => i.id)).toEqual([inv.id]);
    expect((await haulierInvoiceService.list(user, { status: "BLOCKED" })).invoices).toEqual([]);
    expect(mem.outbox).toEqual([]);
    // Failing the check again blocks it again on read.
    mem.profiles.set(H, profile({ vatUnreliable: true }));
    expect(await haulierInvoiceService.get(user, inv.id)).toMatchObject({ status: "BLOCKED", blockReasons: [expect.stringMatching(/unreliable VAT payer/)] });
  });
});

describe("approve and reject", () => {
  it("only a manager approves, with a reason; then the real cost goes out", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 10200, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10200, note: "waiting" }] }));
    await expect(haulierInvoiceService.approve(user, inv.id, "Waiting time agreed")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(haulierInvoiceService.approve(manager, inv.id, "ok")).rejects.toMatchObject({ code: "invalid_argument" });
    // 200 above the expected cost: who carries it is asked (Owl Council 3, F8).
    await expect(haulierInvoiceService.approve(manager, inv.id, "Waiting time agreed")).rejects.toMatchObject({ message: expect.stringContaining("recharged to the customer, claimed back") });
    const approved = await haulierInvoiceService.approve(manager, inv.id, "Waiting time agreed", { action: "ABSORB" });
    expect(approved).toMatchObject({ status: "APPROVED", approval: { reason: "Waiting time agreed" }, differenceDecision: { action: "ABSORB", amount: 200, currency: "CZK", chargeCode: null } });
    expect(mem.outbox[0]!.payload.realLines.map((l: { amount: number }) => l.amount)).toEqual([9180, 1020]);
    await expect(haulierInvoiceService.approve(manager, inv.id, "Again please")).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(haulierInvoiceService.reject(manager, inv.id, "Too late now")).rejects.toMatchObject({ code: "failed_precondition" });
    expect(mem.events.at(-1)).toMatchObject({ kind: "haulier_invoice_approved", customerId: H, payload: { reason: "Waiting time agreed" } });
  });

  it("what is above the expected cost is recharged to the customer under its code, or claimed back with a notice for the credit note (F8)", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 10200, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10200, note: "waiting" }] }));
    await expect(haulierInvoiceService.approve(manager, inv.id, "Waiting time agreed", { action: "RECHARGE" })).rejects.toMatchObject({ message: "Choose the charge code the customer is recharged under" });
    const approved = await haulierInvoiceService.approve(manager, inv.id, "Waiting time agreed", { action: "RECHARGE", chargeCode: "waiting_time" });
    expect(approved.differenceDecision).toMatchObject({ action: "RECHARGE", chargeCode: "waiting_time", amount: 200 });
    const recharge = mem.outbox.find((r) => r.kind === "costs")!;
    expect(recharge.payload).toMatchObject({ sourceRef: expect.stringMatching(/^trucking:recharge:/), buying: [], selling: [{ chargeCode: "waiting_time", amount: 200, currency: "CZK" }] });
    expect((recharge.payload as unknown as { selling: { description: string }[] }).selling[0]!.description).toContain(`Extra haulier charge (${approved.invoiceNumber}`);

    const other = await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 9", totalNet: 1100, lines: [{ targetKind: "TRIP", targetId: LTL, invoiced: 1100, note: "" }] }));
    await expect(haulierInvoiceService.approve(manager, other.id, "Extra pallets", { action: "RECHARGE", chargeCode: "road_freight" })).rejects.toMatchObject({ message: expect.stringContaining("cannot be recharged") });
    await haulierInvoiceService.approve(manager, other.id, "Extra pallets", { action: "CLAIM" });
    expect(mem.events.find((e) => e.kind === "haulier_credit_needed")).toBeTruthy();
  });

  it("pays no haulier the sanctions screening found, or whose screening cannot be read: held, and refused at approval (C7)", async () => {
    vi.mocked(customers._internalScreeningOf).mockResolvedValue({ parties: [{ id: H, companyName: "Bravo", result: "possible_match", screenedAt: new Date().toISOString() }] } as never);
    const held = await haulierInvoiceService.create(user, invoice());
    expect(held.status).not.toBe("APPROVED");
    expect(held.holdReasons).toContainEqual(expect.stringContaining("its sanctions screening found a possible match"));
    await expect(haulierInvoiceService.approve(manager, held.id, "Looks fine to me")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("possible match") });
    vi.mocked(customers._internalScreeningOf).mockRejectedValue(new Error("customers down"));
    await expect(haulierInvoiceService.approve(manager, held.id, "Looks fine to me")).rejects.toMatchObject({ message: expect.stringContaining("could not be read") });
    vi.mocked(customers._internalScreeningOf).mockReset();
    vi.mocked(customers._internalScreeningOf).mockImplementation((async ({ customerIds }: { customerIds: string[] }) => ({
      parties: customerIds.map((id) => ({ id, companyName: "", result: "clear", screenedAt: new Date().toISOString() })),
    })) as never);
  });

  it("only a manager rejects, with a reason; the trip may then go on another invoice", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 12000, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 12000, note: "" }] }));
    await expect(haulierInvoiceService.reject(user, inv.id, "Wrong price")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(haulierInvoiceService.reject(manager, inv.id, " ")).rejects.toMatchObject({ code: "invalid_argument" });
    const rejected = await haulierInvoiceService.reject(manager, inv.id, "Wrong price");
    expect(rejected).toMatchObject({ status: "REJECTED", approval: null, rejection: { byName: "Jana Nováková", at: expect.any(String), reason: "Wrong price" } });
    expect((await haulierInvoiceService.get(user, inv.id)).rejection).toEqual(rejected.rejection);
    expect((await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/102" }))).status).toBe("APPROVED");
  });

  it("only a manager notes an approved invoice as paid, on a day not after today, once; taking it back needs a reason", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/201" }));
    expect(inv.status).toBe("APPROVED");
    expect(inv.payment).toBeNull();
    await expect(haulierInvoiceService.markPaid(user, inv.id, undefined)).rejects.toMatchObject({ code: "permission_denied" });
    await expect(haulierInvoiceService.markPaid(manager, inv.id, "2999-01-01")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(haulierInvoiceService.markPaid(manager, inv.id, "1.11.2026")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(haulierInvoiceService.markPaid(manager, inv.id, "2026-02-30")).rejects.toMatchObject({ code: "invalid_argument" });
    // Not before the invoice was issued (10 Oct).
    await expect(haulierInvoiceService.markPaid(manager, inv.id, "2026-10-09")).rejects.toMatchObject({ code: "invalid_argument", message: "The day it was paid cannot be before the invoice was issued (2026-10-10)" });
    const paid = await haulierInvoiceService.markPaid(manager, inv.id, "2026-10-20");
    expect(paid.payment).toMatchObject({ paidOn: "2026-10-20", byName: "Jana Nováková", reason: null });
    expect(mem.events.at(-1)).toMatchObject({ kind: "haulier_invoice_paid", customerId: H });
    await expect(haulierInvoiceService.markPaid(manager, inv.id, undefined)).rejects.toMatchObject({ code: "failed_precondition" });

    await expect(haulierInvoiceService.markUnpaid(manager, inv.id, " ")).rejects.toMatchObject({ code: "invalid_argument" });
    const back = await haulierInvoiceService.markUnpaid(manager, inv.id, "Noted on the wrong invoice");
    expect(back.payment).toBeNull();
    expect(mem.events.at(-1)).toMatchObject({ kind: "haulier_invoice_unpaid", payload: { reason: "Noted on the wrong invoice" } });
    await expect(haulierInvoiceService.markUnpaid(manager, inv.id, "Again")).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("a bank entry is noted once on the invoices it paid, with the statement; another amount or account asks for a reason (Owl Council 4, step 8)", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/211" }));
    const entry = { id: "7f3b1c2d-0000-4000-8000-000000000001", amount: inv.totalGross, currency: "CZK", day: "2026-10-20", account: inv.bankAccount, text: "Bank statement november.xml" };
    const items = [{ id: inv.id, version: inv.version }];
    await expect(haulierInvoiceService.paidFromBank(user, entry, items)).rejects.toMatchObject({ code: "permission_denied" });
    await expect(haulierInvoiceService.paidFromBank(manager, { ...entry, currency: "EUR" }, items)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("in CZK, the payment in EUR") });
    await expect(haulierInvoiceService.paidFromBank(manager, { ...entry, day: "2026-10-09" }, items)).rejects.toMatchObject({ message: expect.stringContaining("FV 2026/211: The day it was paid cannot be before") });
    await expect(haulierInvoiceService.paidFromBank(manager, entry, [{ id: inv.id, version: inv.version + 1 }])).rejects.toMatchObject({ code: "aborted" });

    const odd = await haulierInvoiceService.paidFromBank(manager, { ...entry, amount: entry.amount - 100, account: "2000145399/0800" }, items);
    expect(odd).toMatchObject({ noted: false, reasons: [expect.stringContaining("100.00 CZK less was paid"), expect.stringContaining("The money went to account 2000145399/0800")] });
    expect((await haulierInvoiceService.get(user, inv.id)).payment).toBeNull();

    expect(await haulierInvoiceService.paidFromBank(manager, entry, items)).toEqual({ noted: true, reasons: [] });
    expect((await haulierInvoiceService.get(user, inv.id)).payment).toMatchObject({ paidOn: "2026-10-20", bank: "Bank statement november.xml" });
    expect(mem.events.at(-1)).toMatchObject({ kind: "haulier_invoice_paid", payload: { summary: expect.stringContaining("(Bank statement november.xml)") } });
    // The same again is done already; another invoice on the same entry is not.
    const events = mem.events.length;
    expect(await haulierInvoiceService.paidFromBank(manager, entry, items)).toEqual({ noted: true, reasons: [] });
    expect(mem.events).toHaveLength(events);

    // Taken back on the invoice, the entry is free again.
    expect((await haulierInvoiceService.markUnpaid(manager, inv.id, "Wrong invoice")).payment).toBeNull();
    expect(mem.invoices.find((i) => i.id === inv.id)).toMatchObject({ paidBankEntryId: null, paidBankText: null });
    const now = await haulierInvoiceService.get(user, inv.id);
    expect(await haulierInvoiceService.paidFromBank(manager, { ...entry, amount: entry.amount - 100 }, [{ id: inv.id, version: now.version }], "The bank kept its fee")).toMatchObject({ noted: true });
    expect(mem.events.at(-1)).toMatchObject({ payload: { reason: "The bank kept its fee", summary: expect.stringContaining("although: The bank paid") } });
    // The reason stands on the invoice, for whoever may see it.
    expect((await haulierInvoiceService.get(user, inv.id)).payment).toMatchObject({ reason: "The bank kept its fee" });
  });

  it("one bank payment pays one haulier: another haulier's invoice or credit note in it is refused, and nothing is noted (review of step 8)", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/213" }));
    const row = mem.invoices.find((i) => i.id === inv.id)!;
    const theirs = { ...row, id: "7f3b1c2d-0000-4000-8000-000000000097", invoiceNumber: "G 2026/1", invoiceNumberKey: "G20261", haulierCustomerId: H2, haulierName: "Gama", totalGross: 1_000 };
    const theirCredit = { ...theirs, id: "7f3b1c2d-0000-4000-8000-000000000098", invoiceNumber: "G-DB 1", invoiceNumberKey: "GDB1", kind: "CREDIT_NOTE" };
    mem.invoices.push(theirs, theirCredit);
    const entry = { id: "7f3b1c2d-0000-4000-8000-000000000003", amount: inv.totalGross - 1_000, currency: "CZK", day: "2026-10-20", account: inv.bankAccount, text: "Bank statement x.xml" };
    // Gama's credit note taken off a payment to Bravo Trans: the sum and Bravo's account agree, and still it is refused.
    await expect(haulierInvoiceService.paidFromBank(manager, entry, [{ id: inv.id, version: inv.version }, { id: theirCredit.id, version: theirCredit.version }])).rejects.toMatchObject({
      code: "failed_precondition",
      message: expect.stringContaining("One payment pays one haulier"),
    });
    // Two hauliers' invoices from an entry that names no account: refused too, with a reason or without.
    const both = [{ id: inv.id, version: inv.version }, { id: theirs.id, version: theirs.version }];
    await expect(haulierInvoiceService.paidFromBank(manager, { ...entry, amount: inv.totalGross + 1_000, account: "" }, both, "Paid together")).rejects.toMatchObject({ code: "failed_precondition" });
    expect(mem.invoices.filter((i) => i.paidOn)).toEqual([]);
    expect(mem.events.filter((e) => e.kind === "haulier_invoice_paid")).toEqual([]);
  });

  it("an entry that paid one invoice already is refused for another", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/212" }));
    const id = "7f3b1c2d-0000-4000-8000-000000000002";
    mem.invoices.push({ ...mem.invoices.find((i) => i.id === inv.id)!, id: "7f3b1c2d-0000-4000-8000-000000000099", invoiceNumber: "FV 2026/OLD", paidOn: "2026-10-20", paidBankEntryId: id });
    const entry = { id, amount: inv.totalGross, currency: "CZK", day: "2026-10-20", account: "", text: "Bank statement x.xml" };
    await expect(haulierInvoiceService.paidFromBank(manager, entry, [{ id: inv.id, version: inv.version }])).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("noted on FV 2026/OLD already") });
  });

  it("says an approved invoice from before payments were noted here is not tracked, until it is marked paid (K2)", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/203" }));
    expect(inv.paymentTracked).toBe(true);
    trackingSince.value = new Date(Date.now() + 60_000);
    try {
      expect((await haulierInvoiceService.get(user, inv.id)).paymentTracked).toBe(false);
      expect((await haulierInvoiceService.markPaid(manager, inv.id, undefined)).paymentTracked).toBe(true);
    } finally {
      trackingSince.value = null;
    }
  });

  // The one overdue rule Trucking, Accounts Payable and Shipments → Managers read (review of system-29).
  it("counts the days overdue only of an approved invoice not paid and tracked here: never of one waiting for approval, a credit note, a paid one or one from before payments were noted", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/204" }));
    expect(inv.status).toBe("APPROVED");
    const row = mem.invoices.find((i) => i.id === inv.id)!;
    row.dueDate = "2026-11-09";
    const as = async (over: Record<string, unknown>) => {
      const before = Object.fromEntries(Object.keys(over).map((k) => [k, row[k]]));
      Object.assign(row, over);
      try {
        return (await haulierInvoiceService.get(manager, inv.id)).daysOverdue;
      } finally {
        Object.assign(row, before);
      }
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      // 11:00 in Prague on 19 November: ten days after the due day.
      vi.setSystemTime(new Date("2026-11-19T10:00:00Z"));
      expect(await as({})).toBe(10);
      expect(await as({ dueDate: "2026-11-19" })).toBe(0);
      expect(await as({ dueDate: null })).toBe(0);
      expect(await as({ status: "NEEDS_APPROVAL" })).toBe(0);
      expect(await as({ kind: "CREDIT_NOTE" })).toBe(0);
      expect(await as({ paidOn: "2026-11-18", paidBy: "Jana" })).toBe(0);
      // Approved before payments were noted here: it may have been paid already, so it is not said to be late.
      trackingSince.value = new Date((row.approvedAt as Date).getTime() + 60_000);
      expect(await as({})).toBe(0);
    } finally {
      trackingSince.value = null;
      vi.useRealTimers();
    }
  });

  it("hands Invoicing each document a statement's money out may have paid, saying whether it is to pay, not approved, noted by hand or paid by one of the entries (Owl Council 4, step 8)", async () => {
    const E = "7f3b1c2d-0000-4000-8000-0000000000e1";
    let n = 0;
    const doc = (over: Record<string, unknown> = {}) =>
      ({
        id: randomUUID(),
        status: "APPROVED",
        kind: "INVOICE",
        haulierCustomerId: H,
        haulierName: "Bravo Trans",
        invoiceNumber: `FV 2026/${++n}`,
        invoiceNumberKey: `FV2026${n}`,
        issueDate: "2026-11-01",
        dueDate: "2026-12-01",
        totalGross: 12_100,
        currency: "CZK",
        bankAccount: ACCOUNT,
        paidOn: null,
        paidBy: null,
        paidBankEntryId: null,
        paidBankText: null,
        version: 2,
        fileStorageKey: null,
        ...over,
      }) as InvRow;
    const toPay = doc();
    const open = doc({ status: "NEEDS_APPROVAL" });
    const byHand = doc({ paidOn: "2026-11-20", paidBy: "Jana" });
    const noted = doc({ kind: "CREDIT_NOTE", totalGross: 1_000, paidOn: "2026-11-21", paidBy: "Petr", paidBankEntryId: E, paidBankText: "Bank statement november.xml" });
    // Paid from an entry the statement does not hold (review of system-29): a second payment of it is to be seen.
    const fromBank = doc({ paidOn: "2026-11-19", paidBy: "Petr", paidBankEntryId: "7f3b1c2d-0000-4000-8000-0000000000e2", paidBankText: "Bank statement october.xml" });
    mem.invoices = [noted, toPay, open, fromBank, byHand];
    const answer = await haulierInvoiceService.bankDocuments(manager, [E, E, "not-an-id"], "2026-11-10");
    expect(haulierInvoiceRepository.forBank).toHaveBeenCalledWith(COMPANY, [E], "2026-11-10", 5001);
    expect(answer.documents.map((d) => [d.id, d.state])).toEqual([
      [noted.id, "noted"],
      [toPay.id, "to_pay"],
      [open.id, "not_approved"],
      [fromBank.id, "from_bank"],
      [byHand.id, "by_hand"],
    ]);
    expect(answer.documents[0]).toMatchObject({ creditNote: true, totalGross: 1_000, paidOn: "2026-11-21", paidBy: "Petr", bankEntryId: E, paidFrom: "Bank statement november.xml" });
    expect(answer.documents[3]).toMatchObject({ paidOn: "2026-11-19", bankEntryId: fromBank.paidBankEntryId, paidFrom: "Bank statement october.xml" });
    expect(answer.documents[4]).toMatchObject({ paidOn: "2026-11-20", paidBy: "Jana", bankEntryId: null, paidFrom: "" });
    expect(answer.documents[1]).toEqual({
      id: toPay.id,
      invoiceNumber: toPay.invoiceNumber,
      haulierCustomerId: H,
      haulierName: "Bravo Trans",
      creditNote: false,
      issueDate: "2026-11-01",
      dueDate: "2026-12-01",
      totalGross: 12_100,
      currency: "CZK",
      bankAccount: ACCOUNT,
      state: "to_pay",
      paidOn: null,
      paidBy: "",
      bankEntryId: null,
      paidFrom: "",
      version: 2,
    });
    expect(answer.cut).toBe(false);
    await expect(haulierInvoiceService.bankDocuments(user, [E], "2026-11-10")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(haulierInvoiceService.bankDocuments(manager, [E], "10.11.2026")).rejects.toMatchObject({ code: "invalid_argument" });

    // More than 5,000 waiting to be paid, or noted as paid lately, than are handed at once: the statement says so.
    const many = (k: number, over: Record<string, unknown> = {}) => Array.from({ length: k }, () => doc(over));
    const cutOf = async (rows: InvRow[]) => {
      vi.mocked(haulierInvoiceRepository.forBank).mockResolvedValueOnce(rows as never);
      return (await haulierInvoiceService.bankDocuments(manager, [], "2026-11-10")).cut;
    };
    expect(await cutOf(many(5000))).toBe(false);
    expect(await cutOf(many(5001))).toBe(true);
    expect(await cutOf(many(5001, { status: "NEEDS_APPROVAL" }))).toBe(true);
    expect(await cutOf(many(5001, { paidOn: "2026-11-20" }))).toBe(true);
    expect(await cutOf([...many(5000), ...many(5000, { paidOn: "2026-11-20" })])).toBe(false);
    expect(await cutOf([...many(4000, { paidOn: "2026-11-20" }), ...many(1001, { paidOn: "2026-11-20", paidBankEntryId: "7f3b1c2d-0000-4000-8000-0000000000e3" })])).toBe(true);
  });

  // Re-review of system-29: a second payment of a document paid from the bank long ago is seen, by what the payment names.
  it("hands the documents paid from a bank entry that the payments name again, by names bounded by the payments", async () => {
    const stored = {
      id: randomUUID(), companyId: COMPANY, status: "APPROVED", kind: "INVOICE", haulierCustomerId: H, haulierName: "Bravo Trans", invoiceNumber: "FV 2026/0400", invoiceNumberKey: "FV2026/0400",
      issueDate: "2026-02-20", dueDate: "2026-03-20", totalGross: 12_100, currency: "CZK", bankAccount: ACCOUNT, paidOn: "2026-03-10", paidBy: "Petr",
      paidBankEntryId: "7f3b1c2d-0000-4000-8000-0000000000e2", paidBankText: "Bank statement march.xml", version: 3, fileStorageKey: null,
    };
    vi.mocked(haulierInvoiceRepository.paidFromBankNamed).mockResolvedValueOnce([stored] as never);
    // What the payments name: each once, and nothing that is not a symbol as paidFromBankNamed compares them.
    const names = { symbols: ["20260400", "20260400", "0020260400", "12345678901", "", "x1", "77", 7] };
    const answer = await haulierInvoiceService.bankNamedDocuments(manager, names as never);
    expect(haulierInvoiceRepository.paidFromBankNamed).toHaveBeenCalledWith(COMPANY, { symbols: ["20260400", "77"] }, 5001);
    expect(answer).toEqual({ cut: false, documents: [expect.objectContaining({ id: stored.id, state: "from_bank", paidOn: "2026-03-10", bankEntryId: stored.paidBankEntryId, paidFrom: "Bank statement march.xml" })] });
    await expect(haulierInvoiceService.bankNamedDocuments(user, names as never)).rejects.toMatchObject({ code: "permission_denied" });
    // More than are handed at once: cut, and the statement says so.
    vi.mocked(haulierInvoiceRepository.paidFromBankNamed).mockResolvedValueOnce(Array.from({ length: 5001 }, () => stored) as never);
    const many = await haulierInvoiceService.bankNamedDocuments(manager, names as never);
    expect([many.cut, many.documents.length]).toEqual([true, 5000]);
  });

  it("hands What we owe a haulier's approved invoices not yet paid, soonest due first, each saying whether its payment is noted here (C-1)", async () => {
    const paid = await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/301" }));
    await haulierInvoiceService.markPaid(manager, paid.id, "2026-10-20");
    await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/302", totalNet: 10200, lines: [{ targetKind: "TRIP", targetId: LTL, invoiced: 1200, note: "" }] }));
    // Our due date: the day we received it plus the haulier's 30 days (Owl Council 3, D12).
    const owed = await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/303", dueDate: null, receivedOn: "2026-10-12", totalNet: 800, vatAmount: 168, lines: [{ targetKind: "PARTNER_LEG", targetId: LEG, invoiced: 800, note: "" }] }));
    expect(owed.status).toBe("APPROVED");
    expect(await haulierInvoiceService.unpaidOf(COMPANY, H)).toEqual({
      invoices: [{ id: owed.id, invoiceNumber: "FV 2026/303", issueDate: "2026-10-10", dueDate: "2026-11-11", totalGross: 968, currency: "CZK", paymentTracked: true, creditNote: false }],
      truncated: false,
    });
    trackingSince.value = new Date(Date.now() + 60_000);
    try {
      expect((await haulierInvoiceService.unpaidOf(COMPANY, H)).invoices.map((i) => i.paymentTracked)).toEqual([false]);
    } finally {
      trackingSince.value = null;
    }
    await expect(haulierInvoiceService.unpaidOf(COMPANY, "nope")).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("refuses to note as paid an invoice that is not approved", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/202", totalNet: 10200, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10200, note: "" }] }));
    expect(inv.status).not.toBe("APPROVED");
    await expect(haulierInvoiceService.markPaid(manager, inv.id, undefined)).rejects.toMatchObject({ code: "failed_precondition", message: "Only an approved invoice can be paid" });
  });

  // Changed for Review 4, M2: this test pinned that an amount corrected to the expected figure approves itself. Once an
  // invoice is saved the page shows what we expect, so an amount changed after that waits for a manager.
  it("a correction is saved with the version read and matched again; a corrected amount never approves itself", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 12000, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 12000, note: "" }] }));
    await expect(haulierInvoiceService.update(user, inv.id, { ...invoice(), version: inv.version + 1 })).rejects.toMatchObject({ code: "aborted" });
    const fixed = await haulierInvoiceService.update(user, inv.id, { ...invoice(), version: inv.version });
    expect(fixed).toMatchObject({ status: "NEEDS_APPROVAL", difference: 0, version: inv.version + 1 });
    expect(fixed.holdReasons).toEqual([AMOUNTS_CORRECTED]);
    await haulierInvoiceService.approve(manager, inv.id, "Compared with the copy: the haulier sent a corrected invoice");
    await expect(haulierInvoiceService.update(user, inv.id, { ...invoice(), version: fixed.version + 1 })).rejects.toMatchObject({ code: "failed_precondition" });
  });

  // Review 4, M2: the reviewer's case. Expected 18,000; the paper says 18,900 (900 waiting nobody agreed).
  it("an invoice typed 18,900 and then edited to the expected 18,000 waits for a manager, also after Check again (Review 4 M2)", async () => {
    mem.trips.find((t) => t.id === FTL)!.buy = snapshot([18000]);
    const typed = invoice({ totalNet: 18900, vatAmount: 3969, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 18900, note: "" }] });
    const saved = await haulierInvoiceService.create(user, typed);
    expect(saved).toMatchObject({ status: "NEEDS_APPROVAL", difference: 900 });
    const { fileName: _f, fileBase64: _b, ...expected } = invoice({ totalNet: 18000, vatAmount: 3780, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 18000, note: "" }] });
    const edited = await haulierInvoiceService.update(user, saved.id, { ...expected, version: saved.version });
    expect(edited).toMatchObject({ status: "NEEDS_APPROVAL", difference: 0, approval: null });
    expect(edited.holdReasons).toContain("The amounts were corrected after the invoice was first saved: a manager must approve the payment, against the copy");
    expect(mem.outbox).toEqual([]);
    // "Check again" changes nothing and does not lose the hold.
    const again = await haulierInvoiceService.update(user, saved.id, { ...expected, version: edited.version });
    expect(again.status).toBe("NEEDS_APPROVAL");
    expect(again.holdReasons).toContain(AMOUNTS_CORRECTED);
  });

  it("a day, the DUZP or the account put right may still approve itself (Review 4 M2)", async () => {
    (mem.consignments.find((c) => c.ref === "TCZ2026000001") as unknown as { podCheckedAt: Date | null }).podCheckedAt = null;
    const held = await haulierInvoiceService.create(user, invoice());
    (mem.consignments.find((c) => c.ref === "TCZ2026000001") as unknown as { podCheckedAt: Date | null }).podCheckedAt = new Date();
    const fixed = await haulierInvoiceService.update(user, held.id, { ...invoice({ duzp: "2026-10-08", dueDate: "2026-11-10" }), version: held.version });
    expect(fixed.status).toBe("APPROVED");
  });

  // The lock review: no other service is asked under the haulier's invoice lock (services/lockOrder.ts).
  it("reads the jobs' claims files before it takes the haulier's lock at an approval, never under it", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 12000, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 12000, note: "" }] }));
    const order: string[] = [];
    setClaimsSource({ claimsFor: async () => (order.push("claims"), new Map()) });
    vi.mocked(haulierInvoiceRepository.lockHaulier).mockImplementation(async () => void order.push("lock"));
    // The approval's event is the last write of its transaction: what is read after it (to show the invoice) is outside the lock.
    const { appendEvent } = await import("../repositories/event.repository");
    const event = vi.mocked(appendEvent).getMockImplementation()!;
    vi.mocked(appendEvent).mockImplementation(async (...args) => (order.push("written"), event(...args)));
    try {
      await haulierInvoiceService.approve(manager, inv.id, "Waiting agreed by phone", { action: "ABSORB" });
    } finally {
      vi.mocked(haulierInvoiceRepository.lockHaulier).mockImplementation(async () => undefined);
      vi.mocked(appendEvent).mockImplementation(event);
    }
    expect(order.slice(0, order.indexOf("lock"))).toContain("claims");
    expect(order.slice(order.indexOf("lock"), order.lastIndexOf("written") + 1)).not.toContain("claims");
  });
});

describe("uniqueness", () => {
  it("refuses an invoice number the haulier already has (any spelling)", async () => {
    await haulierInvoiceService.create(user, invoice());
    await expect(haulierInvoiceService.create(user, invoice({ invoiceNumber: "fv2026/101", lines: [{ targetKind: "PARTNER_LEG", targetId: LEG, invoiced: 800, note: "" }], totalNet: 800 }))).rejects.toMatchObject({
      code: "already_exists",
      message: expect.stringMatching(/FV 2026\/101/),
    });
  });

  it("refuses a trip already on another invoice that is not rejected", async () => {
    await haulierInvoiceService.create(user, invoice({ totalNet: 12000, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 12000, note: "" }] }));
    await expect(haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/999" }))).rejects.toMatchObject({
      code: "already_exists",
      message: "LCZ2026000001 is already on invoice FV 2026/101",
    });
  });

  it("answers already_exists when the unique index catches a save made at the same moment", async () => {
    const { haulierInvoiceRepository } = await import("../repositories/haulierInvoice.repository");
    vi.mocked(haulierInvoiceRepository.targetUses).mockResolvedValueOnce([]);
    await haulierInvoiceService.create(user, invoice());
    vi.mocked(haulierInvoiceRepository.targetUses).mockResolvedValueOnce([]);
    await expect(haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/999" }))).rejects.toMatchObject({ code: "already_exists" });
  });
});

describe("real cost and internal jobs", () => {
  it("an LTL trip shared by a Road job and an Operations job: only the Road job gets its part, like the estimate split", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 1000, vatAmount: 210, lines: [{ targetKind: "TRIP", targetId: LTL, invoiced: 1000, note: "" }] }));
    expect(inv.status).toBe("APPROVED");
    expect(mem.outbox).toEqual([
      expect.objectContaining({ kind: "real_costs", shipmentId: S_ROAD2, payload: { sourceRef: `trucking:trip:${LTL}:job:${S_ROAD2}`, realLines: [{ amount: 600, currency: "CZK", invoiceNumber: "FV 2026/101" }] } }),
    ]);
    expect(mem.lines[0]!.allocations).toEqual([
      expect.objectContaining({ shipmentId: S_ROAD2, amount: 600, internal: false }),
      expect.objectContaining({ shipmentId: S_OPS, amount: 400, internal: true }),
    ]);
  });

  it("follows the side the consignment froze at its POD, not the job's department today (decision 8)", async () => {
    // Billed to the customer (Road) when its POD came; the job has moved to Operations since.
    const ftl = mem.consignments.find((c) => c.tripId === FTL)!;
    Object.assign(ftl, { internal: false });
    vi.mocked(shipments._internalShipmentBasics).mockImplementation((async ({ ids }: { ids: string[] }) => ({
      shipments: ids.map((id) => ({ id, jobNumber: id.slice(-4), department: "Operations" })),
    })) as never);
    const inv = await haulierInvoiceService.create(user, invoice());
    expect(inv.status).toBe("APPROVED");
    // The real cost replaces the Road estimate on the job's Costs, where the estimate is.
    expect(mem.outbox).toEqual([expect.objectContaining({ kind: "real_costs", shipmentId: S_ROAD })]);
    expect(mem.lines[0]!.allocations).toEqual([expect.objectContaining({ shipmentId: S_ROAD, internal: false })]);
  });

  it("a partner delivery of an internal consignment: no job line at all, the cost stays in Trucking's ledger", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 800, vatAmount: 168, lines: [{ targetKind: "PARTNER_LEG", targetId: LEG, invoiced: 800, note: "" }] }));
    expect(inv).toMatchObject({ status: "APPROVED", lines: [{ target: { ref: "TCZ2026000003 partner delivery" } }] });
    expect(mem.outbox).toEqual([]);
    expect(mem.lines[0]!.allocations).toEqual([{ shipmentId: S_OPS, sourceRef: `trucking:leg:${LEG}`, amount: 800, currency: "CZK", internal: true }]);
  });
});

describe("candidates", () => {
  it("lists the haulier's done trips and partner deliveries not on an approved invoice, marking those on an open one", async () => {
    await haulierInvoiceService.create(user, invoice()); // FTL approved
    await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2", totalNet: 1001, lines: [{ targetKind: "TRIP", targetId: LTL, invoiced: 1001, note: "" }] })); // needs approval
    setClaimsSource({ claimsFor: async () => new Map([[LEG, { accepted: 50, open: 20 }]]) });
    const targets = await haulierInvoiceService.candidates(user, H);
    expect(targets).toEqual([
      { kind: "TRIP", id: LTL, ref: "LCZ2026000002", date: "2026-10-06", expected: 1000, claimed: 0, claimOpen: 0, currency: "CZK", alreadyInvoiced: true },
      { kind: "PARTNER_LEG", id: LEG, ref: "TCZ2026000003 partner delivery", date: "2026-10-08", expected: 750, claimed: 50, claimOpen: 20, currency: "CZK", alreadyInvoiced: false },
    ]);
    expect(await haulierInvoiceService.candidates(user, H2)).toEqual([expect.objectContaining({ ref: "LCZ2026000004" })]);
    await expect(haulierInvoiceService.candidates(user, "x")).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("a cancelled trip with a cancellation charge (Owl Council 3, R7 · H6)", () => {
  it("is invoiced for its charge alone, and a cancelled trip without one is not invoiceable", async () => {
    const id = randomUUID();
    const charges = { kind: "CANCELLED", haulier: { amount: 600, currency: "CZK", amountCzk: 600 }, customer: null, reason: "Late cancel", by: "Jana", at: "2026-10-05T10:00:00Z", consignmentId: randomUUID(), consignmentRef: "TCZ2026000099" };
    mem.trips.push({ id, ref: "LCZ2026000010", kind: "FTL", status: "CANCELLED", haulierCustomerId: H, cancelledAt: new Date(Date.now() - 3 * 86_400_000), plannedPickupDate: "2026-10-05", buy: snapshot([1000]), charges } as never);
    const listed = await haulierInvoiceService.candidates(user, H);
    expect(listed).toContainEqual(expect.objectContaining({ id, ref: "LCZ2026000010 (cancelled)", expected: 600, currency: "CZK" }));
    const inv = await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 60", totalNet: 600, vatAmount: 126, lines: [{ targetKind: "TRIP", targetId: id, invoiced: 600, note: "" }] }));
    expect(inv.lines[0]).toMatchObject({ expected: 600, difference: 0 });
    // Without a charge, a cancelled trip cannot be on an invoice.
    (mem.trips.find((t) => t.id === id) as unknown as { charges: unknown }).charges = { ...charges, haulier: null };
    await expect(haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 61", totalNet: 600, vatAmount: 126, lines: [{ targetKind: "TRIP", targetId: id, invoiced: 600, note: "" }] }))).rejects.toMatchObject({
      message: "Line 1: trip LCZ2026000010 is not done",
    });
  });
});

describe("file and reading", () => {
  it("keeps an uploaded PDF in the trucking documents bucket and serves it back", async () => {
    const pdf = Buffer.from("%PDF-1.4 invoice").toString("base64");
    const inv = await haulierInvoiceService.create(user, invoice({ fileName: "C:\\scans\\fv101.pdf", fileBase64: pdf }));
    expect(inv.fileName).toBe("fv101.pdf");
    expect(mem.invoices[0]!.fileStorageKey).toMatch(new RegExp(`^${COMPANY}/haulier-invoices/`));
    expect((await haulierInvoiceService.file(user, inv.id)).contentType).toBe("application/pdf");
    await expect(haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 3", fileName: "x.html", fileBase64: Buffer.from("<html>").toString("base64") }))).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("lists by status and haulier", async () => {
    await haulierInvoiceService.create(user, invoice());
    await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2", totalNet: 1001, lines: [{ targetKind: "TRIP", targetId: LTL, invoiced: 1001, note: "" }] }));
    expect((await haulierInvoiceService.list(user, { status: "NEEDS_APPROVAL" })).invoices.map((i) => i.invoiceNumber)).toEqual(["FV 2"]);
    expect((await haulierInvoiceService.list(user, { haulierCustomerId: H2 })).invoices).toEqual([]);
    vi.mocked(haulierInvoiceRepository.viewCounts).mockResolvedValueOnce({ toPay: 1, overdue: 1, notInPohoda: 1 });
    expect(await haulierInvoiceService.list(user, { view: "overdue" })).toMatchObject({ total: 1, views: { overdue: 1 } });
    // The invoices the Money tab adds up, so that its figure and the list agree (Owl Council 4, m7).
    const owing = { id: "o", status: "APPROVED", haulierCustomerId: H, creditOwed: [{ ref: "LCZ2026000001", amount: 900, currency: "CZK" }] };
    const read = vi.spyOn(haulierInvoiceService, "forMoney").mockResolvedValue({ invoices: [owing, { ...owing, id: "none", creditOwed: [] }], claimsRead: true, cut: false } as never);
    const owed = await haulierInvoiceService.list(user, { view: "creditOwed" });
    expect([owed.invoices.map((i) => i.id), owed.total]).toEqual([["o"], 1]);
    expect((await haulierInvoiceService.list(user, { view: "creditOwed", haulierCustomerId: H2 })).invoices).toEqual([]);
    read.mockResolvedValue({ invoices: [], claimsRead: false, cut: false });
    await expect(haulierInvoiceService.list(user, { view: "creditOwed" })).rejects.toMatchObject({ code: "unavailable" });
    read.mockRestore();
    await expect(haulierInvoiceService.list(user, { view: "late" as never })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(haulierInvoiceService.list(user, { view: "overdue", status: "APPROVED" })).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("counts every status over all the invoices - an open one's as worked out now - and says when the list is cut", async () => {
    await haulierInvoiceService.create(user, invoice());
    // Rejected first: its trip may then go on another invoice.
    const rejected = await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 3", totalNet: 1002, lines: [{ targetKind: "TRIP", targetId: LTL, invoiced: 1002, note: "" }] }));
    await haulierInvoiceService.reject(manager, rejected.id, "Wrong price");
    await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2", totalNet: 1001, lines: [{ targetKind: "TRIP", targetId: LTL, invoiced: 1001, note: "" }] }));
    const zero = { DRAFT: 0, MATCHED: 0, NEEDS_APPROVAL: 0, APPROVED: 0, BLOCKED: 0, REJECTED: 0 };
    expect(await haulierInvoiceService.list(user, {})).toMatchObject({ listed: 3, total: 3, truncated: false, counts: { ...zero, APPROVED: 1, NEEDS_APPROVAL: 1, REJECTED: 1 } });
    // The haulier failing the VAT check now blocks its open invoice on reading: the count follows, the stored status does not.
    mem.profiles.set(H, profile({ vatUnreliable: true }));
    const blocked = await haulierInvoiceService.list(user, { status: "BLOCKED" });
    expect(blocked).toMatchObject({ total: 1, truncated: false, counts: { ...zero, APPROVED: 1, BLOCKED: 1, REJECTED: 1 } });
    expect(blocked.invoices.map((i) => i.invoiceNumber)).toEqual(["FV 2"]);
    // More invoices than the newest 1000 read: said, and the counts are still over all of them.
    vi.mocked(haulierInvoiceRepository.statusCounts).mockResolvedValueOnce([
      { status: "APPROVED", n: 1400 },
      { status: "NEEDS_APPROVAL", n: 1 },
      { status: "REJECTED", n: 1 },
    ]);
    expect(await haulierInvoiceService.list(user, {})).toMatchObject({ listed: 3, total: 1402, truncated: true, counts: { APPROVED: 1400, BLOCKED: 1, REJECTED: 1 } });
  });
});

describe("what waits for a manager (Council Outlay 16, step 4)", () => {
  it("says of each invoice what approve() would: four eyes per person, and what stops everybody for now", async () => {
    const lines = [{ targetKind: "TRIP" as const, targetId: FTL, invoiced: 10200, note: "" }];
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 10200, lines }));
    const row = async () => (await haulierInvoiceService.waitingForApproval(manager)).waiting.find((w) => w.invoice.id === inv.id)!;
    const asManager = { userId: manager.userID, role: "manager" };
    expect((await row()).first).toBeNull();
    expect((await row()).refusalFor(asManager)).toBeNull();
    expect((await row()).refusalFor({ userId: user.userID, role: "manager" })).toBe(FOUR_EYES);

    // Its copy missing: nobody approves it, with approve()'s own words.
    const stored = mem.invoices.find((i) => i.id === inv.id)!;
    const copy = stored.fileStorageKey;
    stored.fileStorageKey = null;
    const { first } = await row();
    expect(first).toBeTruthy();
    await expect(haulierInvoiceService.approve(manager, inv.id, "Agreed by phone")).rejects.toMatchObject({ message: first });
    stored.fileStorageKey = copy;

    const asked = vi.mocked(customers._internalScreeningOf);
    const clear = asked.getMockImplementation()!;
    asked.mockImplementation(async ({ customerIds }) => ({ parties: customerIds!.map((id: string) => ({ id, companyName: "", result: "match", screenedAt: new Date().toISOString() })) }) as never);
    const screened = (await row()).first;
    expect(screened).toBeTruthy();
    await expect(haulierInvoiceService.approve(manager, inv.id, "Agreed by phone")).rejects.toMatchObject({ message: screened });
    asked.mockImplementation(clear);

    // The longest entered are read, and one more than are shown, to say when there are more.
    expect(await haulierInvoiceService.waitingForApproval(manager)).toMatchObject({ cut: false });
    expect(vi.mocked(haulierInvoiceRepository.oldestOpen).mock.calls.at(-1)!.slice(1)).toEqual([["DRAFT", "NEEDS_APPROVAL", "BLOCKED"], 1001]);

    await haulierInvoiceService.approve(manager, inv.id, "Agreed by phone", { action: "ABSORB" } as never);
    expect((await haulierInvoiceService.waitingForApproval(manager)).waiting).toEqual([]);
    const answer = mem.events.map((e) => (e.payload as { answer?: { to: string[] } }).answer).find(Boolean);
    expect(answer).toMatchObject({ to: [user.userID] });
  });
});

describe("four eyes and today's figures on approval", () => {
  it("who entered the invoice cannot approve its payment", async () => {
    const inv = await haulierInvoiceService.create(manager, invoice({ totalNet: 10200, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10200, note: "" }] }));
    await expect(haulierInvoiceService.approve(manager, inv.id, "Waiting time agreed")).rejects.toMatchObject({ code: "permission_denied", message: FOUR_EYES });
  });

  it("nor whoever changed the invoice after it was entered", async () => {
    // Entered by a user and held; a manager then rewrites the figures and would approve them himself.
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 10200, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10200, note: "" }] }));
    expect(inv.status).toBe("NEEDS_APPROVAL");
    const changed = await haulierInvoiceService.update(manager, inv.id, { ...invoice({ totalNet: 10300, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10300, note: "" }] }), version: 1 });
    expect(changed.status).toBe("NEEDS_APPROVAL");
    await expect(haulierInvoiceService.approve(manager, inv.id, "Waiting time agreed")).rejects.toMatchObject({ code: "permission_denied", message: FOUR_EYES });
  });

  it("nor who last changed the haulier's bank accounts", async () => {
    mem.profiles.set(H, profile({ bankAccountsChangedByUserId: M, bankAccountsChangedAt: new Date(Date.now() - 60 * 86_400_000) }));
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 10200, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10200, note: "" }] }));
    await expect(haulierInvoiceService.approve(manager, inv.id, "Waiting time agreed")).rejects.toMatchObject({ code: "permission_denied", message: FOUR_EYES });
  });

  it("refuses to approve on figures that changed since the save (a claim accepted meanwhile)", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 10200, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10200, note: "" }] }));
    setClaimsSource({ claimsFor: async () => new Map([[FTL, { accepted: 500, open: 0 }]]) });
    await expect(haulierInvoiceService.approve(manager, inv.id, "Waiting time agreed")).rejects.toMatchObject({ code: "failed_precondition", message: FIGURES_CHANGED });
  });

  // The plan asked Shipments for the jobs' departments inside the transaction holding the
  // haulier's lock: a slow Shipments held every save and approval of the haulier's invoices.
  it("asks Shipments for the jobs before it takes the haulier's lock", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 10200, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10200, note: "" }] }));
    vi.mocked(shipments._internalShipmentBasics).mockClear();
    vi.mocked(haulierInvoiceRepository.lockHaulier).mockClear();
    expect(await haulierInvoiceService.approve(manager, inv.id, "Waiting time agreed", { action: "ABSORB" })).toMatchObject({ status: "APPROVED" });
    expect(vi.mocked(shipments._internalShipmentBasics).mock.invocationCallOrder[0]!).toBeLessThan(vi.mocked(haulierInvoiceRepository.lockHaulier).mock.invocationCallOrder[0]!);
    expect(mem.outbox).toEqual([expect.objectContaining({ kind: "real_costs", shipmentId: S_ROAD })]);
  });

  it("refuses when a target changed between the plan and the lock, and sends nothing", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 10200, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10200, note: "" }] }));
    // Planned on the trip's job; by the time the lock is held its consignment went to another job.
    vi.mocked(haulierInvoiceRepository.lockHaulier).mockImplementationOnce(async () => {
      mem.consignments.find((c) => c.tripId === FTL)!.shipmentId = S_ROAD2;
    });
    await expect(haulierInvoiceService.approve(manager, inv.id, "Waiting time agreed")).rejects.toMatchObject({ code: "aborted", message: TARGETS_CHANGED });
    expect(mem.invoices[0]!.status).toBe("NEEDS_APPROVAL");
    expect(mem.outbox).toEqual([]);
  });

  it("refuses a gross total that is not net plus VAT", async () => {
    await expect(haulierInvoiceService.create(user, invoice({ totalGross: 12000 }))).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("holds an exact match whose VAT does not fit the haulier (no VAT from a Czech VAT payer)", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ vatAmount: 0 }));
    expect(inv.status).toBe("NEEDS_APPROVAL");
    expect(inv.holdReasons).toEqual([expect.stringContaining("No VAT on a Czech VAT payer")]);
  });

  it("refuses a save while the Customer Database does not answer, rather than skip the VAT check", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ vatAmount: 0 }));
    expect(inv.status).toBe("NEEDS_APPROVAL");
    vi.mocked(customers._internalHaulierList).mockRejectedValueOnce(Object.assign(new Error("customers is down"), { code: "unavailable" }));
    await expect(haulierInvoiceService.update(user, inv.id, { ...invoice({ vatAmount: 0 }), version: 1 })).rejects.toMatchObject({ code: "unavailable" });
    // Nothing was saved: still held, never approved by itself.
    expect((await haulierInvoiceService.get(user, inv.id)).status).toBe("NEEDS_APPROVAL");
  });

  it("holds a save for a haulier no longer in the Customer Database (its VAT unknown)", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ vatAmount: 0 }));
    vi.mocked(customers._internalHaulierList).mockResolvedValueOnce({ hauliers: [] } as never);
    const saved = await haulierInvoiceService.update(user, inv.id, { ...invoice({ vatAmount: 0 }), version: inv.version });
    expect(saved.status).toBe("NEEDS_APPROVAL");
    expect(saved.holdReasons).toEqual(expect.arrayContaining([expect.stringContaining("VAT details could not be read")]));
  });
});

describe("no automatic approval after a bank-account change or a reprice (decisions 6 and 7)", () => {
  const OTHER = "00000000-0000-0000-0000-000000000009";
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

  it("holds an exact match for a manager within 30 days after the haulier's bank accounts changed", async () => {
    mem.profiles.set(H, profile({ bankAccountsChangedAt: daysAgo(5), bankAccountsChangedBy: "Petr", bankAccountsChangedByUserId: OTHER }));
    const inv = await haulierInvoiceService.create(user, invoice());
    expect(inv).toMatchObject({ status: "NEEDS_APPROVAL", difference: 0, approval: null });
    // Named as the user is now (userName), not by the text the Customer Database stored (TRC-2158).
    expect(inv.holdReasons).toEqual([expect.stringContaining("bank accounts were changed by Jana Nováková")]);
    // An account added before the confirmation was asked: the manager is told it is not recorded.
    expect(inv.holdReasons[0]).toContain("(how the account was confirmed is not recorded)");
    expect(mem.outbox).toHaveLength(0);
    // A manager approves it with a reason.
    expect((await haulierInvoiceService.approve(manager, inv.id, "Account confirmed by phone")).status).toBe("APPROVED");
  });

  it("tells the approving manager how the new account was confirmed, and by whom (Owl Council 3, F2·H1·C6)", async () => {
    mem.profiles.set(
      H,
      profile({
        bankAccountsChangedAt: daysAgo(5),
        bankAccountsChangedBy: "Petr",
        bankAccountsChangedByUserId: OTHER,
        bankAccountsConfirmation: "Called back +420 601 222 333 from the framework agreement",
        bankAccountsConfirmedBy: "Jana Nováková",
      }),
    );
    const inv = await haulierInvoiceService.create(user, invoice());
    expect(inv.status).toBe("NEEDS_APPROVAL");
    expect(inv.holdReasons[0]).toContain("(the account was confirmed by Jana Nováková: Called back +420 601 222 333 from the framework agreement)");
  });

  it("approves an exact match again once the 30 days are over", async () => {
    mem.profiles.set(H, profile({ bankAccountsChangedAt: daysAgo(31), bankAccountsChangedBy: "Petr", bankAccountsChangedByUserId: OTHER }));
    expect((await haulierInvoiceService.create(user, invoice())).status).toBe("APPROVED");
  });

  it("holds it when the user entering it is the one who changed the accounts, however long ago", async () => {
    mem.profiles.set(H, profile({ bankAccountsChangedAt: daysAgo(90), bankAccountsChangedBy: "Jana", bankAccountsChangedByUserId: U }));
    const inv = await haulierInvoiceService.create(user, invoice());
    expect(inv.status).toBe("NEEDS_APPROVAL");
    expect(inv.holdReasons).toEqual([expect.stringContaining("also entered this invoice")]);
  });

  it("holds an exact match on a trip repriced after its order went out", async () => {
    Object.assign(mem.trips.find((t) => t.id === FTL)!, { buyRepricedAt: daysAgo(1), buyRepricedBy: "Petr" });
    const inv = await haulierInvoiceService.create(user, invoice());
    expect(inv.status).toBe("NEEDS_APPROVAL");
    expect(inv.holdReasons).toEqual(["LCZ2026000001: the price was changed after the order went out: a manager must approve the payment"]);
  });

  it("who raised that price does not approve the invoice; another manager does (Owl Council 4, K20)", async () => {
    Object.assign(mem.trips.find((t) => t.id === FTL)!, { buyRepricedAt: daysAgo(1), buyRepricedBy: "Petr", buyRaisedByUserIds: [M] });
    const inv = await haulierInvoiceService.create(user, invoice());
    await expect(haulierInvoiceService.approve(manager, inv.id, "Price agreed")).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("You raised the price of LCZ2026000001") });
    const other = { ...manager, userID: "00000000-0000-0000-0000-0000000000ff" };
    expect((await haulierInvoiceService.approve(other, inv.id, "Price agreed")).status).toBe("APPROVED");
  });

  it("refuses a save whose trip was repriced after it was read", async () => {
    const { tripRepository } = await import("../repositories/trip.repository");
    const real = vi.mocked(tripRepository.findMany).getMockImplementation()!;
    // The third read is the save's own, under the haulier's lock (the second is the POD check's: Test Council S6-01).
    vi.mocked(tripRepository.findMany)
      .mockImplementationOnce(real)
      .mockImplementationOnce(real)
      .mockImplementationOnce(async (c, ids) => (await real(c, ids)).map((t) => ({ ...t, buy: snapshot([12000]) })) as never);
    await expect(haulierInvoiceService.create(user, invoice())).rejects.toMatchObject({ code: "aborted", message: expect.stringContaining("LCZ2026000001") });
    expect(mem.invoices).toHaveLength(0);
  });

  // Review of system-26: the trip's charges and extras are changed under the haulier's lock; a save and an approval read the
  // trip again under that lock (in its transaction), so what changed in between is never matched on what was read before.
  let restoreTrips: (() => void) | null = null;
  afterEach(() => {
    restoreTrips?.();
    restoreTrips = null;
  });
  const underTheLock = async (change: (t: TripRow) => Record<string, unknown>) => {
    const { tripRepository } = await import("../repositories/trip.repository");
    const [findMany, find] = [vi.mocked(tripRepository.findMany).getMockImplementation()!, vi.mocked(tripRepository.find).getMockImplementation()!];
    restoreTrips = () => {
      vi.mocked(tripRepository.findMany).mockImplementation(findMany);
      vi.mocked(tripRepository.find).mockImplementation(find);
    };
    const inTheTx = (reader: unknown) => (reader as { fake?: string } | undefined)?.fake === "tx";
    vi.mocked(tripRepository.findMany).mockImplementation((async (_c: string, ids: string[], reader?: unknown) =>
      mem.trips.filter((t) => ids.includes(t.id)).map((t) => (inTheTx(reader) && t.id === FTL ? { ...t, ...change(t) } : t))) as never);
    vi.mocked(tripRepository.find).mockImplementation((async (_c: string, id: string, reader?: unknown) => {
      const t = mem.trips.find((x) => x.id === id) ?? null;
      return t && inTheTx(reader) && t.id === FTL ? { ...t, ...change(t) } : t;
    }) as never);
  };

  it("refuses a save whose trip was cancelled meanwhile, though its cancellation charge is the price it was read with", async () => {
    await underTheLock(() => ({
      cancelledAt: new Date(),
      status: "CANCELLED",
      charges: { kind: "CANCELLED", haulier: { amount: 10000, currency: "CZK", amountCzk: 10000 }, customer: null, reason: "late", by: "J", at: "", consignmentId: "c", consignmentRef: "TCZ2026000001" },
    }));
    await expect(haulierInvoiceService.create(user, invoice())).rejects.toMatchObject({ code: "aborted", message: "The price of LCZ2026000001 was changed meanwhile. Reload and try again." });
    expect(mem.invoices).toHaveLength(0);
  });

  it("refuses a save whose trip got an extra meanwhile: never approved on the price read before the haulier's lock", async () => {
    await underTheLock(() => ({ extras: [{ exceptionId: randomUUID(), code: "WAITING_TIME", label: "Waiting time 95 min", amount: 500, currency: "CZK", by: "Jana", at: "" }] }));
    await expect(haulierInvoiceService.create(user, invoice())).rejects.toMatchObject({ code: "aborted", message: expect.stringContaining("LCZ2026000001") });
    expect(mem.invoices).toHaveLength(0);
    expect(mem.outbox).toEqual([]);
  });

  it("refuses an approval whose trip's price changed after the save: the approval reads it in its own transaction, under the lock", async () => {
    // A net total of 10,300 against 10,000 expected: it waits for a manager.
    const held = await haulierInvoiceService.create(user, invoice({ totalNet: 10_300, vatAmount: 2_163, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10_000, note: "" }] }));
    expect(held.status).toBe("NEEDS_APPROVAL");
    await underTheLock(() => ({ extras: [{ exceptionId: randomUUID(), code: "REDELIVERY", label: "Second delivery", amount: 500, currency: "CZK", by: "Jana", at: "" }] }));
    await expect(haulierInvoiceService.approve(manager, held.id, "Fee agreed")).rejects.toMatchObject({ code: "failed_precondition", message: FIGURES_CHANGED });
    expect(mem.invoices.find((i) => i.id === held.id)!.status).toBe("NEEDS_APPROVAL");
    expect(mem.outbox).toEqual([]);
  });

  it("removes the uploaded copy when the save is refused", async () => {
    const { truckingDocumentBucket } = await import("../storage/documentBucket");
    await haulierInvoiceService.create(user, invoice());
    await expect(haulierInvoiceService.create(user, invoice({ fileName: "inv.pdf", fileBase64: Buffer.from("%PDF-1.4 x").toString("base64") }))).rejects.toMatchObject({ code: "already_exists" });
    // The refused save's own copy (every test invoice carries one).
    const key = vi.mocked(truckingDocumentBucket.upload).mock.calls.at(-1)![0];
    expect(truckingDocumentBucket.remove).toHaveBeenCalledWith(key);
  });
});

// Owl Council 3, D12 (F3 · H3 · C1): a haulier is paid once our team has checked the POD of what it
// delivered and no delivery exception of it is open. Until then the invoice does not approve itself;
// a manager may approve the payment anyway, with the reason.
describe("the POD check before the haulier is paid", () => {
  const consignment = (ref: string) => mem.consignments.find((c) => c.ref === ref)! as unknown as { podReceivedAt: Date | null; podCheckedAt: Date | null; id: string };

  it("holds an exact match on a trip whose POD our team has not checked yet, and says why", async () => {
    consignment("TCZ2026000001").podCheckedAt = null;
    const inv = await haulierInvoiceService.create(user, invoice());
    expect(inv.status).toBe("NEEDS_APPROVAL");
    expect(inv.holdReasons).toEqual(["TCZ2026000001: our team has not checked the POD yet: a manager must approve the payment"]);
    expect(mem.outbox).toEqual([]);
  });

  it("holds it while no POD is in, and while a delivery exception is open", async () => {
    Object.assign(consignment("TCZ2026000001"), { podReceivedAt: null, podCheckedAt: null });
    openExceptions.set(consignment("TCZ2026000001").id, 1);
    const inv = await haulierInvoiceService.create(user, invoice());
    expect(inv.holdReasons).toEqual([
      "TCZ2026000001: no POD is in yet: a manager must approve the payment",
      "TCZ2026000001: a delivery exception is open: a manager must approve the payment",
    ]);
  });

  it("holds a partner delivery until its consignment's POD is checked", async () => {
    consignment("TCZ2026000003").podCheckedAt = null;
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 800, vatAmount: 168, lines: [{ targetKind: "PARTNER_LEG", targetId: LEG, invoiced: 800, note: "" }] }));
    expect(inv.status).toBe("NEEDS_APPROVAL");
    expect(inv.holdReasons).toEqual(["TCZ2026000003: our team has not checked the POD yet: a manager must approve the payment"]);
  });

  it("holds an invoice whose POD a manager stamped without any POD file on record (S6-Q2 (c))", async () => {
    noPodFile.add(consignment("TCZ2026000001").id);
    const inv = await haulierInvoiceService.create(user, invoice());
    expect(inv.status).toBe("NEEDS_APPROVAL");
    expect(inv.holdReasons).toEqual(["TCZ2026000001: POD received was stamped without a POD file on record: a manager must approve the payment"]);
    // Once the file is uploaded the hold is gone, on the open invoice as shown and on a re-save.
    noPodFile.clear();
    expect((await haulierInvoiceService.get(user, inv.id)).holdReasons).toEqual([]);
  });

  // Test Council S6-02. This test used to pin the fault: "waits for nothing on a pick-up run" approved a run that had no
  // gate-in at all, so a haulier was paid on its own "Arrived" click.
  const runInvoice = () => invoice({ totalNet: 1000, vatAmount: 210, lines: [{ targetKind: "TRIP", targetId: LTL, invoiced: 1000, note: "" }] });
  const gate = (ref: string) => mem.consignments.find((c) => c.ref === ref)! as unknown as { gateInAt: Date | null; cancelledAt: Date | null };

  it("approves a pick-up run once our warehouse has gated in everything it carried (S6-02)", async () => {
    const inv = await haulierInvoiceService.create(user, runInvoice());
    expect(inv.status).toBe("APPROVED");
    expect(inv.holdReasons).toEqual([]);
  });

  it("holds a pick-up run while our warehouse has not gated one of its consignments in: the haulier's own Arrived is no proof (S6-02)", async () => {
    gate("TCZ2026000002").gateInAt = null;
    const inv = await haulierInvoiceService.create(user, runInvoice());
    expect(inv.status).toBe("NEEDS_APPROVAL");
    // The other consignment's missing POD is the delivery's business, not the pick-up run's.
    expect(inv.holdReasons).toEqual(["TCZ2026000002: our warehouse has not gated the goods in yet: a manager must approve the payment"]);
    expect(mem.outbox).toEqual([]);
    // A manager may approve it before, with the reason; and the gate-in arriving lets a re-save approve itself.
    gate("TCZ2026000002").gateInAt = new Date();
    const again = await haulierInvoiceService.update(user, inv.id, { ...runInvoice(), version: inv.version });
    expect(again.status).toBe("APPROVED");
  });

  it("does not wait for a cancelled consignment's gate-in, and holds the run while an exception on one of its pick-ups is open (S6-02)", async () => {
    Object.assign(gate("TCZ2026000002"), { gateInAt: null, cancelledAt: new Date() });
    const pickupLeg = mem.legs.find((l) => l.tripId === LTL && l.consignmentId === mem.consignments.find((c) => c.ref === "TCZ2026000003")!.id)!;
    openOnLegs.set(pickupLeg.id, 1);
    const inv = await haulierInvoiceService.create(user, runInvoice());
    expect(inv.holdReasons).toEqual(["TCZ2026000003: a delivery exception is open: a manager must approve the payment"]);
  });

  it("says Do not pay yet when our warehouse takes a gate-in back after the run's invoice was approved (S6-02)", async () => {
    const inv = await haulierInvoiceService.create(user, runInvoice());
    expect(inv.status).toBe("APPROVED");
    gate("TCZ2026000003").gateInAt = null;
    const shown = await haulierInvoiceService.get(user, inv.id);
    expect(shown.payReasons).toEqual(["TCZ2026000003: our warehouse took its gate-in back after the approval: wait for the gate-in before paying"]);
  });

  it("approves itself when saved again once the POD is checked; a manager may approve it before, with the reason", async () => {
    consignment("TCZ2026000001").podCheckedAt = null;
    const held = await haulierInvoiceService.create(user, invoice());
    consignment("TCZ2026000001").podCheckedAt = new Date();
    const saved = await haulierInvoiceService.update(user, held.id, { ...invoice(), version: held.version });
    expect(saved.status).toBe("APPROVED");

    consignment("TCZ2026000001").podCheckedAt = null;
    mem.invoices = [];
    mem.lines = [];
    const again = await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/102" }));
    const approved = await haulierInvoiceService.approve(manager, again.id, "POD seen by phone with the consignee");
    expect(approved).toMatchObject({ status: "APPROVED", approval: { reason: "POD seen by phone with the consignee" } });
  });
});

const bigTrip = (amount: number, currency: "CZK" | "EUR" = "CZK") => {
  const id = randomUUID();
  mem.trips.push({ id, ref: "LCZ2026000009", kind: "FTL", status: "DONE", haulierCustomerId: H, cancelledAt: null, plannedPickupDate: "2026-10-04", buy: snapshot([amount], currency) } as never);
  mem.consignments.push({ id: randomUUID(), ref: "TCZ2026000009", shipmentId: S_ROAD, tripId: id, cancelledAt: null, deliveredAt: new Date(), pickupDate: "2026-10-04", podReceivedAt: new Date(), podCheckedAt: new Date() } as never);
  return id;
};

// Owl Council 3, step 3 part 2 (D16, F7, D12): the invoice's own papers - its copy, a VAT payer's DUZP,
// a second person above 50,000 CZK, VAT of 21 % - and our due date counted from the day we received it.
describe("the invoice's own papers", () => {
  it("without its copy an exact match does not approve itself, and no manager approves it until the copy is attached", async () => {
    const held = await haulierInvoiceService.create(user, invoice({ fileName: undefined, fileBase64: undefined }));
    expect(held).toMatchObject({ status: "NEEDS_APPROVAL", holdReasons: [COPY_NEEDED] });
    await expect(haulierInvoiceService.approve(manager, held.id, "Approved on the phone")).rejects.toMatchObject({ code: "failed_precondition", message: APPROVE_NEEDS_PAPERS });
    const saved = await haulierInvoiceService.update(user, held.id, { ...invoice(), version: held.version });
    expect(saved.status).toBe("APPROVED");
  });

  it("a VAT payer's invoice waits for its DUZP; a haulier without a VAT id needs none", async () => {
    const held = await haulierInvoiceService.create(user, invoice({ duzp: null }));
    expect(held.holdReasons).toEqual([DUZP_NEEDED]);
    await expect(haulierInvoiceService.approve(manager, held.id, "No DUZP on it")).rejects.toMatchObject({ message: APPROVE_NEEDS_PAPERS });
    vi.mocked(customers._internalHaulierList).mockResolvedValue({ hauliers: [{ id: H, companyName: "Bravo Trans", ico: "1", dic: "", city: "Brno", country: "CZ" }] } as never);
    const plain = await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/777", duzp: null, totalNet: 800, vatAmount: 0, lines: [{ targetKind: "PARTNER_LEG", targetId: LEG, invoiced: 800, note: "" }] }));
    expect(plain).toMatchObject({ status: "APPROVED", holdReasons: [] });
  });

  it("above 50,000 CZK a second person approves the payment, an exact match too", async () => {
    const trip = bigTrip(60000);
    const big = await haulierInvoiceService.create(user, invoice({ totalNet: 60000, vatAmount: 12600, lines: [{ targetKind: "TRIP", targetId: trip, invoiced: 60000, note: "" }] }));
    expect(big).toMatchObject({ status: "NEEDS_APPROVAL", holdReasons: ["Above 50,000 CZK: a second person must approve the payment"] });
    await expect(haulierInvoiceService.approve({ ...manager, userID: U }, big.id, "Checked against the CMR")).rejects.toMatchObject({ code: "permission_denied" });
    expect((await haulierInvoiceService.approve(manager, big.id, "Checked against the CMR")).status).toBe("APPROVED");
  });

  it("counts an EUR invoice at the ČNB rate of its DUZP, and asks a second person when the rate cannot be read", async () => {
    const trip = bigTrip(2100, "EUR");
    const eur = { currency: "EUR" as const, totalNet: 2100, vatAmount: 441, lines: [{ targetKind: "TRIP" as const, targetId: trip, invoiced: 2100, note: "" }] };
    vi.mocked(fx.fxResolve).mockResolvedValueOnce({ rate: 25, date: "2026-10-09", fixingDate: "2026-10-09" } as never);
    expect((await haulierInvoiceService.create(user, invoice({ ...eur }))).holdReasons).toEqual(["Above 50,000 CZK: a second person must approve the payment"]);
    vi.mocked(fx.fxResolve).mockResolvedValueOnce({ rate: 15, date: "2026-10-09", fixingDate: "2026-10-09" } as never);
    mem.invoices = [];
    mem.lines = [];
    expect((await haulierInvoiceService.create(user, invoice({ ...eur, invoiceNumber: "FV 2026/102" }))).status).toBe("APPROVED");
    mem.invoices = [];
    mem.lines = [];
    expect((await haulierInvoiceService.create(user, invoice({ ...eur, invoiceNumber: "FV 2026/103" }))).holdReasons).toEqual([
      "The ČNB rate of the invoice's day could not be read: a second person must approve the payment",
    ]);
  });

  it("counts our due date from the day we received the invoice; one asking sooner says so", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ receivedOn: "2026-10-12", dueDate: "2026-10-20" }));
    expect(inv).toMatchObject({ receivedOn: "2026-10-12", dueDate: "2026-11-11", statedDueDate: "2026-10-20", dueDateNote: expect.stringContaining("sooner than our due date") });
    await expect(haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2", receivedOn: "2026-10-01" }))).rejects.toMatchObject({
      code: "invalid_argument",
      message: "The day we received the invoice cannot be before its issue date",
    });
  });

  it("holds a Czech VAT payer's invoice whose VAT is not 21 % of the net", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ vatAmount: 2000 }));
    expect(inv.holdReasons).toEqual(["The VAT 2000.00 is not 21 % of the net (2100.00): a manager must check the VAT before the payment"]);
  });
});

// Owl Council 3, step 3 part 3a (D14 (a); F2 · H1 · C6): the VAT register checked by hand but on time -
// on or after the DUZP and within 7 days, again on the day paid - and its tests only for a Czech VAT payer.
describe("the VAT register check, by date", () => {
  const foreign = () =>
    vi.mocked(customers._internalHaulierList).mockResolvedValue({ hauliers: [{ id: H, companyName: "Bravo Trans", ico: "", dic: "DE811907980", city: "Berlin", country: "DE" }] } as never);
  const DE_IBAN = "DE89370400440532013000";

  it("holds an exact match on a stale check, and no manager approves it until the register is checked again", async () => {
    mem.profiles.set(H, profile({ vatCheckedAt: "2026-10-01" }));
    const held = await haulierInvoiceService.create(user, invoice());
    expect(held.holdReasons).toEqual([expect.stringMatching(/^The VAT register was last checked on .*, before the invoice's DUZP .*: check the VAT register again/)]);
    await expect(haulierInvoiceService.approve(manager, held.id, "Checked by phone")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("check the VAT register again") });
    mem.profiles.set(H, profile());
    expect((await haulierInvoiceService.approve(manager, held.id, "Checked again today")).status).toBe("APPROVED");
  });

  // Changed for Test Council S7-01: this test pinned "no account on file, any IBAN → APPROVED". The account must be the haulier's own, on its list.
  it("pays a foreign haulier into its own account abroad: the register's tests are for Czech VAT payers only", async () => {
    foreign();
    mem.profiles.set(H, profile({ bankAccountPublished: false, bankAccounts: [DE_IBAN], vatCheckedAt: null }));
    const inv = await haulierInvoiceService.create(user, invoice({ vatAmount: 0, bankAccount: DE_IBAN }));
    expect(inv).toMatchObject({ status: "APPROVED", blockReasons: [], holdReasons: [] });
  });

  it("blocks a Czech VAT payer's invoice into an account abroad", async () => {
    mem.profiles.set(H, profile({ bankAccounts: [ACCOUNT, DE_IBAN] }));
    const inv = await haulierInvoiceService.create(user, invoice({ bankAccount: DE_IBAN }));
    expect(inv).toMatchObject({ status: "BLOCKED", blockReasons: [`Bank account ${DE_IBAN} is not a Czech account: paying a Czech VAT payer into an account abroad makes us liable for its VAT`] });
  });

  it("checks again on the day paid; a payment noted all the same needs the manager's reason, kept in the history", async () => {
    const inv = await haulierInvoiceService.create(user, invoice());
    expect(inv.payReasons).toEqual([]);
    mem.profiles.set(H, profile({ vatCheckedAt: "2026-10-01" }));
    expect((await haulierInvoiceService.get(manager, inv.id)).payReasons).toEqual([expect.stringMatching(/more than 7 days before the payment: check it again$/)]);
    await expect(haulierInvoiceService.markPaid(manager, inv.id, undefined)).rejects.toMatchObject({
      code: "failed_precondition",
      message: expect.stringMatching(/^Before noting the payment: .* If it was paid already, note it with the reason$/),
    });
    const paid = await haulierInvoiceService.markPaid(manager, inv.id, undefined, "Paid on Monday, the register was checked by phone");
    expect(paid.payment).not.toBeNull();
    expect(mem.events.at(-1)).toMatchObject({ kind: "haulier_invoice_paid", payload: expect.objectContaining({ reason: "Paid on Monday, the register was checked by phone" }) });
  });
});

describe("claims in the job's claims file (Owl Council 3, D15)", () => {
  const claims = (accepted: number, open: number) => setClaimsSource({ claimsFor: async () => new Map([[FTL, { accepted, open }]]) });

  it("holds an exact match while a claim on its trip is open there, and no manager approves it until the claim is answered", async () => {
    claims(0, 1500);
    const held = await haulierInvoiceService.create(user, invoice());
    expect(held).toMatchObject({ status: "NEEDS_APPROVAL", difference: 0, lines: [{ expected: 10000, claimed: 0 }] });
    expect(held.holdReasons).toEqual([
      "A claim of 1500.00 CZK on LCZ2026000001 is open in the job's claims file: the payment waits until it is accepted, rejected or withdrawn there",
    ]);
    await expect(haulierInvoiceService.approve(manager, held.id, "Pay it anyway")).rejects.toMatchObject({
      code: "failed_precondition",
      message: expect.stringContaining("is open in the job's claims file"),
    });
    // Rejected by the haulier, or withdrawn: the full price is due.
    claims(0, 0);
    expect((await haulierInvoiceService.approve(manager, held.id, "The claim was withdrawn")).status).toBe("APPROVED");
  });

  it("never approves itself once a claim on its trip was given up in the claims file: a manager who did not enter it approves the full price, with a reason (Test Council S7-02)", async () => {
    const givenUp = (amount: number, accepted = 0) => setClaimsSource({ claimsFor: async () => new Map([[FTL, { accepted, open: 0, givenUp: amount }]]) });
    // The claim is open: the full-price invoice waits.
    claims(0, 1500);
    const held = await haulierInvoiceService.create(user, invoice());
    expect(held.status).toBe("NEEDS_APPROVAL");
    // Withdrawn in the claims file: "Check again" (a save of the same figures, any user) no longer releases the payment.
    givenUp(1500);
    const again = await haulierInvoiceService.update(user, held.id, { ...invoice(), version: held.version });
    expect(again).toMatchObject({ status: "NEEDS_APPROVAL", difference: 0, lines: [{ expected: 10000, claimed: 0 }] });
    expect(again.holdReasons).toEqual([
      "A claim on LCZ2026000001 was rejected, withdrawn, deleted or lowered in the job's claims file (1500.00 CZK no longer claimed): a manager must approve the payment",
    ]);
    // Entered anew by someone else: the same.
    await haulierInvoiceService.reject(manager, again.id, "Entered twice");
    const anew = await haulierInvoiceService.create(user, invoice());
    expect(anew.status).toBe("NEEDS_APPROVAL");
    // A manager decides to pay the full price.
    expect((await haulierInvoiceService.approve(manager, anew.id, "The haulier proved the damage was the shipper's: claim withdrawn")).status).toBe("APPROVED");
  });

  // Review of system-26: one manager gave the claim up in the claims file and approved the full payment alone.
  it("is never approved by the manager who gave the claim up in the claims file: another manager approves the full payment, and the page says so before the click", async () => {
    const OTHER_MANAGER = { userID: "00000000-0000-0000-0000-000000000004", companyID: COMPANY, role: "manager" };
    setClaimsSource({ claimsFor: async () => new Map([[FTL, { accepted: 0, open: 0, givenUp: 1500, givenUpBy: [M] }]]) });
    const held = await haulierInvoiceService.create(user, invoice());
    expect(held.status).toBe("NEEDS_APPROVAL");
    const refusal = "You gave up the claim on LCZ2026000001 in the job's claims file: another manager approves its full payment";
    expect((await haulierInvoiceService.get(manager, held.id)).permissions).toEqual({ canApprove: false, approveRefusal: refusal });
    expect((await haulierInvoiceService.list(manager, {})).invoices.find((i) => i.id === held.id)!.permissions).toEqual({ canApprove: false, approveRefusal: refusal });
    expect((await haulierInvoiceService.get(OTHER_MANAGER, held.id)).permissions).toEqual({ canApprove: true, approveRefusal: null });
    await expect(haulierInvoiceService.approve(manager, held.id, "Claim withdrawn: pay in full")).rejects.toMatchObject({ code: "permission_denied", message: refusal });
    expect(mem.invoices.find((i) => i.id === held.id)!.status).toBe("NEEDS_APPROVAL");
    expect((await haulierInvoiceService.approve(OTHER_MANAGER, held.id, "Claim withdrawn: pay in full")).status).toBe("APPROVED");
  });

  it("says beside each invoice whether the reader may approve it, with the sentence the API would refuse them with", async () => {
    const OTHER_MANAGER = { userID: "00000000-0000-0000-0000-000000000004", companyID: COMPANY, role: "manager" };
    // A net total of 10,300 against 10,000 expected: it waits for a manager.
    const held = await haulierInvoiceService.create(user, invoice({ totalNet: 10_300, vatAmount: 2_163, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10_000, note: "" }] }));
    expect(held.status).toBe("NEEDS_APPROVAL");
    // Who entered it, a user, a manager who did not.
    expect(held.permissions).toEqual({ canApprove: false, approveRefusal: "Only a manager can approve a haulier invoice" });
    const entered = await haulierInvoiceService.create(manager, invoice({ invoiceNumber: "FV 2", totalNet: 1_200, vatAmount: 252, lines: [{ targetKind: "TRIP", targetId: LTL, invoiced: 1_200, note: "" }] }));
    expect(entered.status).toBe("NEEDS_APPROVAL");
    expect(entered.permissions).toEqual({ canApprove: false, approveRefusal: FOUR_EYES });
    await expect(haulierInvoiceService.approve(manager, entered.id, "Fee agreed")).rejects.toMatchObject({ code: "permission_denied", message: FOUR_EYES });
    expect((await haulierInvoiceService.get(manager, held.id)).permissions).toEqual({ canApprove: true, approveRefusal: null });
    // Who last changed the haulier's bank accounts.
    mem.profiles.set(H, profile({ bankAccountsChangedByUserId: M, bankAccountsChangedAt: new Date(Date.now() - 60 * 86_400_000) }));
    expect((await haulierInvoiceService.get(manager, held.id)).permissions).toEqual({ canApprove: false, approveRefusal: FOUR_EYES });
    expect((await haulierInvoiceService.get(OTHER_MANAGER, held.id)).permissions.canApprove).toBe(true);
    // Approved: nothing is left to approve.
    const approved = await haulierInvoiceService.approve(OTHER_MANAGER, held.id, "Fee agreed");
    expect(approved.permissions).toEqual({ canApprove: false, approveRefusal: null });
  });

  it("a claim lowered in the claims file: the invoice less what is still accepted waits for a manager too (Test Council S7-02)", async () => {
    setClaimsSource({ claimsFor: async () => new Map([[FTL, { accepted: 0.01, open: 0, givenUp: 1499.99 }]]) });
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 9999.99, vatAmount: 2100, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 9999.99, note: "" }] }));
    expect(inv).toMatchObject({ status: "NEEDS_APPROVAL", difference: 0 });
    expect(inv.holdReasons).toEqual([expect.stringContaining("1499.99 CZK no longer claimed")]);
  });

  it("takes off only what is accepted there: the haulier's lower invoice then matches exactly", async () => {
    claims(1500, 0);
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 8500, vatAmount: 1785, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 8500, note: "" }] }));
    expect(inv).toMatchObject({ status: "APPROVED", lines: [{ expected: 8500, claimed: 1500 }], creditOwed: [], payReasons: [] });
  });

  it("counts a claim accepted after the approval once: a credit owed back, said before the invoice is paid", async () => {
    const inv = await haulierInvoiceService.create(user, invoice());
    expect(inv).toMatchObject({ status: "APPROVED", creditOwed: [] });
    claims(1500, 0);
    const later = await haulierInvoiceService.get(manager, inv.id);
    expect(later.creditOwed).toEqual([{ ref: "LCZ2026000001", amount: 1500, currency: "CZK" }]);
    expect(later.payReasons).toEqual([
      "A credit of 1500.00 CZK is owed for LCZ2026000001 (a claim accepted after the approval): enter the haulier's credit note, or pay the invoice less it",
    ]);
    await expect(haulierInvoiceService.markPaid(manager, inv.id, undefined)).rejects.toMatchObject({ code: "failed_precondition" });
    const paid = await haulierInvoiceService.markPaid(manager, inv.id, undefined, "Paid 10,600 CZK: the claim offset");
    expect(paid.payment).not.toBeNull();
    // Paid or not, the credit stays owed until a credit note gives it.
    expect(paid.creditOwed).toEqual([{ ref: "LCZ2026000001", amount: 1500, currency: "CZK" }]);
  });

  it("says a claim opened after the approval before the invoice is paid", async () => {
    const inv = await haulierInvoiceService.create(user, invoice());
    claims(0, 700);
    expect((await haulierInvoiceService.get(manager, inv.id)).payReasons).toEqual([
      "A claim of 700.00 CZK on LCZ2026000001 is open in the job's claims file: wait for its answer before paying",
    ]);
  });

  it("refuses a save while the claims files cannot be read, and only says so on an approved invoice it shows", async () => {
    const inv = await haulierInvoiceService.create(user, invoice());
    setClaimsSource({
      claimsFor: async () => {
        throw APIError.unavailable(CLAIMS_UNREADABLE);
      },
    });
    await expect(haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 9", lines: [{ targetKind: "TRIP", targetId: LTL, invoiced: 1000, note: "" }], totalNet: 1000, vatAmount: 210 }))).rejects.toMatchObject({
      code: "unavailable",
    });
    expect((await haulierInvoiceService.get(manager, inv.id)).payReasons).toEqual([CLAIMS_NOT_READ]);
  });
});

describe("credit notes (Owl Council 3, F4 · H4 · F7)", () => {
  const claims = (accepted: number, open = 0) => setClaimsSource({ claimsFor: async () => new Map([[FTL, { accepted, open }]]) });
  const credit = (over: Record<string, unknown> = {}) => ({
    invoiceNumber: "DOB-7",
    issueDate: "2026-10-20",
    duzp: "2026-10-20",
    totalNet: 1500,
    vatAmount: 315,
    totalGross: 1815,
    lines: [{ targetKind: "TRIP" as const, targetId: FTL, invoiced: 1500, note: "Damage claim accepted" }],
    fileName: "dobropis.pdf",
    fileBase64: Buffer.from("%PDF-1.4 cn").toString("base64"),
    ...over,
  });
  /** An approved invoice of the FTL trip, its real cost sent; then a claim of 1,500 accepted after it. */
  const approvedThenClaimed = async () => {
    const inv = await haulierInvoiceService.create(user, invoice());
    expect(inv.status).toBe("APPROVED");
    claims(1500);
    mem.outbox = [];
    mem.events = [];
    return inv;
  };

  // Test Council S7-13: a credit note only entered, still waiting for a manager, used to clear "credit owed" and "Do not pay yet".
  it("keeps the credit owed and Do not pay yet while the credit note waits for a manager; no second note is asked for", async () => {
    const inv = await approvedThenClaimed();
    // Entered without its copy: it waits.
    const cn = await haulierInvoiceService.createCreditNote(user, inv.id, credit({ fileName: undefined, fileBase64: undefined }));
    expect(cn.status).toBe("NEEDS_APPROVAL");
    const shown = await haulierInvoiceService.get(user, inv.id);
    expect(shown.payReasons).toEqual([
      "A credit of 1500.00 CZK is owed for LCZ2026000001 (a claim accepted after the approval): its credit note of 1500.00 CZK is entered but not approved yet — a manager approves it first, or pay the invoice less the credit",
    ]);
    // The note is entered: nothing more is to be entered.
    expect(shown.creditOwed).toEqual([]);
    await expect(haulierInvoiceService.markPaid(manager, inv.id, null)).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("says beside a credit note whether its invoice is approved and paid, so its page asks nothing more for it", async () => {
    const inv = await approvedThenClaimed();
    const cn = await haulierInvoiceService.createCreditNote(user, inv.id, credit());
    expect(cn.creditsInvoice).toEqual({ id: inv.id, invoiceNumber: "FV 2026/101", status: "APPROVED", paidOn: null });
    mem.invoices.find((i) => i.id === inv.id)!.paidOn = "2026-10-20";
    expect((await haulierInvoiceService.get(user, cn.id)).creditsInvoice).toEqual({ id: inv.id, invoiceNumber: "FV 2026/101", status: "APPROVED", paidOn: "2026-10-20" });
    // An invoice shows no invoice of its own.
    expect((await haulierInvoiceService.get(user, inv.id)).creditsInvoice).toBeNull();
  });

  it("gives back the credit owed for a claim accepted after the approval: matched exactly, approved at once, the trip's real cost lowered once", async () => {
    const inv = await approvedThenClaimed();
    const cn = await haulierInvoiceService.createCreditNote(user, inv.id, credit());
    expect(cn).toMatchObject({
      kind: "CREDIT_NOTE",
      creditsInvoice: { id: inv.id, invoiceNumber: "FV 2026/101" },
      invoiceNumber: "DOB-7",
      currency: "CZK",
      status: "APPROVED",
      blockReasons: [],
      payReasons: [],
      lines: [{ target: { kind: "TRIP", id: FTL }, expected: 1500, invoiced: 1500, difference: 0 }],
    });
    // The trip's real cost on the Road job: the invoice's 10,000 less the credit note's 1,500, under both numbers.
    expect(mem.outbox).toEqual([
      expect.objectContaining({
        kind: "real_costs",
        shipmentId: S_ROAD,
        payload: {
          sourceRef: `trucking:trip:${FTL}`,
          realLines: [
            { description: "LCZ2026000001 · Line 0", amount: 7650, currency: "CZK", invoiceNumber: "FV 2026/101 less DOB-7" },
            { description: "LCZ2026000001 · Line 1", amount: 850, currency: "CZK", invoiceNumber: "FV 2026/101 less DOB-7" },
          ],
        },
      }),
    ]);
    expect(mem.events.map((e) => e.kind)).toEqual(["haulier_invoice_entered", "haulier_invoice_approved"]);
    // The invoice owes nothing back now and lists its credit note.
    const after = await haulierInvoiceService.get(manager, inv.id);
    expect(after).toMatchObject({ creditOwed: [], payReasons: [], creditNotes: [{ id: cn.id, invoiceNumber: "DOB-7", status: "APPROVED", totalNet: 1500, currency: "CZK" }] });
  });

  // Review of system-26: "Check again" on a credit note made the manager who pressed it one of its savers.
  it("Check again on a credit note leaves the manager free to approve it; an amount corrected after its first save never approves itself", async () => {
    const inv = await approvedThenClaimed();
    // 400 back against 1,500 owed: it waits for a manager.
    const body = credit({ totalNet: 400, vatAmount: 84, totalGross: 484, lines: [{ targetKind: "TRIP" as const, targetId: FTL, invoiced: 400, note: "Toll charged twice" }] });
    const cn = await haulierInvoiceService.createCreditNote(user, inv.id, body);
    expect(cn.status).toBe("NEEDS_APPROVAL");
    // What the web's "Check again" sends: the document as it is, no file.
    const { fileName: _f, fileBase64: _b, ...asItIs } = body;
    const resave = (over: object, version: number) =>
      haulierInvoiceService.update(manager, cn.id, { ...asItIs, haulierCustomerId: H, dueDate: null, receivedOn: cn.receivedOn, currency: "CZK", bankAccount: inv.bankAccount, version, ...over } as never);
    const again = await resave({}, cn.version);
    expect(mem.invoices.find((i) => i.id === cn.id)!.enteredByUserIds).toEqual([U]);
    expect(again.permissions).toEqual({ canApprove: true, approveRefusal: null });
    expect((await haulierInvoiceService.approve(manager, cn.id, "Toll was charged twice")).status).toBe("APPROVED");

    // Another one, its amount corrected to the exact credit owed after it was saved: held, and the corrector is a saver.
    const second = await haulierInvoiceService.createCreditNote(user, inv.id, credit({ invoiceNumber: "DOB-8", totalNet: 1_000, vatAmount: 210, totalGross: 1_210, lines: [{ targetKind: "TRIP" as const, targetId: FTL, invoiced: 1_000, note: "" }] }));
    expect(second.status).toBe("NEEDS_APPROVAL");
    const corrected = await haulierInvoiceService.update(manager, second.id, {
      invoiceNumber: "DOB-8", issueDate: "2026-10-20", duzp: "2026-10-20", totalNet: 1_100, vatAmount: 231, totalGross: 1_331,
      lines: [{ targetKind: "TRIP" as const, targetId: FTL, invoiced: 1_100, note: "" }],
      haulierCustomerId: H, dueDate: null, receivedOn: second.receivedOn, currency: "CZK", bankAccount: inv.bankAccount, version: second.version,
    } as never);
    expect(corrected).toMatchObject({ status: "NEEDS_APPROVAL", difference: 0 });
    expect(corrected.holdReasons).toContain(AMOUNTS_CORRECTED);
    expect(corrected.permissions).toEqual({ canApprove: false, approveRefusal: FOUR_EYES });
  });

  // The web offers Edit… on a credit note held for "Enter the DUZP first": the DUZP is added to the open note afterwards.
  it("an open credit note is saved again with its DUZP added afterwards, and then approves itself on an exact match", async () => {
    const inv = await approvedThenClaimed();
    const cn = await haulierInvoiceService.createCreditNote(user, inv.id, credit({ duzp: null }));
    expect(cn).toMatchObject({ status: "NEEDS_APPROVAL", holdReasons: [DUZP_NEEDED] });
    const { fileName: _f, fileBase64: _b, ...rest } = credit();
    const saved = await haulierInvoiceService.update(manager, cn.id, { ...rest, duzp: "2026-10-20", haulierCustomerId: H, dueDate: null, receivedOn: cn.receivedOn, currency: "CZK", bankAccount: inv.bankAccount, version: cn.version } as never);
    expect(saved).toMatchObject({ status: "APPROVED", duzp: "2026-10-20", holdReasons: [] });
  });

  it("is entered only against an approved invoice, and gives back only on its trips, never more than the line still holds", async () => {
    const open = await haulierInvoiceService.create(user, invoice({ totalNet: 10200, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10200, note: "" }] }));
    expect(open.status).toBe("NEEDS_APPROVAL");
    await expect(haulierInvoiceService.createCreditNote(user, open.id, credit())).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("against an approved invoice") });
    await haulierInvoiceService.reject(manager, open.id, "Wrong amount");
    const inv = await approvedThenClaimed();
    await expect(haulierInvoiceService.createCreditNote(user, inv.id, credit({ lines: [{ targetKind: "TRIP", targetId: LTL, invoiced: 100, note: "" }], totalNet: 100, vatAmount: 21, totalGross: 121 }))).rejects.toMatchObject({
      code: "invalid_argument",
      message: expect.stringContaining("is not on invoice FV 2026/101"),
    });
    await expect(haulierInvoiceService.createCreditNote(user, inv.id, credit({ lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10000.01, note: "" }], totalNet: 10000.01, vatAmount: 2100, totalGross: 12100.01 }))).rejects.toMatchObject({
      message: expect.stringContaining("can be given back at most 10000.00"),
    });
    const cn = await haulierInvoiceService.createCreditNote(user, inv.id, credit());
    // Against a credit note, never; and the room taken by the first one is gone for the next.
    await expect(haulierInvoiceService.createCreditNote(user, cn.id, credit({ invoiceNumber: "DOB-8" }))).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(haulierInvoiceService.createCreditNote(user, inv.id, credit({ invoiceNumber: "DOB-8", lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 9000, note: "" }], totalNet: 9000, vatAmount: 1890, totalGross: 10890 }))).rejects.toMatchObject({
      message: expect.stringContaining("can be given back at most 8500.00"),
    });
  });

  it("for anything but an accepted claim waits for a manager - never the one who entered it - and then lowers the real cost", async () => {
    const inv = await haulierInvoiceService.create(user, invoice());
    mem.outbox = [];
    // A price put right: no claim behind it.
    const cn = await haulierInvoiceService.createCreditNote(user, inv.id, credit({ totalNet: 400, vatAmount: 84, totalGross: 484, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 400, note: "Toll charged twice" }] }));
    expect(cn).toMatchObject({ status: "NEEDS_APPROVAL", difference: 400, lines: [{ expected: 0, invoiced: 400, difference: 400 }] });
    expect(mem.outbox).toEqual([]);
    await expect(haulierInvoiceService.approve({ ...manager, userID: U }, cn.id, "Toll was charged twice")).rejects.toMatchObject({ code: "permission_denied" });
    const approved = await haulierInvoiceService.approve(manager, cn.id, "Toll was charged twice");
    expect(approved.status).toBe("APPROVED");
    expect(mem.outbox).toEqual([expect.objectContaining({ kind: "real_costs", payload: expect.objectContaining({ realLines: [expect.objectContaining({ amount: 8640 }), expect.objectContaining({ amount: 960 })] }) })]);
    expect(mem.events.at(-1)).toMatchObject({ kind: "haulier_invoice_approved", payload: expect.objectContaining({ summary: "Credit note DOB-7 approved: the real cost of its trips lowered" }) });
  });

  it("waits for its copy, like an invoice, and is never blocked by the VAT register: nothing is paid on it", async () => {
    const inv = await approvedThenClaimed();
    mem.profiles.set(H, profile({ vatUnreliable: true }));
    const cn = await haulierInvoiceService.createCreditNote(user, inv.id, credit({ fileName: undefined, fileBase64: undefined }));
    expect(cn).toMatchObject({ status: "NEEDS_APPROVAL", blockReasons: [] });
    expect(cn.holdReasons).toEqual([expect.stringContaining("copy")]);
  });

  it("is settled, not paid: noted without the payment's checks, and owed the other way in What we owe until it is", async () => {
    const inv = await approvedThenClaimed();
    await haulierInvoiceService.markPaid(manager, inv.id, undefined, "Paid less the claim");
    const cn = await haulierInvoiceService.createCreditNote(user, inv.id, credit());
    expect(await haulierInvoiceService.unpaidOf(COMPANY, H)).toEqual({
      invoices: [expect.objectContaining({ id: cn.id, invoiceNumber: "DOB-7", totalGross: -1815, creditNote: true })],
      truncated: false,
    });
    const settled = await haulierInvoiceService.markPaid(manager, cn.id, undefined);
    expect(settled.payment).not.toBeNull();
    expect(mem.events.at(-1)).toMatchObject({ kind: "haulier_invoice_paid", payload: expect.objectContaining({ summary: expect.stringMatching(/^Credit note DOB-7 settled on .*: 1815.00 CZK given back$/) }) });
    expect((await haulierInvoiceService.unpaidOf(COMPANY, H)).invoices).toEqual([]);
  });

  it("is handed to Accounts Payable as what it gives back, below 0, with its invoice's number", async () => {
    const inv = await approvedThenClaimed();
    await haulierInvoiceService.createCreditNote(user, inv.id, credit());
    const { invoices } = await haulierInvoiceService.factsOf(COMPANY, {});
    expect(invoices.find((f) => f.kind === "CREDIT_NOTE")).toMatchObject({ invoiceNumber: "DOB-7", creditsInvoiceNumber: "FV 2026/101", net: -1500, vat: -315, gross: -1815 });
  });
});

describe("a CZK invoice against a price in EUR (Owl Council 3, F7)", () => {
  /** The FTL trip priced 400 EUR (360 + 40); the ČNB rate of the DUZP 25.1. */
  const eurTrip = (rate: number | null = 25.1) => {
    mem.trips.find((t) => t.id === FTL)!.buy = snapshot([360, 40], "EUR");
    vi.mocked(fx.fxResolve).mockResolvedValue({ rate, date: "2026-10-09", fixingDate: "2026-10-09" } as never);
  };
  const czk = (invoiced: number) => invoice({ totalNet: invoiced, vatAmount: Math.round(invoiced * 21) / 100, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced, note: "" }] });

  it("turns the EUR price into CZK at the ČNB rate of the DUZP, matches within 1 CZK of rounding, and sends the real cost in CZK", async () => {
    eurTrip();
    const inv = await haulierInvoiceService.create(user, czk(10040));
    expect(vi.mocked(fx.fxResolve)).toHaveBeenCalledWith({ currency: "EUR", date: "2026-10-09" });
    expect(inv).toMatchObject({
      status: "APPROVED",
      currency: "CZK",
      lines: [{ expected: 10040, invoiced: 10040, currency: "CZK", price: { currency: "EUR", expected: 400, rate: 25.1 } }],
    });
    expect(mem.outbox).toEqual([
      expect.objectContaining({
        kind: "real_costs",
        payload: expect.objectContaining({ realLines: [expect.objectContaining({ amount: 9036, currency: "CZK" }), expect.objectContaining({ amount: 1004, currency: "CZK" })] }),
      }),
    ]);
    // The haulier rounded to whole crowns: still a match.
    mem.trips.find((t) => t.id === LTL)!.buy = snapshot([33.33], "EUR");
    const rounded = await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2", totalNet: 837, vatAmount: 175.77, lines: [{ targetKind: "TRIP", targetId: LTL, invoiced: 837, note: "" }] }));
    expect(rounded).toMatchObject({ status: "APPROVED", lines: [{ expected: 836.58, invoiced: 837, difference: 0.42 }] });
  });

  it("waits for a manager when the CZK amount is off by more than the rounding", async () => {
    eurTrip();
    const inv = await haulierInvoiceService.create(user, czk(10100));
    expect(inv).toMatchObject({ status: "NEEDS_APPROVAL", lines: [{ expected: 10040, difference: 60 }] });
  });

  it("takes an accepted claim off in EUR before the price is turned into CZK", async () => {
    eurTrip();
    setClaimsSource({ claimsFor: async () => new Map([[FTL, { accepted: 40, open: 0 }]]) });
    const inv = await haulierInvoiceService.create(user, czk(9036));
    expect(inv).toMatchObject({ status: "APPROVED", lines: [{ expected: 9036, claimed: 1004, price: { expected: 360, rate: 25.1 } }] });
  });

  it("says when the rate cannot be read, never matching on a guess; an EUR invoice against a CZK price stays refused", async () => {
    eurTrip(null);
    await expect(haulierInvoiceService.create(user, czk(10040))).rejects.toMatchObject({ code: "unavailable", message: expect.stringContaining("The ČNB rate of 2026-10-09 could not be read") });
    await expect(
      haulierInvoiceService.create(user, invoice({ currency: "EUR", lines: [{ targetKind: "TRIP", targetId: LTL, invoiced: 40, note: "" }], totalNet: 40, vatAmount: 0 })),
    ).rejects.toMatchObject({ message: expect.stringMatching(/priced in CZK; enter it on a CZK invoice/) });
  });
});

// Test Council on system-26, fix step 2, part A: paying the haulier (S7-01, S7-03, S6-01, S10-02, S11-Q1 (b)).
describe("Test Council fix step 2: paying the haulier", () => {
  const DE_IBAN = "DE89370400440532013000";
  const OTHER_IBAN = "GB82WEST12345698765432";
  const haulierIs = (dic: string, country: string) =>
    vi.mocked(customers._internalHaulierList).mockResolvedValue({ hauliers: [{ id: H, companyName: "Bravo Trans", ico: "", dic, city: "Brno", country }] } as never);
  const screened = (result: string) =>
    vi.mocked(customers._internalScreeningOf).mockResolvedValue({ parties: [{ id: H, companyName: "Bravo", result, screenedAt: new Date().toISOString() }] } as never);
  const consignment = (ref: string) => mem.consignments.find((c) => c.ref === ref)! as unknown as { podReceivedAt: Date | null; podCheckedAt: Date | null; id: string };
  const vetted = (vatIdentity: { dic: string; country: string }) => ({
    insurer: "",
    insurancePolicyNo: "",
    insuranceLimit: null,
    insuranceCurrency: "EUR",
    insuranceValidTo: null,
    licenceNo: "",
    licenceValidTo: null,
    licenceUnlimited: true,
    adrCapable: false,
    preferredLanes: [],
    vatIdentity,
  });

  afterEach(() => {
    vi.mocked(customers._internalScreeningOf).mockReset();
    vi.mocked(customers._internalScreeningOf).mockImplementation((async ({ customerIds }: { customerIds: string[] }) => ({
      parties: customerIds.map((id) => ({ id, companyName: "", result: "clear", screenedAt: new Date().toISOString() })),
    })) as never);
  });

  it("S7-01: a haulier that is no Czech VAT payer is never paid into an account only the invoice names", async () => {
    haulierIs("SK2020123456", "SK");
    mem.profiles.set(H, profile({ bankAccountPublished: false, bankAccounts: [DE_IBAN], vatCheckedAt: null }));
    // The redirected invoice: the amount matches, the copy is attached, the POD is checked - only the account is new.
    const redirected = await haulierInvoiceService.create(user, invoice({ vatAmount: 0, bankAccount: OTHER_IBAN }));
    expect(redirected).toMatchObject({ status: "BLOCKED", blockReasons: [expect.stringContaining(`Bank account ${OTHER_IBAN} is not one of the haulier's bank accounts on file`)] });
    expect(mem.outbox).toEqual([]);
    for (const who of [manager, admin]) {
      await expect(haulierInvoiceService.approve(who, redirected.id, "Pay it anyway")).rejects.toMatchObject({
        code: "failed_precondition",
        message: expect.stringMatching(/^Payment cannot be approved: Bank account .* is not one of the haulier's bank accounts on file/),
      });
    }
    // Into its own account abroad it approves itself, as before.
    await haulierInvoiceService.reject(manager, redirected.id, "Not the haulier's account");
    expect(await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/102", vatAmount: 0, bankAccount: DE_IBAN }))).toMatchObject({ status: "APPROVED", blockReasons: [] });
  });

  it("S7-01: nor a Czech haulier without a VAT id; and an account taken off the list after the approval stops Mark paid", async () => {
    haulierIs("", "CZ");
    const redirected = await haulierInvoiceService.create(user, invoice({ vatAmount: 0, duzp: null, bankAccount: DE_IBAN }));
    expect(redirected).toMatchObject({ status: "BLOCKED", blockReasons: [expect.stringContaining("is not one of the haulier's bank accounts on file")] });
    await haulierInvoiceService.reject(manager, redirected.id, "Not the haulier's account");

    const inv = await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/102", vatAmount: 0, duzp: null }));
    expect(inv).toMatchObject({ status: "APPROVED", payReasons: [] });
    mem.profiles.set(H, profile({ bankAccounts: [] }));
    expect((await haulierInvoiceService.get(manager, inv.id)).payReasons).toEqual([expect.stringContaining("is not one of the haulier's bank accounts on file")]);
    await expect(haulierInvoiceService.markPaid(manager, inv.id, undefined)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("bank accounts on file") });
  });

  it("S7-03: clearing the VAT id, or moving the seat abroad, does not switch the VAT register's rules off", async () => {
    // Approved by a manager as a Czech VAT payer; its account is not published in the register.
    mem.profiles.set(H, profile({ bankAccountPublished: false, vetted: vetted({ dic: "CZ1", country: "CZ" }) }));
    haulierIs("", "CZ");
    const cleared = await haulierInvoiceService.create(user, invoice({ vatAmount: 0 }));
    expect(cleared).toMatchObject({ status: "BLOCKED", blockReasons: ["The haulier's bank account is not marked as published in the VAT register"] });
    await haulierInvoiceService.reject(manager, cleared.id, "Entered again");
    haulierIs("CZ1", "SK");
    const moved = await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/102", vatAmount: 0 }));
    expect(moved.status).toBe("BLOCKED");
    await haulierInvoiceService.reject(manager, moved.id, "Entered again");

    // Nothing else wrong: still never approved by itself on a changed identity, and the manager sees why.
    mem.profiles.set(H, profile({ vetted: vetted({ dic: "CZ1", country: "CZ" }) }));
    haulierIs("", "CZ");
    const held = await haulierInvoiceService.create(user, invoice({ invoiceNumber: "FV 2026/103", vatAmount: 0 }));
    expect(held.status).toBe("NEEDS_APPROVAL");
    expect(held.holdReasons).toEqual([
      "No VAT on a Czech VAT payer's invoice: a manager must check the VAT before the payment",
      "The haulier's VAT id or country in the Customer Database (no VAT id, CZ) is not what a manager approved the haulier with (CZ1, CZ): a manager must approve the payment, and approves the haulier again if the change is right",
    ]);
    // The invoice keeps the identity the rules were read with, so Mark paid reads the register's rules too.
    expect(mem.invoices[0]).toMatchObject({ haulierVatId: "CZ1", haulierCountry: "CZ" });
  });

  it("S6-01: a POD voided or an exception opened after the save is on the open invoice, and kept with the manager's approval", async () => {
    // Held for another reason on the day it was typed: the POD was checked then.
    mem.profiles.set(H, profile({ bankAccountsChangedAt: new Date(Date.now() - 5 * 86_400_000), bankAccountsChangedBy: "Petr", bankAccountsChangedByUserId: "00000000-0000-0000-0000-000000000009" }));
    const held = await haulierInvoiceService.create(user, invoice());
    expect(held.holdReasons).toHaveLength(1);
    Object.assign(consignment("TCZ2026000001"), { podReceivedAt: null, podCheckedAt: null });
    openExceptions.set(consignment("TCZ2026000001").id, 1);
    const since = ["TCZ2026000001: no POD is in yet: a manager must approve the payment", "TCZ2026000001: a delivery exception is open: a manager must approve the payment"];
    const shown = await haulierInvoiceService.get(manager, held.id);
    expect(shown.holdReasons).toEqual([held.holdReasons[0], ...since]);
    // Review 3 R3A-1: an approval sent from a page opened before the POD was voided is refused, to be looked at again.
    await expect(haulierInvoiceService.approve(manager, held.id, "Agreed with the consignee by phone", null, held.holdReasons)).rejects.toMatchObject({
      code: "aborted",
      message: "The POD or the delivery exceptions of this invoice changed since you opened it: reload the invoice and look again at what holds it",
    });
    await expect(haulierInvoiceService.approve(manager, held.id, "Agreed with the consignee by phone")).rejects.toMatchObject({ code: "aborted" });
    expect(mem.invoices[0]!.status).toBe("NEEDS_APPROVAL");
    const approved = await haulierInvoiceService.approve(manager, held.id, "Agreed with the consignee by phone", null, shown.holdReasons);
    expect(approved.holdReasons).toEqual([held.holdReasons[0], ...since]);
    const said = mem.events.filter((e) => e.kind === "haulier_invoice_approved").at(-1)!.payload as { summary: string };
    expect(said.summary).toContain("open at the approval: TCZ2026000001: no POD is in yet");
    // What the manager approved knowingly is not said again as "Do not pay yet".
    expect(approved.payReasons).toEqual([]);
  });

  it("S6-01: a POD taken back or an exception opened after the approval says Do not pay yet, and Mark paid asks for the reason", async () => {
    const inv = await haulierInvoiceService.create(user, invoice());
    expect(inv).toMatchObject({ status: "APPROVED", payReasons: [] });
    Object.assign(consignment("TCZ2026000001"), { podReceivedAt: null, podCheckedAt: null });
    openExceptions.set(consignment("TCZ2026000001").id, 1);
    const reasons = [
      "TCZ2026000001: its POD was taken back after the approval and none is in: wait for a POD our team has checked before paying",
      "TCZ2026000001: a delivery exception was opened after the approval: wait for a manager's decision on it before paying",
    ];
    expect((await haulierInvoiceService.get(manager, inv.id)).payReasons).toEqual(reasons);
    await expect(haulierInvoiceService.markPaid(manager, inv.id, undefined)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("its POD was taken back after the approval") });
    const paid = await haulierInvoiceService.markPaid(manager, inv.id, undefined, "Paid on Monday before the POD was voided");
    expect(paid.payment).not.toBeNull();
  });

  // Review 3 R3A-1, the reviewer's week: the haulier's invoice comes before our team has the POD.
  it("S6-01: a POD missing when the invoice was typed, in and checked at the approval, and voided after it says Do not pay yet", async () => {
    const c = consignment("TCZ2026000001");
    const pod = { podReceivedAt: c.podReceivedAt, podCheckedAt: c.podCheckedAt };
    // Monday: 60,000 CZK typed in; no POD is in yet.
    (mem.trips.find((t) => t.id === FTL) as unknown as { buy: PriceSnapshot }).buy = snapshot([60_000]);
    Object.assign(c, { podReceivedAt: null, podCheckedAt: null });
    openExceptions.set(c.id, 1);
    const typed = await haulierInvoiceService.create(user, invoice({ totalNet: 60_000, vatAmount: 12_600, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 60_000, note: "" }] }));
    const NO_POD = "TCZ2026000001: no POD is in yet: a manager must approve the payment";
    const EXCEPTION = "TCZ2026000001: a delivery exception is open: a manager must approve the payment";
    const SECOND = "Above 50,000 CZK: a second person must approve the payment";
    expect(typed.holdReasons).toEqual([SECOND, NO_POD, EXCEPTION]);
    // Tuesday: the POD comes in and is checked, the exception is closed. The open invoice no longer says they hold it.
    Object.assign(c, pod);
    openExceptions.clear();
    const shown = await haulierInvoiceService.get(manager, typed.id);
    expect(shown.holdReasons).toEqual([SECOND]);
    // Wednesday: the second manager approves; the holds kept are those of that moment.
    const approved = await haulierInvoiceService.approve(manager, typed.id, "Second person: checked against the order", null, shown.holdReasons);
    expect(approved).toMatchObject({ status: "APPROVED", holdReasons: [SECOND], payReasons: [] });
    // Thursday: the POD is voided (another delivery's CMR), and a damage exception is opened.
    Object.assign(c, { podReceivedAt: null, podCheckedAt: null });
    openExceptions.set(c.id, 1);
    // Friday: Do not pay yet, in Trucking and in what Accounts Payable reads; Mark paid is stopped.
    const reasons = [
      "TCZ2026000001: its POD was taken back after the approval and none is in: wait for a POD our team has checked before paying",
      "TCZ2026000001: a delivery exception was opened after the approval: wait for a manager's decision on it before paying",
    ];
    expect((await haulierInvoiceService.get(manager, typed.id)).payReasons).toEqual(reasons);
    expect((await haulierInvoiceService.factsOf(COMPANY, {})).invoices[0]!.payReasons).toEqual(reasons);
    await expect(haulierInvoiceService.markPaid(manager, typed.id, undefined)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("its POD was taken back after the approval") });
    expect(mem.invoices[0]!.paidOn ?? null).toBeNull();
  });

  // Review 3 R3A-3.
  it("S11-03/04: a manager marks an approved document as entered in Pohoda by hand, with who and why, and can take it back", async () => {
    const open = await haulierInvoiceService.create(user, invoice({ totalNet: 10_300, vatAmount: 2_163, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10_000, note: "" }] }));
    await expect(haulierInvoiceService.pohodaByHand(manager, open.id, true, "Booked by hand in Pohoda")).rejects.toMatchObject({ code: "failed_precondition", message: "Only an approved document is entered in Pohoda" });
    const inv = await haulierInvoiceService.approve(manager, open.id, "Fee agreed");
    expect(inv).toMatchObject({ status: "APPROVED", pohodaExportedAt: null, pohodaByHand: null });
    await expect(haulierInvoiceService.pohodaByHand(user, inv.id, true, "Booked by hand")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(haulierInvoiceService.pohodaByHand(manager, inv.id, true, " ")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(haulierInvoiceService.pohodaByHand(manager, inv.id, false, "Not entered")).rejects.toMatchObject({ code: "failed_precondition" });
    const marked = await haulierInvoiceService.pohodaByHand(manager, inv.id, true, "Left out of the January file: booked by hand, doc. 2027/0041");
    expect(marked.pohodaExportedAt).toEqual(expect.any(String));
    expect(marked.pohodaByHand).toEqual({ by: "Jana Nováková", reason: "Left out of the January file: booked by hand, doc. 2027/0041" });
    expect(mem.events.at(-1)).toMatchObject({ payload: expect.objectContaining({ summary: expect.stringContaining("marked as entered in Pohoda by hand"), reason: "Left out of the January file: booked by hand, doc. 2027/0041" }) });
    await expect(haulierInvoiceService.pohodaByHand(manager, inv.id, true, "Again")).rejects.toMatchObject({ message: "It is already marked as entered in Pohoda by hand" });
    const back = await haulierInvoiceService.pohodaByHand(manager, inv.id, false, "Marked the wrong invoice");
    expect(back).toMatchObject({ pohodaExportedAt: null, pohodaByHand: null });
    // One that went in an export's file is not "by hand", and its mark is not this one's to take back.
    Object.assign(mem.invoices[0]!, { pohodaExportedAt: new Date(), pohodaByHandBy: null });
    await expect(haulierInvoiceService.pohodaByHand(manager, inv.id, true, "Booked by hand")).rejects.toMatchObject({ message: "It went to Pohoda in an export already" });
    await expect(haulierInvoiceService.pohodaByHand(manager, inv.id, false, "Take it back")).rejects.toMatchObject({ code: "failed_precondition" });
  });

  // Review of system-26: an export does not give the document a new version, so the mark could write over its filing.
  it("never marks a document an export filed in the same moment: the export's mark stays, the manager is told to look again", async () => {
    const open = await haulierInvoiceService.create(user, invoice({ totalNet: 10_300, vatAmount: 2_163, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10_000, note: "" }] }));
    const inv = await haulierInvoiceService.approve(manager, open.id, "Fee agreed");
    const exportId = randomUUID();
    const filedAt = new Date("2026-11-02T08:00:00Z");
    // The export files it while the manager's mark is on its way (after the mark's checks, before its write).
    const { userName } = await import("../lib/users");
    vi.mocked(userName).mockImplementationOnce(async () => {
      Object.assign(mem.invoices.find((i) => i.id === inv.id)!, { pohodaExportId: exportId, pohodaExportedAt: filedAt });
      return "Jana Nováková";
    });
    await expect(haulierInvoiceService.pohodaByHand(manager, inv.id, true, "Booked by hand")).rejects.toMatchObject({ code: "aborted", message: POHODA_MARK_CONFLICT });
    expect(mem.invoices.find((i) => i.id === inv.id)).toMatchObject({ pohodaExportId: exportId, pohodaExportedAt: filedAt });
    expect(mem.invoices.find((i) => i.id === inv.id)!.pohodaByHandBy ?? null).toBeNull();
  });

  it("S10-02: a sanctions hit found after the approval says Do not pay yet and stops Mark paid; a screening that cannot be read stops Mark paid only", async () => {
    const inv = await haulierInvoiceService.create(user, invoice());
    expect(inv).toMatchObject({ status: "APPROVED", payReasons: [] });
    screened("match");
    expect((await haulierInvoiceService.get(manager, inv.id)).payReasons).toEqual(["Bravo Trans: its sanctions screening found a match - a manager clears it in the Customer Database first"]);
    await expect(haulierInvoiceService.markPaid(manager, inv.id, undefined)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("its sanctions screening found a match") });
    expect(mem.invoices[0]!.paidOn ?? null).toBeNull();

    vi.mocked(customers._internalScreeningOf).mockRejectedValue(new Error("customers down"));
    // Not on every invoice whenever the Customer Database is slow.
    expect((await haulierInvoiceService.get(manager, inv.id)).payReasons).toEqual([]);
    await expect(haulierInvoiceService.markPaid(manager, inv.id, undefined)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("could not be read") });
    // A payment already made is noted with the reason.
    expect((await haulierInvoiceService.markPaid(manager, inv.id, undefined, "Paid from the bank on Friday")).payment).not.toBeNull();
  });

  it("S11-Q1 (b): what was claimed back from the haulier at the approval is credit owed - Mark paid warns, and the exact credit note approves itself", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 10200, vatAmount: 2142, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10200, note: "waiting" }] }));
    const approved = await haulierInvoiceService.approve(manager, inv.id, "Waiting time was not agreed", { action: "CLAIM" });
    expect(approved.creditOwed).toEqual([{ ref: "LCZ2026000001", amount: 200, currency: "CZK" }]);
    expect(approved.payReasons).toEqual([
      "A credit of 200.00 CZK is owed for LCZ2026000001 (what was above the expected cost, claimed back from the haulier at the approval): enter the haulier's credit note, or pay the invoice less it",
    ]);
    await expect(haulierInvoiceService.markPaid(manager, inv.id, undefined)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("A credit of 200.00 CZK is owed") });

    const note = await haulierInvoiceService.createCreditNote(user, inv.id, {
      invoiceNumber: "DOB-9",
      issueDate: "2026-10-20",
      duzp: "2026-10-20",
      totalNet: 200,
      vatAmount: 42,
      totalGross: 242,
      lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 200, note: "Waiting time" }],
      fileName: "dobropis.pdf",
      fileBase64: Buffer.from("%PDF-1.4 cn").toString("base64"),
    });
    expect(note).toMatchObject({ status: "APPROVED", lines: [{ expected: 200, invoiced: 200, difference: 0 }] });
    expect(await haulierInvoiceService.get(manager, inv.id)).toMatchObject({ payReasons: [], creditOwed: [] });
  });

  it("S11-Q1 (b): a difference absorbed or recharged is not owed back", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 10200, vatAmount: 2142, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10200, note: "waiting" }] }));
    const approved = await haulierInvoiceService.approve(manager, inv.id, "Waiting time agreed", { action: "ABSORB" });
    expect(approved).toMatchObject({ creditOwed: [], payReasons: [] });
  });
});

// Test Council S6-08, S6-09: saving an invoice again as it is, and invoices from before the copy, DUZP and received day were kept.
describe("an invoice saved again", () => {
  const held = async () => {
    mem.consignments.find((c) => c.ref === "TCZ2026000001")!.cancelledAt = null;
    (mem.consignments.find((c) => c.ref === "TCZ2026000001") as unknown as { podCheckedAt: Date | null }).podCheckedAt = null;
    return haulierInvoiceService.create(user, invoice());
  };
  const stored = (id: string) => mem.invoices.find((i) => i.id === id)!;

  it("Check again by a manager is no entry: that manager may still approve it (S6-08)", async () => {
    const inv = await held();
    const { fileName: _f, fileBase64: _b, ...asItIs } = invoice();
    const again = await haulierInvoiceService.update(manager, inv.id, { ...asItIs, version: inv.version });
    expect(again.status).toBe("NEEDS_APPROVAL");
    expect(stored(inv.id).enteredByUserIds).toEqual([U]);
    await expect(haulierInvoiceService.approve(manager, inv.id, "POD seen by phone with the consignee")).resolves.toMatchObject({ status: "APPROVED" });
  });

  it("a changed figure, or a new copy, still makes the saver one of those who entered it (S6-08)", async () => {
    const inv = await held();
    const { fileName: _f, fileBase64: _b, ...asItIs } = invoice();
    const changed = await haulierInvoiceService.update(manager, inv.id, { ...asItIs, duzp: "2026-10-08", version: inv.version });
    expect(stored(inv.id).enteredByUserIds).toEqual([U, M]);
    await expect(haulierInvoiceService.approve(manager, inv.id, "POD seen by phone")).rejects.toMatchObject({ code: "permission_denied", message: FOUR_EYES });
    const withCopy = await haulierInvoiceService.update(admin, inv.id, { ...invoice({ duzp: "2026-10-08" }), version: changed.version });
    expect(withCopy.version).toBeGreaterThan(changed.version);
  });

  it("keeps an older invoice without a received day as it is: the printed due date stays, the day of the save is not taken (S6-09 (a))", async () => {
    const inv = await held();
    // As it was saved before trucking migration 0018: no received day, the due date the printed one.
    Object.assign(stored(inv.id), { receivedOn: null, statedDueDate: null, dueDate: "2026-11-09" });
    const { fileName: _f, fileBase64: _b, ...asItIs } = invoice();
    const again = await haulierInvoiceService.update(user, inv.id, { ...asItIs, receivedOn: null, version: stored(inv.id).version });
    expect(again).toMatchObject({ receivedOn: null, dueDate: "2026-11-09", statedDueDate: "2026-11-09" });
  });

  it("says Do not pay yet on an approved invoice that has no copy or no DUZP on file, and Mark paid asks why (S6-09 (b))", async () => {
    const inv = await haulierInvoiceService.create(user, invoice());
    expect(inv.status).toBe("APPROVED");
    expect(inv.payReasons).toEqual([]);
    // Approved before the copy and the DUZP were asked for.
    Object.assign(stored(inv.id), { fileStorageKey: null, fileName: null, duzp: null });
    const shown = await haulierInvoiceService.get(user, inv.id);
    expect(shown.payReasons).toEqual([
      "No copy of the invoice is on file: have the paper in hand before paying",
      "No DUZP (date of taxable supply) is on file for this VAT payer's invoice: check it on the paper before paying",
    ]);
    await expect(haulierInvoiceService.markPaid(manager, inv.id, null)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(haulierInvoiceService.markPaid(manager, inv.id, null, "Paper invoice checked in the binder")).resolves.toMatchObject({ payment: expect.objectContaining({ byName: "Jana Nováková" }) });
  });
});

// Test Council S7-08, S7-23.
describe("the VAT register and identity on entry", () => {
  it("reads the VAT register when an invoice is entered and saved again, as at an approval (S7-08)", async () => {
    const read = vi.fn(async () => ({ checks: [] }));
    Object.assign(customers, { _internalVatRegisterCheck: read });
    try {
      const { fileName: _f, fileBase64: _b, ...noCopy } = invoice();
      const inv = await haulierInvoiceService.create(user, noCopy);
      expect(read).toHaveBeenCalledWith({ customerIds: [H] }, undefined);
      await haulierInvoiceService.update(user, inv.id, { ...invoice(), version: inv.version });
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      Object.assign(customers, { _internalVatRegisterCheck: undefined });
    }
  });

  it("reads an approved invoice saved without its VAT id and country by those the haulier was approved with, not as a Czech payer's for ever (S7-23)", async () => {
    // A haulier from Slovakia, approved as such, paid into its account abroad.
    const IBAN_SK = "SK3112000000198742637541";
    vi.mocked(customers._internalHaulierList).mockResolvedValue({ hauliers: [{ id: H, companyName: "Bravo Trans", ico: "", dic: "SK2020123456", city: "Žilina", country: "SK" }] } as never);
    mem.profiles.set(H, profile({ bankAccounts: [IBAN_SK], bankAccountPublished: false, vatCheckedAt: null, vetted: { insurer: "", insurancePolicyNo: "", insuranceLimit: null, insuranceCurrency: "EUR", insuranceValidTo: null, licenceNo: "", licenceValidTo: null, licenceUnlimited: true, adrCapable: false, preferredLanes: [], vatIdentity: { dic: "SK2020123456", country: "SK" } } }));
    const inv = await haulierInvoiceService.create(user, invoice({ bankAccount: IBAN_SK, vatAmount: 0 }));
    expect(inv).toMatchObject({ status: "APPROVED", payReasons: [] });
    // As saved before trucking migration 0019: no identity on the invoice.
    Object.assign(mem.invoices.find((i) => i.id === inv.id)!, { haulierVatId: null, haulierCountry: null });
    expect((await haulierInvoiceService.get(user, inv.id)).payReasons).toEqual([]);
    await expect(haulierInvoiceService.markPaid(manager, inv.id, null)).resolves.toMatchObject({ payment: expect.anything() });
  });
});

// Money actions once the pilot list and the finance list are gone: the role and the four-eyes rule decide, and no
// switch row, pilot list or finance list exists to ask (Trucking is open to every company).
describe("money rules with no switch", () => {
  it("refuses approval by a user even though no pilot or finance list exists", async () => {
    const inv = await haulierInvoiceService.create(user, invoice({ totalNet: 10200, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10200, note: "" }] }));
    await expect(haulierInvoiceService.approve(user, inv.id, "Waiting time agreed")).rejects.toMatchObject({ code: "permission_denied", message: "Only a manager can approve a haulier invoice" });
    await expect(haulierInvoiceService.approve({ ...user, userID: "00000000-0000-0000-0000-000000000009" }, inv.id, "Waiting time agreed")).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("refuses a second approval by the same manager (four-eyes) with no switch", async () => {
    const inv = await haulierInvoiceService.create(manager, invoice({ totalNet: 10200, lines: [{ targetKind: "TRIP", targetId: FTL, invoiced: 10200, note: "" }] }));
    await expect(haulierInvoiceService.approve(manager, inv.id, "Waiting time agreed")).rejects.toMatchObject({ code: "permission_denied", message: FOUR_EYES });
    await expect(haulierInvoiceService.approve(manager, inv.id, "Waiting time agreed, again")).rejects.toMatchObject({ code: "permission_denied", message: FOUR_EYES });
  });

  it("needs a second person above 50 000 CZK with no switch", async () => {
    const trip = bigTrip(60000);
    const big = await haulierInvoiceService.create(user, invoice({ totalNet: 60000, vatAmount: 12600, lines: [{ targetKind: "TRIP", targetId: trip, invoiced: 60000, note: "" }] }));
    expect(big).toMatchObject({ status: "NEEDS_APPROVAL", holdReasons: ["Above 50,000 CZK: a second person must approve the payment"] });
    // The person who entered it cannot be the second person, even a manager.
    await expect(haulierInvoiceService.approve({ ...manager, userID: U }, big.id, "Checked against the CMR")).rejects.toMatchObject({ code: "permission_denied" });
    expect((await haulierInvoiceService.approve(manager, big.id, "Checked against the CMR")).status).toBe("APPROVED");
  });
});
