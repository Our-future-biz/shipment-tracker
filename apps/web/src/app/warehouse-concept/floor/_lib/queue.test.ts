import { SESSION_CHANGED_MESSAGE } from "@/lib/auth/pageSession";
import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { gateSteps } from "@/app/warehouse-concept/gate-log/_lib/steps";
import {
  LOCAL_PHOTO,
  applyPending,
  applyPendingContainer,
  classifyError,
  containerChain,
  pendingInContainer,
  pendingReweigh,
  enqueue,
  applyDiff,
  isTooOld,
  itemStatus,
  mergeStored,
  nextSendable,
  lostPhotosText,
  onResult,
  queueDiff,
  pendingStamps,
  resolvePhotoIds,
  resumeAfterReload,
  retryItem,
  sentWithPhotos,
  uuid,
  waitingCount,
  type QueueItem,
} from "./queue";

const NOW = new Date("2026-10-14T10:00:00.000Z");
const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000).toISOString();

let seq = 0;
function item(over: Partial<QueueItem> & { kind?: QueueItem["kind"] } = {}): QueueItem {
  seq += 1;
  const base = {
    id: `id-${seq}`,
    userId: "u1",
    userName: "Jana",
    movementId: "m1",
    ref: "WCZ2026000001",
    label: "Gate-in",
    recordedAt: minutesAgo(30),
    createdAt: minutesAgo(30),
    state: "waiting" as const,
    attempts: 0,
  };
  const kind = over.kind ?? "stamp";
  const payload =
    kind === "stamp"
      ? { kind: "gateIn" }
      : kind === "survey"
        ? { survey: { container: "TGHU2205539", phase: "Receipt — survey on gate in", damaged: 1, lost: 0, lines: [], driverNote: "", warehouseNote: "" } }
        : kind === "exception"
          ? { exception: { type: "Damaged", pieces: 2, note: "Wet", container: "", fileIds: [] } }
          : { fileName: "p.jpg", fileType: "image/jpeg", size: 1000, container: "", tag: "CTN" };
  return { ...base, kind, payload, ...over } as QueueItem;
}

