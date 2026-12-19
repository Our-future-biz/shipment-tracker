import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("encore.dev/log", () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("~encore/clients", () => {
  const service = () => new Proxy({} as Record<string, ReturnType<typeof vi.fn>>, { get: (t, name: string) => (t[name] ??= vi.fn(async () => ({ from: name }))) });
  return { auth: service(), customers: service(), fx: service(), invoicing: service(), quotes: service(), shipments: service(), trucking: service(), warehouse: service() };
});

import { APIError } from "encore.dev/api";
import { auth, fx, shipments } from "~encore/clients";
import { BELL_PARTS, PART_WITHIN_MS, bellService } from "../services/bell.service";

beforeEach(() => void vi.clearAllMocks());

it("gives each named part once, as its own endpoint answered", async () => {
  expect(await bellService.read("noticeboard, fxAlerts,noticeboard")).toEqual([
    { part: "noticeboard", data: { from: "announcementList" } },
    { part: "fxAlerts", data: { from: "fxAlerts" } },
  ]);
  expect(auth.announcementList).toHaveBeenCalledTimes(1);
  expect(shipments.commentMentions).not.toHaveBeenCalled();
});

it("one that is refused, fails or is not known leaves the others standing", async () => {
  vi.mocked(shipments.documentChangeRequestList).mockRejectedValueOnce(APIError.permissionDenied("Managers only"));
  vi.mocked(fx.fxAlerts).mockRejectedValueOnce(new Error("secret detail"));
  expect(await bellService.read("documentChangeWaiting,fxAlerts,nothing,toString,noticeboard")).toEqual([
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
  const read = bellService.read("fxAlerts,noticeboard");
  await vi.advanceTimersByTimeAsync(PART_WITHIN_MS);
  vi.useRealTimers();
  expect((await read).map((p) => p.code ?? "read")).toEqual(["unavailable", "read"]);
});

it("refuses a read that names nothing", async () => {
  await expect(bellService.read(" , ")).rejects.toThrow("Name the parts");
});

it("knows every part the web asks for, and no other", () => {
  const web = readFileSync(join(__dirname, "../../../../web/src/lib/bellRead.ts"), "utf8");
  const names = /export type BellPartName =([^;]+);/.exec(web)![1]!.match(/"(\w+)"/g)!.map((n) => n.slice(1, -1));
  expect(names.sort()).toEqual([...BELL_PARTS].sort());
});
