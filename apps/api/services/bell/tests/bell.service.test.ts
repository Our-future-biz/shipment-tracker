import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("encore.dev/log", () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("~encore/clients", () => {
  const service = () => new Proxy({} as Record<string, ReturnType<typeof vi.fn>>, { get: (t, name: string) => (t[name] ??= vi.fn(async () => ({ from: name }))) });
  return { auth: service(), customers: service(), fx: service(), invoicing: service(), quotes: service(), shipments: service(), trucking: service(), warehouse: service() };
});

import { APIError } from "encore.dev/api";
import { auth, fx, shipments } from "~encore/clients";
import { BELL_PARTS, PART_WITHIN_MS, RUN_JOINED_MS, bellService, forgetRunning } from "../services/bell.service";

const ME = { userID: "u1", companyID: "c1", role: "manager" };
const OTHER = { userID: "u2", companyID: "c1", role: "manager" };

beforeEach(() => {
  vi.clearAllMocks();
  forgetRunning();
});
afterEach(() => vi.useRealTimers());

/** A part's endpoint that answers only when told to. */
function slow() {
  let answer!: (value: unknown) => void;
  const work = new Promise((resolve) => (answer = resolve));
  return { work, answer };
}

it("gives each named part once, as its own endpoint answered", async () => {
  expect(await bellService.read("noticeboard, fxAlerts,noticeboard", ME)).toEqual([
    { part: "noticeboard", data: { from: "announcementList" } },
    { part: "fxAlerts", data: { from: "fxAlerts" } },
  ]);
  expect(auth.announcementList).toHaveBeenCalledTimes(1);
  expect(shipments.commentMentions).not.toHaveBeenCalled();
});

it("one that is refused, fails or is not known leaves the others standing", async () => {
  vi.mocked(shipments.documentChangeRequestList).mockRejectedValueOnce(APIError.permissionDenied("Managers only"));
  vi.mocked(fx.fxAlerts).mockRejectedValueOnce(new Error("secret detail"));
  expect(await bellService.read("documentChangeWaiting,fxAlerts,nothing,toString,noticeboard", ME)).toEqual([
    { part: "documentChangeWaiting", code: "permission_denied", message: "Managers only" },
    { part: "fxAlerts", code: "internal", message: "an internal error occurred" },
    { part: "nothing", code: "not_found", message: "The bell has no such part" },
    { part: "toString", code: "not_found", message: "The bell has no such part" },
    { part: "noticeboard", data: { from: "announcementList" } },
  ]);
});

it("does not wait for a part that does not answer", async () => {
  vi.useFakeTimers();
  vi.mocked(fx.fxAlerts).mockReturnValueOnce(new Promise(() => undefined) as never);
  const read = bellService.read("fxAlerts,noticeboard", ME);
  await vi.advanceTimersByTimeAsync(PART_WITHIN_MS);
  vi.useRealTimers();
  expect((await read).map((p) => p.code ?? "read")).toEqual(["unavailable", "read"]);
});

// A part given up at 10 s goes on running on the server; the browser's retry and the next beat used to start it again.
it("does not start a part again while its last read still runs, and gives that read's answer when it comes", async () => {
  vi.useFakeTimers();
  const run = slow();
  vi.mocked(fx.fxAlerts).mockReturnValueOnce(run.work as never);
  const first = bellService.read("fxAlerts", ME);
  await vi.advanceTimersByTimeAsync(PART_WITHIN_MS);
  expect((await first).map((p) => p.code)).toEqual(["unavailable"]);
  const again = bellService.read("fxAlerts", ME);
  await vi.advanceTimersByTimeAsync(1_000);
  run.answer({ alerts: [] });
  expect(await again).toEqual([{ part: "fxAlerts", data: { alerts: [] } }]);
  expect(fx.fxAlerts).toHaveBeenCalledTimes(1);
  // Once it answered, the next read is a new one.
  expect(await bellService.read("fxAlerts", ME)).toEqual([{ part: "fxAlerts", data: { from: "fxAlerts" } }]);
  expect(fx.fxAlerts).toHaveBeenCalledTimes(2);
});

it("joins only the same person's read, and not one that has run too long", async () => {
  vi.useFakeTimers();
  for (let i = 0; i < 3; i++) vi.mocked(fx.fxAlerts).mockReturnValueOnce(slow().work as never);
  void bellService.read("fxAlerts", ME);
  void bellService.read("fxAlerts", OTHER);
  expect(fx.fxAlerts).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(RUN_JOINED_MS);
  void bellService.read("fxAlerts", ME);
  expect(fx.fxAlerts).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(PART_WITHIN_MS);
});

it("refuses a read that names nothing", async () => {
  await expect(bellService.read(" , ", ME)).rejects.toThrow("Name the parts");
});

it("knows every part the web asks for, and no other", () => {
  const web = readFileSync(join(__dirname, "../../../../web/src/lib/bellRead.ts"), "utf8");
  const names = /export type BellPartName =([^;]+);/.exec(web)![1]!.match(/"(\w+)"/g)!.map((n) => n.slice(1, -1));
  expect(names.sort()).toEqual([...BELL_PARTS].sort());
});
