import { describe, expect, it, vi } from "vitest";
import { againOnDeadlock, isBadIdError } from "../db/errors";

const pgError = (code: string, message: string) => Object.assign(new Error(message), { code });

describe("an id that is not a record's id", () => {
  it("is known by Postgres's refusal of it, also when the query builder wrapped the error", () => {
    const refused = pgError("22P02", 'invalid input syntax for type uuid: "not-a-uuid"');
    expect(isBadIdError(refused)).toBe(true);
    expect(isBadIdError(new Error("Failed query: select ...", { cause: refused }))).toBe(true);
  });

  it("is not any other refusal: a number or a date that is not one, a broken rule, a plain error", () => {
    expect(isBadIdError(pgError("22P02", 'invalid input syntax for type integer: "x"'))).toBe(false);
    expect(isBadIdError(pgError("23505", "duplicate key value violates unique constraint"))).toBe(false);
    expect(isBadIdError(new Error("type uuid"))).toBe(false);
    expect(isBadIdError(null)).toBe(false);
    expect(isBadIdError("22P02")).toBe(false);
  });
});

describe("a transaction Postgres rolled back to break a deadlock", () => {
  const deadlock = () => new Error("Failed query: update ...", { cause: pgError("40P01", "deadlock detected") });

  it("is run again, twice at most", async () => {
    const once = vi.fn().mockRejectedValueOnce(deadlock()).mockResolvedValue("written");
    await expect(againOnDeadlock(once)).resolves.toBe("written");
    expect(once).toHaveBeenCalledTimes(2);
    const always = vi.fn().mockImplementation(async () => Promise.reject(deadlock()));
    await expect(againOnDeadlock(always)).rejects.toThrow("Failed query");
    expect(always).toHaveBeenCalledTimes(3);
  });

  it("is not run again for any other error", async () => {
    const refused = vi.fn().mockRejectedValue(pgError("23505", "duplicate key"));
    await expect(againOnDeadlock(refused)).rejects.toThrow("duplicate key");
    expect(refused).toHaveBeenCalledTimes(1);
  });
});