describe("order and what may be sent", () => {
  it("sends the oldest first and ignores a repeat of the same id", () => {
    const a = item();
    const b = item({ movementId: "m2" });
    let q = enqueue([], a);
    q = enqueue(q, b);
    q = enqueue(q, a);
    expect(q.map((i) => i.id)).toEqual([a.id, b.id]);
    expect(nextSendable(q, NOW, "u1", null)?.id).toBe(a.id);
  });

  it("holds a position's later items behind one that failed, and lets other positions go on", () => {
    const a = item({ state: "failed", error: "Stamp Gate-in first" });
    const b = item({ label: "Draft receipt", payload: { kind: "expDraft" } } as Partial<QueueItem>);
    const c = item({ movementId: "m2" });
    const q = [a, b, c];
    expect(nextSendable(q, NOW, "u1", null)?.id).toBe(c.id);
    expect(itemStatus(q, b, NOW, "u1", null)).toMatchObject({ state: "blocked" });
    expect(itemStatus(q, a, NOW, "u1", null)).toEqual({ state: "failed", why: "Stamp Gate-in first" });
    // Try again: the failed one is first in line again.
    expect(nextSendable(retryItem(q, a.id), NOW, "u1", null)?.id).toBe(a.id);
  });

  it("never sends another user's items, and says who must sign in", () => {
    const a = item({ userId: "u2", userName: "Petr" });
    expect(nextSendable([a], NOW, "u1", null)).toBeUndefined();
    expect(itemStatus([a], a, NOW, "u1", null)).toEqual({ state: "held_user", why: "Waiting for Petr to sign in" });
    expect(nextSendable([a], NOW, "u2", null)?.id).toBe(a.id);
  });

  it("sends an item only while the page works as the company it was made as", () => {
    const asA = item({ actingCompanyId: "company-a" });
    const own = item({ movementId: "m2", actingCompanyId: null });
    const why = "Recorded while working as another company — switch back to it to send";
    // Working as company B: neither is sent, each says why.
    expect(nextSendable([asA, own], NOW, "u1", "company-b")).toBeUndefined();
    expect(itemStatus([asA, own], asA, NOW, "u1", "company-b")).toEqual({ state: "held_company", why });
    expect(itemStatus([asA, own], own, NOW, "u1", "company-b")).toEqual({ state: "held_company", why });
    // Back as company A, then as the user's own company.
    expect(nextSendable([asA, own], NOW, "u1", "company-a")?.id).toBe(asA.id);
    expect(nextSendable([asA, own], NOW, "u1", null)?.id).toBe(own.id);
  });

  it("reads an item queued before the company was kept as made in the user's own company", () => {
    const before = item();
    expect(before).not.toHaveProperty("actingCompanyId");
    expect(nextSendable([before], NOW, "u1", null)?.id).toBe(before.id);
    expect(itemStatus([before], before, NOW, "u1", "company-a").state).toBe("held_company");
  });

  it("does not offer to retry or discard another company's failed or too old item here", () => {
    // Either would go to this company: a retry is refused as not found, the lost-write note lands there.
    const failed = item({ actingCompanyId: "company-a", state: "failed", error: "Refused" });
    const old = item({ movementId: "m2", actingCompanyId: "company-a", recordedAt: minutesAgo(13 * 60) });
    expect(itemStatus([failed, old], failed, NOW, "u1", null).state).toBe("held_company");
    expect(itemStatus([failed, old], old, NOW, "u1", null).state).toBe("held_company");
    expect(itemStatus([failed, old], failed, NOW, "u1", "company-a")).toEqual({ state: "failed", why: "Refused" });
  });

  it("keeps items older than 12 hours for the user to discard, and holds what follows", () => {
    const old = item({ recordedAt: minutesAgo(12 * 60 + 1) });
    const after = item();
    expect(isTooOld(old, NOW)).toBe(true);
    expect(isTooOld(after, NOW)).toBe(false);
    expect(itemStatus([old, after], old, NOW, "u1", null).state).toBe("too_old");
    expect(nextSendable([old, after], NOW, "u1", null)).toBeUndefined();
  });

  it("picks up items left sending when the page closed", () => {
    const a = item({ state: "sending" });
    expect(resumeAfterReload([a])[0]!.state).toBe("waiting");
  });

  it("makes UUIDs the server accepts", () => {
    const id = uuid();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(uuid()).not.toBe(id);
  });
});

