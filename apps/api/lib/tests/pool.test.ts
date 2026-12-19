import { describe, expect, it, vi } from "vitest";

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("encore.dev/log", () => ({ default: { warn } }));

import { servicePool } from "../db/pool";

describe("a service's database pool", () => {
  it("logs a connection the database dropped, rather than ending the process", async () => {
    // Never connects: no query is made.
    const pool = servicePool("postgres://nobody@127.0.0.1:1/none");
    const dropped = new Error("Connection terminated unexpectedly");
    // An "error" nobody listens to is thrown, which ends a Node process.
    expect(() => pool.emit("error", dropped)).not.toThrow();
    expect(warn).toHaveBeenCalledWith(dropped, expect.stringContaining("dropped"));
    await pool.end();
  });

  it("asks Postgres not to compile the queries only of a service that says so", async () => {
    const [plain, reports] = [servicePool("postgres://nobody@127.0.0.1:1/none"), servicePool("postgres://nobody@127.0.0.1:1/none", { compileQueries: false })];
    expect(plain.options.onConnect).toBeUndefined();
    const query = vi.fn().mockResolvedValue({});
    await reports.options.onConnect!({ query } as never);
    expect(query).toHaveBeenCalledWith("SET jit = off");
    // Refused: the connection is used all the same.
    await expect(reports.options.onConnect!({ query: vi.fn().mockRejectedValue(new Error("no")) } as never)).resolves.toBeUndefined();
    await Promise.all([plain.end(), reports.end()]);
  });
});
