import { describe, expect, it, vi } from "vitest";

// The stand-in has no middleware(): the guard is its own function here, called with a next() that fails.
vi.mock("encore.dev/api", async () => ({ ...(await import("./encoreApi.stub")), middleware: (...args: unknown[]) => Object.assign(args.at(-1) as object, { options: args.length > 1 ? args[0] : undefined }) }));

import { badIdGuard } from "../badIdGuard";

type Guard = (req: unknown, next: () => Promise<unknown>) => Promise<unknown>;
const guard = badIdGuard as unknown as Guard;
const pgError = (code: string, message: string) => Object.assign(new Error(message), { code });

describe("the guard against an id that is not a record's id", () => {
  it("stands on every endpoint, the internal ones too: their errors are logged as well (MJ30-3386)", () => {
    expect((badIdGuard as unknown as { options?: unknown }).options).toBeUndefined();
  });

  it("answers Postgres's refusal of a non-uuid id as not found, without the query's text", async () => {
    const refused = new Error('Failed query: select * from customer where id = $1', { cause: pgError("22P02", 'invalid input syntax for type uuid: "abc"') });
    await expect(guard({}, () => Promise.reject(refused))).rejects.toMatchObject({ code: "not_found", message: "No record has this id" });
  });

  it("refuses a value the database can't take, with the reason (MJ30-3276, MJ30-3296)", async () => {
    const failed = (code: string, message: string) => guard({}, () => Promise.reject(new Error("Failed query: update x\nparams: secret", { cause: pgError(code, message) })));
    await expect(failed("22021", 'invalid byte sequence for encoding "UTF8": 0x00')).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining("NUL") });
    await expect(failed("22003", "integer out of range")).rejects.toMatchObject({ code: "invalid_argument", message: "A number is too large to be saved" });
    await expect(failed("22P02", 'invalid input syntax for type integer: "1.5"')).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("passes a failed query on without its SQL and values (MJ30-3386)", async () => {
    const failed = new Error('Failed query: update "master_job" set "supplier_pic" = $1\nparams: TEST Osoba 777000111', { cause: pgError("23505", "duplicate key value violates unique constraint") });
    const thrown = (await guard({}, () => Promise.reject(failed)).catch((e: unknown) => e)) as Error;
    expect(thrown.message).toBe("A database query failed (23505): duplicate key value violates unique constraint");
    expect(`${thrown.stack} ${String(thrown.cause)}`).not.toMatch(/777000111|supplier_pic/);
  });

  it("passes every other error and every answer on unchanged", async () => {
    const other = pgError("23505", "duplicate key value violates unique constraint");
    await expect(guard({}, () => Promise.reject(other))).rejects.toBe(other);
    await expect(guard({}, () => Promise.resolve("answer"))).resolves.toBe("answer");
  });
});