describe("answers of the server", () => {
  it("drops a sent item; already there is finished too, with the words to show — never a loop", () => {
    const a = item();
    expect(onResult([a], a.id, { type: "done", outcome: "stamped" })).toEqual({ items: [], message: null });
    const again = onResult([a], a.id, { type: "done", outcome: "already_stamped", notice: "Gate-in was already stamped 10:05 by Jana" });
    expect(again.items).toEqual([]);
    expect(again.message).toEqual({ tone: "info", text: "Gate-in was already stamped 10:05 by Jana" });
    expect(onResult([a], a.id, { type: "done", outcome: "stamped_by_someone_else", notice: "" }).message?.tone).toBe("info");
    expect(onResult([a], a.id, { type: "done", outcome: "already_recorded" }).items).toEqual([]);
    const newer = onResult([a], a.id, { type: "done", outcome: "newer_exists", notice: "" });
    expect(newer.items).toEqual([]);
    expect(newer.message?.tone).toBe("warning");
  });

  it("keeps it waiting without a connection or when signed out, and marks it failed when refused", () => {
    const a = item();
    expect(onResult([a], a.id, { type: "offline", error: "No connection" }).items[0]).toMatchObject({ state: "waiting", attempts: 1 });
    expect(onResult([a], a.id, { type: "auth", error: "Signed out" }).items[0]).toMatchObject({ state: "waiting", attempts: 0 });
    const refused = onResult([a], a.id, { type: "refused", error: "Recorded more than 12 hours ago" });
    expect(refused.items[0]).toMatchObject({ state: "failed", error: "Recorded more than 12 hours ago" });
    expect(refused.message?.tone).toBe("error");
  });

  it("sorts errors: no network, signed out, server down, refused", () => {
    expect(classifyError(new TypeError("Failed to fetch")).type).toBe("offline");
    expect(classifyError({ status: 401, code: "unauthenticated", message: "x" }).type).toBe("auth");
    expect(classifyError({ status: 503, code: "unavailable", message: "x" }).type).toBe("offline");
    expect(classifyError({ status: 400, code: "invalid_argument", message: "Stamp Gate-in first" })).toEqual({ type: "refused", error: "Stamp Gate-in first" });
  });

  it("keeps an item waiting when the page sent nothing because the session changed in another tab", () => {
    const e = { status: 409, code: "failed_precondition", message: SESSION_CHANGED_MESSAGE };
    expect(classifyError(e).type).toBe("auth");
    // A refusal of the server with the same code is still a refusal.
    expect(classifyError({ status: 409, code: "failed_precondition", message: "Stamp Gate-in first" }).type).toBe("refused");
  });

  it("does not take a bug or an unreadable photo for a lost connection", () => {
    expect(classifyError(new TypeError("timeout")).type).toBe("offline");
    expect(classifyError(new DOMException("aborted", "AbortError")).type).toBe("offline");
    expect(classifyError(new Error("FileReader failed"))).toEqual({ type: "refused", error: "FileReader failed" });
    expect(classifyError(new RangeError("bad")).type).toBe("refused");
  });

  // Test Council W16: an exception sent from the queue whose queued photo was discarded said nothing - "recorded" shows no message.
  it("warns when an exception went without a photo that was discarded, whatever the server answered", () => {
    const ex = item({ kind: "exception", label: "Damage", ref: "WCZ2026000007" });
    const sent = onResult([ex], ex.id, { type: "done", outcome: "recorded", warning: lostPhotosText(1) });
    expect(sent.items).toEqual([]);
    expect(sent.message).toEqual({ tone: "warning", text: "Damage of WCZ2026000007 was sent, but 1 photo was discarded and not attached" });
    expect(lostPhotosText(2)).toBe("2 photos were discarded and not attached");
    const already = onResult([ex], ex.id, { type: "done", outcome: "already_recorded", notice: "Already recorded by Jana", warning: lostPhotosText(1) });
    expect(already.message).toEqual({ tone: "warning", text: "Already recorded by Jana — 1 photo was discarded and not attached" });
    // Nothing lost: as before.
    expect(onResult([ex], ex.id, { type: "done", outcome: "recorded" }).message).toBeNull();
  });

  it("warns when a re-weigh went without its scale photo that was discarded, as an exception does", () => {
    const rw = item({ kind: "reweigh", label: "Re-weigh", ref: "WCZ2026000008", payload: { reweigh: { weighedKg: 812, note: "", fileIds: [`${LOCAL_PHOTO}p1`] } } } as Partial<QueueItem>);
    const files = resolvePhotoIds([`${LOCAL_PHOTO}p1`], {}, [rw]);
    expect(files.lost).toEqual(["p1"]);
    const result = sentWithPhotos({ outcome: "recorded" }, files.lost);
    expect(result).toEqual({ type: "done", outcome: "recorded", notice: undefined, warning: "1 photo was discarded and not attached" });
    expect(onResult([rw], rw.id, result).message).toEqual({ tone: "warning", text: "Re-weigh of WCZ2026000008 was sent, but 1 photo was discarded and not attached" });
    // Its photo went: nothing to say.
    expect(sentWithPhotos({ outcome: "recorded" }, [])).not.toHaveProperty("warning");
  });

  it("puts off an exception waiting for its photos without retrying it in a loop", () => {
    const ex = item({ kind: "exception" });
    const other = item({ movementId: "m2" });
    const after = onResult([ex, other], ex.id, { type: "deferred", error: "Waiting for its photos to be sent" });
    expect(after.items[0]).toMatchObject({ state: "waiting", attempts: 0 });
    expect(after.message).toBeNull();
    expect(nextSendable(after.items, NOW, "u1", null, new Set([ex.id]))?.id).toBe(other.id);
  });
});

