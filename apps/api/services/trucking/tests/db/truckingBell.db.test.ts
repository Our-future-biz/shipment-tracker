import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { truckingBellRepository } from "../../repositories/truckingBell.repository";

// The bell's "seen" upsert against the trucking database (Review 4, C minor 4): the same line twice in one request
// made Postgres refuse the whole statement ("ON CONFLICT DO UPDATE command cannot affect row a second time") and the
// bell answered a raw error. Runs only under `encore test`
// (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db/truckingBell.db.test.ts); a plain `vitest run` skips it.

describe("the bell's seen lines", () => {
  it("takes the same line twice in one request, in either letter case, and keeps one row per line", async () => {
    const company = randomUUID();
    const user = randomUUID();
    const trip = randomUUID();
    const first = new Date("2026-11-30T08:00:00Z");
    await truckingBellRepository.markSeen(
      company,
      user,
      [
        { tripId: trip, kind: "REJECTED" },
        { tripId: trip.toUpperCase(), kind: "REJECTED" },
        { tripId: trip, kind: "REJECTED" },
        { tripId: trip, kind: "NOT_CONFIRMED" },
      ],
      first,
    );
    const seen = await truckingBellRepository.seen(company, user, [trip]);
    expect([...seen.keys()].sort()).toEqual([`${trip}:NOT_CONFIRMED`, `${trip}:REJECTED`]);
    expect(seen.get(`${trip}:REJECTED`)!.toISOString()).toBe(first.toISOString());
  });

  it("a line read again keeps its last read, not its first; another user's and another company's stay their own", async () => {
    const company = randomUUID();
    const user = randomUUID();
    const other = randomUUID();
    const trip = randomUUID();
    await truckingBellRepository.markSeen(company, user, [{ tripId: trip, kind: "REJECTED" }], new Date("2026-11-30T08:00:00Z"));
    await truckingBellRepository.markSeen(company, other, [{ tripId: trip, kind: "REJECTED" }], new Date("2026-11-30T09:00:00Z"));
    await truckingBellRepository.markSeen(company, user, [{ tripId: trip, kind: "REJECTED" }], new Date("2026-12-01T08:00:00Z"));
    expect((await truckingBellRepository.seen(company, user, [trip])).get(`${trip}:REJECTED`)!.toISOString()).toBe("2026-12-01T08:00:00.000Z");
    expect((await truckingBellRepository.seen(company, other, [trip])).get(`${trip}:REJECTED`)!.toISOString()).toBe("2026-11-30T09:00:00.000Z");
    expect((await truckingBellRepository.seen(randomUUID(), user, [trip])).size).toBe(0);
    // Nothing to mark writes nothing.
    await truckingBellRepository.markSeen(company, user, []);
  });
});
