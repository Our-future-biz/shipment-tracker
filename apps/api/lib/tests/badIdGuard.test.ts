import { describe, expect, it, vi } from "vitest";

// The stand-in has no middleware(): the guard is its own function here, called with a next() that fails.
vi.mock("encore.dev/api", async () => ({ ...(await import("./encoreApi.stub")), middleware: (_options: unknown, fn: unknown) => fn }));

import { badIdGuard } from "../badIdGuard";

type Guard = (req: unknown, next: () => Promise<unknown>) => Promise<unknown>;
const guard = badIdGuard as unknown as Guard;
const pgError = (code: string, message: string) => Object.assign(new Error(message), { code });

describe("the guard against an id that is not a record's id", () => {
  it("answers Postgres's refusal of a non-uuid id as not found, without the query's text", async () => {
    const refused = new Error('Failed query: select * from customer where id = $1', { cause: pgError("22P02", 'invalid input syntax for type uuid: "abc"') });
    await expect(guard({}, () => Promise.reject(refused))).rejects.toMatchObject({ code: "not_found", message: "No record has this id" });
  });

  it("passes every other error and every answer on unchanged", async () => {
    const other = pgError("23505", "duplicate key value violates unique constraint");
    await expect(guard({}, () => Promise.reject(other))).rejects.toBe(other);
    await expect(guard({}, () => Promise.resolve("answer"))).resolves.toBe("answer");
  });
});