describe("storage shared by tabs", () => {
  it("writes only what changed, item by item", () => {
    const a = item();
    const b = item();
    const c = item();
    const sent = { ...b, state: "sending" as const };
    expect(queueDiff([a, b, c], [a, sent])).toEqual({ put: [sent], remove: [c.id] });
    expect(queueDiff([a], [a])).toEqual({ put: [], remove: [] });
  });

  it("keeps another tab's items when one tab sends or discards its own", () => {
    const mine = item({ createdAt: minutesAgo(20) });
    const theirs = item({ createdAt: minutesAgo(10) });
    // Storage holds both; this tab knew only its own, and sent it.
    const stored = applyDiff([mine, theirs], queueDiff([mine], []));
    expect(stored.map((i) => i.id)).toEqual([theirs.id]);
    const added = item({ createdAt: minutesAgo(30) });
    expect(applyDiff(stored, { put: [added], remove: [] }).map((i) => i.id)).toEqual([added.id, theirs.id]);
  });

  it("reads storage as the truth, except this tab's writes still on their way", () => {
    const a = item({ createdAt: minutesAgo(30) });
    const b = item({ createdAt: minutesAgo(20) });
    const c = item({ createdAt: minutesAgo(10) });
    // Another tab sent `a` and queued `b`; this tab just queued `c` (not stored yet) and marked `x` failed.
    const x = item({ createdAt: minutesAgo(40) });
    const xFailed = { ...x, state: "failed" as const, error: "Refused" };
    const merged = mergeStored([x, b], [a, xFailed, c], new Set([c.id, x.id]));
    expect(merged.map((i) => i.id)).toEqual([x.id, b.id, c.id]);
    expect(merged[0]).toBe(xFailed);
    // This tab discarded `b` but the delete is not stored yet: it stays gone.
    expect(mergeStored([b], [], new Set([b.id]))).toEqual([]);
  });
});

describe("photos of an exception", () => {
  it("swaps local ids for the server's once uploaded, waits for queued ones, drops discarded ones", () => {
    const photo = item({ kind: "photo" });
    const ids = ["srv-1", `${LOCAL_PHOTO}up`, `${LOCAL_PHOTO}${photo.id}`, `${LOCAL_PHOTO}gone`];
    expect(resolvePhotoIds(ids, { up: "srv-2" }, [photo])).toEqual({ ids: ["srv-1", "srv-2"], pending: [photo.id], lost: ["gone"] });
  });
});

describe("the screen before the server answers", () => {
  const m = {
    id: "m1",
    visit: "příjem",
    status: "Expected",
    armed: false,
    releaseGates: [],
    gateIn: null,
    gateOut: null,
    impRelease: null,
    expDraft: null,
    expReceipt: null,
    events: [],
    surveys: [] as interfaces.GateSurvey[],
    exceptions: [] as interfaces.GateExceptionItem[],
    openExceptions: 0,
  };

  it("shows queued stamps with their time, so the next step moves on", () => {
    const a = item({ recordedAt: minutesAgo(20) });
    const shown = applyPending(m, [a]);
    expect(shown.gateIn).toBe(a.recordedAt);
    expect(shown.status).toBe("In Warehouse");
    expect(gateSteps(shown).map((s) => s.state)).toEqual(["done", "next", "later", "later"]);
    expect(pendingStamps([a], "m1")).toEqual(["gateIn"]);
    // Not another position's, nor a failed one.
    expect(applyPending(m, [item({ movementId: "m2" }), item({ state: "failed" })]).gateIn).toBeNull();
    expect(m.gateIn).toBeNull();
  });

  it("shows a queued survey unless the stored one is later, and a queued exception as open", () => {
    const s = item({ kind: "survey" });
    const shown = applyPending(m, [s]);
    expect(shown.surveys).toHaveLength(1);
    expect(shown.surveys[0]!.surveyedBy).toMatch(/waiting to send/);
    const later = { ...shown.surveys[0]!, surveyedAt: NOW.toISOString(), surveyedBy: "Petr", damaged: 0 };
    expect(applyPending({ ...m, surveys: [later] }, [s]).surveys[0]!.surveyedBy).toBe("Petr");
    const e = applyPending(m, [item({ kind: "exception" })]);
    expect(e.openExceptions).toBe(1);
    expect(e.exceptions[0]).toMatchObject({ type: "Damaged", pieces: 2, status: "open" });
  });
});

