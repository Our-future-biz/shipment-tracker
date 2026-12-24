import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

// The statements a draft is saved, approved, thrown away and has its ports picked with, and some of
// the reads of its rows, run against a stand-in for the database that records what is done, in
// order: the company's rows only, and the locks that keep two users from interleaving.
const fake = vi.hoisted(() => {
  const state = {
    steps: [] as string[],
    selects: [] as { table: unknown; where: unknown; lock: string | null }[],
    inserts: [] as { table: unknown; values: unknown }[],
    updates: [] as { table: unknown; values: Record<string, unknown>; where: unknown }[],
    deletes: [] as { table: unknown; where: unknown }[],
    /** What each select, insert or update returns, in turn; one past the list returns nothing. */
    returned: [] as unknown[][],
  };
  const next = () => state.returned.shift() ?? [];
  const run = (name: string) => ({
    execute: async () => {
      state.steps.push(`${name} execute`);
    },
    select: () => ({
      from: (table: unknown) => ({
        // The lookup of the same file: joined to its tariff, the newest one.
        innerJoin: () => ({
          where: (where: unknown) => ({
            orderBy: () => ({
              limit: async () => {
                state.steps.push(`${name} select`);
                state.selects.push({ table, where, lock: null });
                return next();
              },
            }),
          }),
        }),
        where: (where: unknown) => {
          const entry = { table, where, lock: null as string | null };
          state.selects.push(entry);
          return {
            for: async (lock: string) => {
              state.steps.push(`${name} select for ${lock}`);
              entry.lock = lock;
              return next();
            },
            then: (resolve: (rows: unknown[]) => unknown, reject: (err: unknown) => unknown) => {
              state.steps.push(`${name} select`);
              return Promise.resolve(next()).then(resolve, reject);
            },
          };
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: (values: unknown) => {
        state.inserts.push({ table, values });
        return {
          then: (resolve: (rows: unknown[]) => unknown) => {
            state.steps.push(`${name} insert`);
            return Promise.resolve([]).then(resolve);
          },
          returning: async () => {
            state.steps.push(`${name} insert`);
            return next();
          },
        };
      },
    }),
    delete: (table: unknown) => ({
      where: async (where: unknown) => {
        state.steps.push(`${name} delete`);
        state.deletes.push({ table, where });
      },
    }),
    update: (table: unknown) => ({
      set: (values: Record<string, unknown>) => ({
        where: (where: unknown) => {
          state.steps.push(`${name} update`);
          state.updates.push({ table, values, where });
          return { returning: async () => next(), then: (resolve: (rows: unknown[]) => unknown) => Promise.resolve([]).then(resolve) };
        },
      }),
    }),
  });
  const tx = run("tx");
  const db = {
    ...run("db"),
    transaction: async (work: (transaction: typeof tx) => Promise<unknown>) => {
      state.steps.push("begin");
      const result = await work(tx);
      state.steps.push("commit");
      return result;
    },
  };
  return { state, db };
});

vi.mock("../db/db", () => ({ db: fake.db }));

import type { RailLayout, TariffFinding } from "../interfaces/interfaces";
import { tariffRepository, type DraftFields } from "../repositories/tariff.repository";
import { collectionAreaTable, collectionRateTable, oceanPortTable, railRateTable, tariffChangeTable, tariffTable, tariffVersionTable } from "../schemas/tariff.schema";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const TARIFF = "00000000-0000-0000-0000-0000000000a1";
const VERSION = "00000000-0000-0000-0000-0000000000b1";

const MAREK = { userId: "00000000-0000-0000-0000-0000000000c1", name: "Marek" };
const STORED_AT = new Date("2026-12-24T13:05:00.000Z");

const dialect = new PgDialect();
/** A piece of a statement as Postgres gets it: its text and its parameters. */
const sent = (piece: unknown) => {
  const { sql, params } = dialect.sqlToQuery(piece as SQL);
  return { sql, params };
};

const LAYOUT: RailLayout = {
  sheet: "Road",
  headerRow: 3,
  firstDataRow: 4,
  lastDataRow: null,
  columns: { country: "A", postcode: "B", place: "C", region: null, via: "D", emptyDepot: "D", note: null, validFrom: null, validTo: null },
  bands: [],
  currency: "EUR",
  validFrom: "2026-01-01",
  validTo: null,
  defaultCountry: "CZ",
  conditions: [],
  links: [],
  name: "Hamburg – Czechia",
};
const FIELDS: DraftFields = { currency: "EUR", layout: LAYOUT, layoutSource: "ai" };

beforeEach(() => {
  fake.state.steps = [];
  fake.state.selects = [];
  fake.state.inserts = [];
  fake.state.updates = [];
  fake.state.deletes = [];
  fake.state.returned = [];
});

describe("createDraft", () => {
  it("numbers the draft after the last version under the company's locked live tariff", async () => {
    fake.state.returned = [[{ id: TARIFF }], [{ last: 3 }], [{ id: VERSION, versionNo: 4 }]];
    await expect(tariffRepository.createDraft(COMPANY, { tariffId: TARIFF }, FIELDS, [])).resolves.toEqual({ id: VERSION, versionNo: 4 });

    expect(fake.state.steps).toEqual(["begin", "tx select for update", "tx select", "tx insert", "commit"]);
    const lock = fake.state.selects[0]!;
    expect(lock.table).toBe(tariffTable);
    expect(sent(lock.where)).toEqual({
      sql: '("tariff"."id" = $1 and "tariff"."company_id" = $2 and "tariff"."deleted_at" is null)',
      params: [TARIFF, COMPANY],
    });
    expect(sent(fake.state.selects[1]!.where)).toEqual({
      sql: '("tariff_version"."company_id" = $1 and "tariff_version"."tariff_id" = $2)',
      params: [COMPANY, TARIFF],
    });
    expect(fake.state.inserts[0]!.values).toMatchObject({ companyId: COMPANY, tariffId: TARIFF, versionNo: 4, status: "draft" });
  });

  it("refuses a tariff that is not the company's live one and saves nothing", async () => {
    fake.state.returned = [[]];
    await expect(tariffRepository.createDraft(COMPANY, { tariffId: TARIFF }, FIELDS, [])).rejects.toMatchObject({ code: "not_found" });
    expect(fake.state.inserts).toEqual([]);
    expect(fake.state.steps).not.toContain("commit");
  });

  it("refuses a file the supplier's tariffs already have, looked for once no other save of it runs", async () => {
    const withFile = { ...FIELDS, sourceSha256: "abc" };
    const same = { tariffName: "Hamburg – Czechia", versionNo: 2, status: "draft", createdAt: STORED_AT, createdBy: "Jana Nová" };
    fake.state.returned = [[same]];
    const fresh = { supplierCustomerId: "s1", mode: "rail" as const, name: "New", ports: [], directions: [] };
    await expect(tariffRepository.createDraft(COMPANY, fresh, withFile, [])).rejects.toMatchObject({
      code: "already_exists",
      message: 'This file is already uploaded: version 2 of "Hamburg – Czechia" (a draft), 24.12.2026 14:05 by Jana Nová.',
    });
    expect(fake.state.steps).toEqual(["begin", "tx execute", "tx select"]);
    expect(sent(fake.state.selects[0]!.where).params).toEqual([COMPANY, "abc", COMPANY, "s1", "rail"]);
    expect(fake.state.inserts).toEqual([]);

    // Wanted all the same: saved without looking.
    fake.state.steps = [];
    fake.state.returned = [[{ id: TARIFF }], [{ last: null }], [{ id: VERSION, versionNo: 1 }]];
    await tariffRepository.createDraft(COMPANY, fresh, withFile, [], { allowSameFile: true });
    expect(fake.state.steps).not.toContain("tx execute");
  });
});

describe("update", () => {
  const stored = { id: TARIFF, companyId: COMPANY, mode: "rail", name: "Hamburg", ports: ["DEHAM"], directions: ["import"], freightModes: [], updatedAt: STORED_AT };

  it("records what changed, with who and when, in the change's transaction", async () => {
    fake.state.returned = [[stored], [{ ...stored, ports: ["DEHAM", "SIKOP"] }]];
    await tariffRepository.update(COMPANY, TARIFF, { name: "Hamburg", ports: ["DEHAM", "SIKOP"], directions: ["import"] }, MAREK, STORED_AT.toISOString());
    expect(fake.state.steps).toEqual(["begin", "tx select for update", "tx update", "tx insert", "commit"]);
    const [record] = fake.state.inserts;
    expect(record!.table).toBe(tariffChangeTable);
    expect(record!.values).toEqual([
      { what: "Ports: Hamburg → Hamburg, Koper", versionId: null, companyId: COMPANY, tariffId: TARIFF, createdAt: fake.state.updates[0]!.values.updatedAt, changedByUserId: MAREK.userId, changedBy: "Marek" },
    ]);
  });

  it("writes nothing when nothing changes", async () => {
    fake.state.returned = [[stored]];
    await expect(tariffRepository.update(COMPANY, TARIFF, { name: "Hamburg" }, MAREK)).resolves.toBe(stored);
    expect(fake.state.updates).toEqual([]);
    expect(fake.state.inserts).toEqual([]);
  });

  it("refuses a change made from a page older than the tariff, naming who changed it", async () => {
    fake.state.returned = [[stored], [{ changedBy: "Jana Nová" }]];
    await expect(tariffRepository.update(COMPANY, TARIFF, { name: "Koper" }, MAREK, "2026-12-24T13:04:59.999Z")).rejects.toMatchObject({
      code: "aborted",
      message: "Jana Nová changed this meanwhile (24.12.2026 14:05). Reload the page and try again.",
    });
    expect(sent(fake.state.selects[1]!.where).params.slice(0, 2)).toEqual([COMPANY, TARIFF]);
    expect(fake.state.updates).toEqual([]);
    await expect(tariffRepository.update(COMPANY, TARIFF, { name: "Koper" }, MAREK, "2026-12-24T13:04:00Z")).resolves.toBeNull();
    fake.state.returned = [[stored]];
    await expect(tariffRepository.update(COMPANY, TARIFF, { name: "Koper" }, MAREK, "yesterday")).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("replaceDraft", () => {
  const draft = { id: VERSION, companyId: COMPANY, tariffId: TARIFF, versionNo: 3, status: "draft", deletedAt: null, updatedAt: STORED_AT };

  it("replaces the rows of the draft with its tariff locked first, and records who did it", async () => {
    fake.state.returned = [[draft], [{ id: TARIFF }], [draft], [draft]];
    await expect(tariffRepository.replaceDraft(COMPANY, VERSION, { currency: "EUR" }, [], MAREK, STORED_AT.toISOString())).resolves.toBe(draft);
    expect(fake.state.steps.slice(0, 5)).toEqual(["begin", "tx select", "tx select for update", "tx select for update", "tx update"]);
    expect(fake.state.inserts[0]!.values).toMatchObject([{ what: "Version 3: file read again with a corrected layout", versionId: VERSION }]);
  });

  it("refuses a draft another user read again meanwhile, and is null for a version that is no draft", async () => {
    fake.state.returned = [[draft], [{ id: TARIFF }], [draft], []];
    await expect(tariffRepository.replaceDraft(COMPANY, VERSION, {}, [], MAREK, "2026-12-24T12:00:00.000Z")).rejects.toMatchObject({ code: "aborted", message: "Someone changed this meanwhile (24.12.2026 14:05). The page shows it now: check it, then read the file again." });
    const active = { ...draft, status: "active" };
    fake.state.returned = [[active], [{ id: TARIFF }], [active]];
    await expect(tariffRepository.replaceDraft(COMPANY, VERSION, {}, [], MAREK)).resolves.toBeNull();
    expect(fake.state.updates).toEqual([]);
    expect(fake.state.deletes).toEqual([]);
  });
});

describe("approve", () => {
  const draft = { id: VERSION, companyId: COMPANY, tariffId: TARIFF, versionNo: 4, status: "draft", deletedAt: null, errorCount: 0, validFrom: "2026-01-01", validTo: null, updatedAt: STORED_AT, activatedAt: null, activatedBy: null };
  const OLD = "00000000-0000-0000-0000-0000000000b2";
  const locked = (version: unknown) => [[version], [{ id: TARIFF }], [version]];

  it("records the versions that give way: the new dates of one, the end of another", async () => {
    const shortened = { id: OLD, versionNo: 3, status: "active", validFrom: "2025-01-01", validTo: null };
    const replaced = { id: "00000000-0000-0000-0000-0000000000b3", versionNo: 2, status: "active", validFrom: "2026-02-01", validTo: "2026-03-01" };
    fake.state.returned = [...locked(draft), [{ pending: 0 }], [shortened, replaced], [{ ...draft, status: "active" }]];
    await expect(tariffRepository.approve(COMPANY, VERSION, MAREK, STORED_AT.toISOString())).resolves.toMatchObject({ ok: true });

    const [first, second, approved, tariff] = fake.state.updates;
    expect(first!.values).toMatchObject({ validFrom: "2025-01-01", validTo: "2025-12-31", datesChangedBy: "Marek" });
    expect(second!.values).toMatchObject({ status: "superseded" });
    expect(approved!.values).toMatchObject({ status: "active", activatedBy: "Marek", supersededAt: null });
    // The tariff remembers the layout; its own fields did not change, so neither does its time.
    expect(tariff!.table).toBe(tariffTable);
    expect(tariff!.values).not.toHaveProperty("updatedAt");
    expect(fake.state.inserts[0]!.values).toMatchObject([
      { what: "Version 3: valid to 31.12.2025 (was no end), as version 4 was approved", versionId: OLD, changedBy: "Marek" },
      { what: "Version 2: replaced, as version 4 was approved", versionId: replaced.id },
    ]);
  });

  it("approves a replaced version again; what was approved over it gives way", async () => {
    const byMistake = { id: OLD, versionNo: 5, status: "active", validFrom: "2026-01-01", validTo: null };
    fake.state.returned = [...locked({ ...draft, status: "superseded" }), [{ pending: 0 }], [byMistake], [{ ...draft, status: "active" }]];
    await expect(tariffRepository.approve(COMPANY, VERSION, MAREK)).resolves.toMatchObject({ ok: true });
    expect(fake.state.updates[0]!.values).toMatchObject({ status: "superseded" });
    expect(fake.state.inserts[0]!.values).toMatchObject([{ what: "Version 5: replaced, as version 4 was approved" }, { what: "Version 4: approved again", versionId: VERSION }]);
  });

  it("changes nothing when the draft would split one of several versions, and names its day as people write it", async () => {
    const covered = { id: OLD, versionNo: 2, status: "active", validFrom: "2026-02-01", validTo: "2026-03-01" };
    const around = { id: "00000000-0000-0000-0000-0000000000b3", versionNo: 3, status: "active", validFrom: "2025-01-01", validTo: null };
    fake.state.returned = [...locked({ ...draft, validTo: "2026-06-30" }), [{ pending: 0 }], [covered, around]];
    await expect(tariffRepository.approve(COMPANY, VERSION, MAREK)).resolves.toEqual({ ok: false, reason: expect.stringContaining("This version ends on 30.06.2026, inside version 3") });
    expect(fake.state.updates).toEqual([]);
  });

  it("says to make room in the other version when a replaced one can't be approved again: its own dates can't be changed", async () => {
    const around = { id: OLD, versionNo: 3, status: "active", validFrom: "2025-01-01", validTo: null };
    fake.state.returned = [...locked({ ...draft, status: "superseded", validTo: "2026-06-30" }), [{ pending: 0 }], [around]];
    await expect(tariffRepository.approve(COMPANY, VERSION, MAREK)).resolves.toEqual({ ok: false, reason: expect.stringContaining("Change the dates of version 3 first") });
  });

  it("refuses a version approved already, and one changed since the page was read", async () => {
    fake.state.returned = locked({ ...draft, status: "active" });
    await expect(tariffRepository.approve(COMPANY, VERSION, MAREK, "2026-01-01T00:00:00Z")).resolves.toEqual({ ok: false, reason: "This version is already approved" });
    fake.state.returned = [...locked(draft), [{ changedBy: "Jana Nová" }]];
    await expect(tariffRepository.approve(COMPANY, VERSION, MAREK, "2026-12-24T13:00:00Z")).rejects.toMatchObject({ code: "aborted", message: expect.stringContaining("Jana Nová changed this meanwhile") });
    expect(fake.state.updates).toEqual([]);
  });

  it("locks the company's tariff and version, and refuses a draft with port names still to match", async () => {
    fake.state.returned = [[draft], [{ id: TARIFF }], [draft], [{ pending: 2 }]];
    await expect(tariffRepository.approve(COMPANY, VERSION, MAREK)).resolves.toEqual({
      ok: false,
      reason: "2 port names are not matched to a place yet: pick each one, or leave it out, first",
    });

    expect(fake.state.steps).toEqual(["begin", "tx select", "tx select for update", "tx select for update", "tx select", "commit"]);
    const [, tariffLock, versionLock, pending] = fake.state.selects;
    expect(sent(tariffLock!.where)).toEqual({ sql: '("tariff"."id" = $1 and "tariff"."company_id" = $2)', params: [TARIFF, COMPANY] });
    expect(sent(versionLock!.where)).toEqual({ sql: '("tariff_version"."id" = $1 and "tariff_version"."company_id" = $2)', params: [VERSION, COMPANY] });
    expect(pending!.table).toBe(oceanPortTable);
    expect(sent(pending!.where)).toEqual({
      sql: '("ocean_port"."company_id" = $1 and "ocean_port"."version_id" = $2 and "ocean_port"."status" = $3)',
      params: [COMPANY, VERSION, "pending"],
    });
    expect(fake.state.updates).toEqual([]);
  });
});

describe("setDates", () => {
  const active = { id: VERSION, companyId: COMPANY, tariffId: TARIFF, versionNo: 2, status: "active", deletedAt: null, validFrom: "2026-05-01", validTo: "2026-05-31", updatedAt: STORED_AT, activatedAt: null, activatedBy: null };
  const other = (over: Record<string, unknown>) => ({ id: "00000000-0000-0000-0000-0000000000b2", versionNo: 3, status: "active", validFrom: "2026-06-01", validTo: null, ...over });

  it("locks the company's tariff and version, and saves the new dates with who changed them", async () => {
    fake.state.returned = [[active], [{ id: TARIFF }], [active], [other({})], [{ ...active, validTo: "2026-05-20" }]];
    await expect(tariffRepository.setDates(COMPANY, VERSION, { validFrom: "2026-05-01", validTo: "2026-05-20" }, MAREK)).resolves.toMatchObject({
      ok: true,
      version: { validTo: "2026-05-20" },
    });

    expect(fake.state.steps).toEqual(["begin", "tx select", "tx select for update", "tx select for update", "tx select", "tx update", "tx insert", "commit"]);
    expect(fake.state.inserts[0]!.values).toMatchObject([{ what: "Version 2: valid to 20.05.2026 (was 31.05.2026)", versionId: VERSION, changedBy: "Marek" }]);
    const [, tariffLock, versionLock, others] = fake.state.selects;
    expect(sent(tariffLock!.where)).toEqual({ sql: '("tariff"."id" = $1 and "tariff"."company_id" = $2)', params: [TARIFF, COMPANY] });
    expect(sent(versionLock!.where)).toEqual({ sql: '("tariff_version"."id" = $1 and "tariff_version"."company_id" = $2)', params: [VERSION, COMPANY] });
    expect(sent(others!.where).params).toEqual([COMPANY, TARIFF, "active", VERSION]);
    const [changed] = fake.state.updates;
    expect(changed!.values).toMatchObject({ validFrom: "2026-05-01", validTo: "2026-05-20", datesChangedBy: "Marek" });
    expect(changed!.values.datesChangedAt).toBeInstanceOf(Date);
    expect(sent(changed!.where)).toEqual({ sql: '("tariff_version"."company_id" = $1 and "tariff_version"."id" = $2)', params: [COMPANY, VERSION] });
  });

  it("refuses dates that overlap another active version, and changes nothing", async () => {
    fake.state.returned = [[active], [{ id: TARIFF }], [active], [other({})]];
    await expect(tariffRepository.setDates(COMPANY, VERSION, { validFrom: "2026-05-01", validTo: "2026-06-15" }, MAREK)).resolves.toEqual({
      ok: false,
      reason: "These dates overlap version 3 (01.06.2026 – no end); change that version's dates first, or choose dates outside them.",
    });
    fake.state.returned = [[active], [{ id: TARIFF }], [active], [other({ versionNo: 1, validFrom: "2026-01-01", validTo: "2026-04-30" })]];
    await expect(tariffRepository.setDates(COMPANY, VERSION, { validFrom: "2026-04-01", validTo: null }, MAREK)).resolves.toMatchObject({ ok: false });
    expect(fake.state.updates).toEqual([]);
  });

  it("refuses dates sent from a page another user's change made old", async () => {
    // Shortened by an approval meanwhile: its moment is the version's, on record with who approved.
    fake.state.returned = [[active], [{ id: TARIFF }], [active], [{ changedBy: "Jana Nová" }]];
    await expect(tariffRepository.setDates(COMPANY, VERSION, { validFrom: "2026-05-01", validTo: null }, MAREK, "2026-12-24T13:00:00Z")).rejects.toMatchObject({ code: "aborted" });
    expect(fake.state.updates).toEqual([]);
  });

  it("refuses a version that is no active one (any more)", async () => {
    fake.state.returned = [[active], [{ id: TARIFF }], [{ ...active, status: "superseded" }]];
    await expect(tariffRepository.setDates(COMPANY, VERSION, { validFrom: "2026-05-01", validTo: null }, MAREK)).resolves.toEqual({
      ok: false,
      reason: "Only an active version's dates can be changed",
    });
    fake.state.returned = [[]];
    await expect(tariffRepository.setDates(COMPANY, VERSION, { validFrom: "2026-05-01", validTo: null }, MAREK)).resolves.toEqual({ ok: false, reason: "not_found" });
    expect(fake.state.updates).toEqual([]);
  });
});

describe("discard", () => {
  const draft = { id: VERSION, companyId: COMPANY, tariffId: TARIFF, status: "draft", deletedAt: null };

  it("takes a tariff left without any version with it", async () => {
    fake.state.returned = [[draft], [{ id: TARIFF }], [draft], [{ left: 0 }]];
    await expect(tariffRepository.discard(COMPANY, VERSION)).resolves.toBe(true);
    const tariff = fake.state.updates[1]!;
    expect(tariff.table).toBe(tariffTable);
    expect(tariff.values.deletedAt).toBeInstanceOf(Date);
    expect(sent(tariff.where).params).toEqual([TARIFF, COMPANY]);
  });

  it("keeps a draft another user changed after the page was read", async () => {
    const changed = { ...draft, updatedAt: STORED_AT };
    fake.state.returned = [[changed], [{ id: TARIFF }], [changed], [{ changedBy: "Jana Nová" }]];
    await expect(tariffRepository.discard(COMPANY, VERSION, "2026-12-24T12:00:00.000Z")).rejects.toMatchObject({ code: "aborted", message: expect.stringMatching(/^Jana Nová changed this meanwhile/) });
    expect(fake.state.updates).toEqual([]);
    expect(fake.state.deletes).toEqual([]);
    fake.state.returned = [[changed], [{ id: TARIFF }], [changed], [{ left: 1 }]];
    await expect(tariffRepository.discard(COMPANY, VERSION, STORED_AT.toISOString())).resolves.toBe(true);
  });

  it("leaves a version that is no draft", async () => {
    fake.state.returned = [[draft], [{ id: TARIFF }], [{ ...draft, status: "active" }]];
    await expect(tariffRepository.discard(COMPANY, VERSION)).resolves.toBe(false);
    expect(fake.state.updates).toEqual([]);
  });

  it("soft-deletes the company's live draft with its update time", async () => {
    fake.state.returned = [[draft], [{ id: TARIFF }], [draft], [{ left: 1 }]];
    await expect(tariffRepository.discard(COMPANY, VERSION)).resolves.toBe(true);
    expect(fake.state.updates).toHaveLength(1);
    const [discarded] = fake.state.updates;
    expect(discarded!.table).toBe(tariffVersionTable);
    expect(discarded!.values.deletedAt).toBeInstanceOf(Date);
    expect(discarded!.values.updatedAt).toEqual(discarded!.values.deletedAt);
    // Its rows of every kind go with it, the company's only, in the same transaction.
    expect(fake.state.deletes).toHaveLength(7);
    expect(fake.state.deletes[0]!.table).toBe(railRateTable);
    expect(sent(fake.state.deletes[0]!.where)).toEqual({ sql: '("rail_rate"."company_id" = $1 and "rail_rate"."version_id" = $2)', params: [COMPANY, VERSION] });
    for (const { where } of fake.state.deletes) expect(sent(where).params).toEqual([COMPANY, VERSION]);
    expect(fake.state.steps.at(-1)).toBe("commit");
  });
});

describe("setOceanPort", () => {
  const recount = vi.fn((stored: TariffFinding[], pending: number) => ({ findings: [...stored, { level: "warning" as const, code: "ports_pending", message: `${pending}`, count: pending, rows: [] }], totals: { errors: 1, warnings: 1 } }));
  const relaidError: TariffFinding = { level: "error", code: "bad_price", message: "A price is not a number", count: 1, rows: [3] };

  it("picks the port only once the version is locked as the company's live draft, and its findings with it", async () => {
    const picked = { versionId: VERSION, side: "pod", name: "HAMBURG", code: "DEHAM", status: "manual" };
    // The version as stored under the lock: a relayout by another user wrote an error meanwhile.
    fake.state.returned = [[{ id: VERSION, findings: [relaidError] }], [picked], [{ pending: 2 }], [{ id: VERSION }]];
    await expect(tariffRepository.setOceanPort(COMPANY, VERSION, "pod", "HAMBURG", "DEHAM", recount)).resolves.toEqual({ ok: true, port: picked });

    // Locked for update (it is written in the same transaction), the pick, the count, the findings.
    expect(fake.state.steps).toEqual(["begin", "tx select for update", "tx update", "tx select", "tx update", "commit"]);
    expect(recount).toHaveBeenCalledWith([relaidError], 2);
    expect(fake.state.updates[1]!.values).toEqual({
      findings: [relaidError, expect.objectContaining({ code: "ports_pending", count: 2 })], errorCount: 1, warningCount: 1, updatedAt: expect.any(Date),
    });
    expect(sent(fake.state.updates[1]!.where).params).toEqual([VERSION, COMPANY]);
    expect(sent(fake.state.selects[0]!.where)).toEqual({
      sql: '("tariff_version"."id" = $1 and ("tariff_version"."company_id" = $2 and "tariff_version"."deleted_at" is null) and "tariff_version"."status" = $3)',
      params: [VERSION, COMPANY, "draft"],
    });
    expect(fake.state.updates[0]!.values).toEqual({ code: "DEHAM", status: "manual" });
    expect(sent(fake.state.updates[0]!.where)).toEqual({
      sql: '("ocean_port"."company_id" = $1 and "ocean_port"."version_id" = $2 and "ocean_port"."side" = $3 and "ocean_port"."name" = $4)',
      params: [COMPANY, VERSION, "pod", "HAMBURG"],
    });
  });

  it("changes nothing on a version approved or discarded meanwhile, and says so", async () => {
    fake.state.returned = [[]];
    await expect(tariffRepository.setOceanPort(COMPANY, VERSION, "pod", "HAMBURG", null, recount)).resolves.toEqual({ ok: false, reason: "not_draft" });
    expect(fake.state.updates).toEqual([]);
  });

  it("tells a port name the draft does not have, its findings left as they are", async () => {
    recount.mockClear();
    fake.state.returned = [[{ id: VERSION, findings: [] }], []];
    await expect(tariffRepository.setOceanPort(COMPANY, VERSION, "pod", "NOWHERE", null, recount)).resolves.toEqual({ ok: false, reason: "no_such_name" });
    expect(recount).not.toHaveBeenCalled();
    expect(fake.state.updates).toHaveLength(1);
  });
});

describe("reading a version's rows", () => {
  it("counts the company's port names still to match", async () => {
    fake.state.returned = [[{ n: 2 }]];
    await expect(tariffRepository.pendingOceanPorts(COMPANY, VERSION)).resolves.toBe(2);
    expect(sent(fake.state.selects[0]!.where)).toEqual({
      sql: '("ocean_port"."company_id" = $1 and "ocean_port"."version_id" = $2 and "ocean_port"."status" = $3)',
      params: [COMPANY, VERSION, "pending"],
    });
  });

  it("counts a collections version's rows of every kind within the company", async () => {
    fake.state.returned = [[{ n: 3 }], [{ n: 0 }], [{ n: 0 }], [{ n: 5 }]];
    await expect(tariffRepository.collectionCounts(COMPANY, VERSION)).resolves.toEqual({ rates: 3, regions: 0, distances: 0, areas: 5 });
    expect(fake.state.selects.map((q) => q.table)).toContain(collectionRateTable);
    expect(fake.state.selects.map((q) => q.table)).toContain(collectionAreaTable);
    for (const { where } of fake.state.selects) expect(sent(where).params).toEqual([COMPANY, VERSION]);
  });
});
