import { EventEmitter } from "node:events";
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

  it("sends every connection its time limits, and the compile setting only of a service that says so", async () => {
    const url = "postgres://nobody@127.0.0.1:1/none";
    const [plain, reports] = [servicePool(url), servicePool(url, { compileQueries: false })];
    const sent = async (pool: typeof plain) => {
      const query = vi.fn().mockResolvedValue({});
      await pool.options.onConnect!({ query } as never);
      return query.mock.calls.map(([sql]) => String(sql)).join();
    };
    const limits = "SET statement_timeout = '60s'; SET idle_in_transaction_session_timeout = '60s'";
    expect(await sent(plain)).toBe(limits);
    expect(await sent(reports)).toBe(`${limits}; SET jit = off`);
    // Refused: the connection is used all the same, and it is said.
    warn.mockClear();
    await expect(plain.options.onConnect!({ query: vi.fn().mockRejectedValue(new Error("no")) } as never)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("no time limits"), { error: "no" });
    await Promise.all([plain.end(), reports.end()]);
  });

  it("survives a connection lost while it is in use, and stops listening once it is given back", async () => {
    const pool = servicePool("postgres://nobody@127.0.0.1:1/none");
    const client = new EventEmitter();
    const lost = new Error("terminating connection due to idle-in-transaction timeout");
    pool.emit("acquire", client as never);
    warn.mockClear();
    expect(() => client.emit("error", lost)).not.toThrow();
    expect(warn).toHaveBeenCalledWith(lost, expect.stringContaining("while in use"));
    pool.emit("release", undefined as never, client as never);
    expect(client.listenerCount("error")).toBe(0);
    await pool.end();
  });
});