describe("re-weighs and container work in the queue", () => {
  const base = {
    id: "m1",
    visit: "příjem",
    status: "Expected",
    armed: false,
    releaseGates: [],
    gateIn: null as string | null,
    gateOut: null,
    impRelease: null,
    expDraft: null as string | null,
    expReceipt: null,
    events: [],
    surveys: [] as interfaces.GateSurvey[],
    exceptions: [] as interfaces.GateExceptionItem[],
    openExceptions: 0,
  };
  const reweigh = (over: Partial<QueueItem> = {}) => item({ kind: "reweigh", label: "Re-weigh", payload: { reweigh: { weighedKg: 1234.5, note: "", fileIds: [] } }, ...over } as Partial<QueueItem>);
  const stamp = (containerId: string) =>
    item({ kind: "containerStamp", movementId: containerChain(containerId), containerId, label: "Container gate-in", payload: { containerId, containerNumber: "MSKU1234565", kind: "gateIn" } } as Partial<QueueItem>);
  const tally = (movementId: string, containerId: string, outcome = "received") =>
    item({ kind: "tally", movementId, containerId, label: "Received", payload: { containerId, containerNumber: "MSKU1234565", tally: { outcome, pieces: 3 } } } as Partial<QueueItem>);
  const stuffed = (movementId: string, containerId: string) =>
    item({ kind: "stuffed", movementId, containerId, label: "Stuffed", payload: { containerId, containerNumber: "MSKU1234565", stuffed: true } } as Partial<QueueItem>);

  it("keeps a container's order: a tick behind a failed container gate-in waits for it", () => {
    const gateIn = { ...stamp("c1"), state: "failed" as const, error: "Refused" };
    const tick = tally("m7", "c1");
    const other = tally("m8", "c2");
    const q = [gateIn, tick, other];
    expect(itemStatus(q, tick, NOW, "u1", null)).toMatchObject({ state: "blocked" });
    expect(nextSendable(q, NOW, "u1", null)?.id).toBe(other.id);
    expect(pendingInContainer(q, "c1").map((i) => i.id)).toEqual([tick.id]);
  });

  it("treats the container outcomes like the stamp outcomes", () => {
    const t = tally("m7", "c1");
    expect(onResult([t], t.id, { type: "done", outcome: "done_by_someone_else", notice: "The house was already tallied" })).toEqual({
      items: [],
      message: { tone: "info", text: "The house was already tallied" },
    });
    expect(onResult([t], t.id, { type: "done", outcome: "already_done" }).message?.tone).toBe("info");
    expect(onResult([t], t.id, { type: "done", outcome: "done" }).message).toBeNull();
  });

  it("counts a queued re-weigh on the phone, so the receipt behind it may be stamped", () => {
    const lcl = { ...base, gateIn: minutesAgo(40), expDraft: minutesAgo(35), needsReweigh: true, reweigh: null, reweighs: [] };
    expect(gateSteps(lcl).find((s) => s.kind === "expReceipt")!.state).toBe("blocked");
    const r = reweigh({ movementId: "m1" });
    const shown = applyPending(lcl, [r]);
    expect(shown.reweigh).toMatchObject({ weighedKg: 1234.5, weighedBy: "Jana · waiting to send" });
    expect(shown.reweighs).toHaveLength(1);
    expect(gateSteps(shown).find((s) => s.kind === "expReceipt")!.state).toBe("next");
    expect(pendingReweigh([r], "m1")?.id).toBe(r.id);
    expect(pendingReweigh([{ ...r, state: "failed" }], "m1")).toBeUndefined();
  });

  it("shows the house ticked or stuffed on the position before the server answers", () => {
    const house = {
      id: "c1",
      number: "MSKU1234565",
      equipment: "",
      direction: "Unloading",
      kind: "import",
      status: "Arrived",
      seal: "",
      gateInAt: minutesAgo(50),
      gateOutAt: null,
      stuffedAt: null,
      stuffedBy: "",
      tallyOutcome: "",
      tallyPieces: null,
      tallyCondition: "",
      tallyLocation: "",
      tickedAt: null,
      tickedBy: "",
      tallyRequired: true,
    };
    const out = { ...base, visit: "výdej", container: house, receivedAt: null };
    const t = tally("m1", "c1");
    const shown = applyPending(out, [t]);
    expect(shown.container).toMatchObject({ tallyOutcome: "received", tallyPieces: 3, tickedAt: t.recordedAt });
    expect(shown.receivedAt).toBe(t.recordedAt);
    const exp = applyPending({ ...out, container: { ...house, direction: "Loading", kind: "export" } }, [stuffed("m1", "c1")]);
    expect(exp.container?.stuffedAt).toBeTruthy();
  });

  it("shows the container with its queued gate-in, ticks, stuffed marks and re-weighs", () => {
    const h = (movementId: string) =>
      ({ movementId, tallyOutcome: "", tallyPieces: null, tickedAt: null, tickedBy: "", stuffedAt: null, stuffedBy: "", reweighKg: null, reweighFlagged: false }) as unknown as interfaces.WarehouseContainerHouse;
    const unload = { at: "2026-11-20T07:00:00.000Z", by: "Jana", how: "officer", label: "A customs officer let us unload", note: "" };
    const c = { id: "c1", gateInAt: null, strippingStartedAt: null, customs: { unload }, positions: [h("m7"), h("m8")] } as unknown as interfaces.WarehouseContainerItem;
    const g = stamp("c1");
    const t = tally("m7", "c1", "short");
    const r = reweigh({ movementId: "m8" });
    const shown = applyPendingContainer(c, [g, t, r, { ...stuffed("m8", "c9") }]);
    expect(shown.gateInAt).toBe(g.recordedAt);
    expect(shown.strippingStartedAt).toBe(t.recordedAt);
    expect(shown.positions[0]).toMatchObject({ tallyOutcome: "short", tallyPieces: 3, tickedBy: "Jana · waiting to send" });
    expect(shown.positions[1]).toMatchObject({ reweighKg: 1234.5, stuffedAt: null });
    expect(c.positions[0]!.tallyOutcome).toBe("");
    expect(applyPendingContainer(c, [])).toBe(c);
  });

  // Review of system-26: a tick queued before the customs step made the box look stripped - the "Customs before
  // stripping" card went, while the server refuses that tick (stripStartRefusal).
  it("a queued tick does not start the stripping on the screen while the customs step is not recorded", () => {
    const h = { movementId: "m7", tallyOutcome: "", tallyPieces: null, tickedAt: null, tickedBy: "" } as unknown as interfaces.WarehouseContainerHouse;
    const c = { id: "c1", gateInAt: "2026-11-20T06:00:00.000Z", strippingStartedAt: null, customs: { unload: null }, positions: [h] } as unknown as interfaces.WarehouseContainerItem;
    expect(applyPendingContainer(c, [tally("m7", "c1", "received")]).strippingStartedAt).toBeNull();
  });
});

describe("waiting count", () => {
  it("counts what this phone will still send — not failed, too old or another user's items", () => {
    const items = [
      item(),
      item({ state: "failed", error: "Refused" }),
      item({ movementId: "m2", recordedAt: minutesAgo(13 * 60), createdAt: minutesAgo(13 * 60) }),
      item({ movementId: "m3", userId: "u2", userName: "Petr" }),
      item({ movementId: "m4" }),
    ];
    expect(waitingCount(items, NOW, "u1", null)).toBe(2);
    expect(waitingCount([], NOW, "u1", null)).toBe(0);
  });

  it("leaves out items made as another company", () => {
    const items = [item(), item({ movementId: "m2", actingCompanyId: "company-a" })];
    expect(waitingCount(items, NOW, "u1", null)).toBe(1);
    expect(waitingCount(items, NOW, "u1", "company-a")).toBe(1);
    expect(waitingCount(items, NOW, "u1", "company-b")).toBe(0);
  });
});
