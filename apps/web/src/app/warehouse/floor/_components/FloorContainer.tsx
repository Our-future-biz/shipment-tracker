"use client";

import { FloorLink } from "../_lib/floorNav";
import { useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircleFilled, ClockCircleOutlined } from "@ant-design/icons";
import { Input } from "antd";
import { useWarehouseContainer, type ContainerHouse, type WarehouseContainer } from "@/hooks/useWarehouseRecords";
import { useAuth } from "@/lib/auth/AuthContext";
import { boxPlanHref, isWarehouseHand } from "@/lib/warehouseHand";
import { useToast } from "@/lib/toast";
import { formatDateTime } from "@/lib/date";
import { ConfirmModal } from "@/components/ConfirmModal";
import { KpiTile } from "@/components/KpiTile";
import { LABEL_TEXT, LINK, PAGE_TITLE, REF } from "@/styles/ui";
import { TERMS } from "@/app/warehouse/_lib/glossary";
import { shortCountProblem, tallyReceives,
  CONTAINER_STAMP_LABEL,
  CONTAINER_STATUS_TONE,
  KIND_LABEL,
  QUEUEABLE_CONTAINER_STAMPS,
  TALLY_CONDITIONS,
  TALLY_LABEL,
  TALLY_TONE,
  containerKind,
  containerStampBlocked,
  countedHouses,
  nextContainerStamp,
  openHouses,
  strippingComplete,
  tallyBlocked,
  tallyExempt,
  tallyHouses,
} from "@/app/warehouse/_lib/containerPlan";
import { Badge, errorMessage, hhmm, isManager, nf } from "@/app/warehouse/gate-log/_lib/gate";
import { conditionAndLocation, conditionNotGood, tallyQuestions } from "@/app/warehouse/_lib/tallyCondition";
import { exceptionViewQuery, tallyPrefill, type ExceptionPrefill } from "@/app/warehouse/_lib/exceptionPrefill";
import { useFloorQueue, type SubmitResult } from "../_lib/useFloorQueue";
import { applyPendingContainer, pendingInContainer } from "../_lib/queue";
import { serverStampOffer, serverStampWaits } from "../_lib/serverStamp";
import { CountStepper, Chip, FloorCard, NeedsConnection, bigDanger, bigDefault, bigDefaultLink, bigPrimary, bigPrimaryLink } from "./floorUi";
import { DangerousMark } from "@/app/warehouse/_components/container/DangerousMark";
import { CustomsUnloadModal, SealPlateModal } from "@/app/warehouse/_components/container/ContainerSeam";
import { issueSentence, sealNoticeWords, sealShown } from "@/app/warehouse/_lib/containerSeam";

// A container on the phone (scan its number): an import container's stripping tally — tick each
// house off as it comes out (pieces counted, condition, location), or mark it short / not arrived
// with a reason — and an export container's stuffing — mark each planned house stuffed as it goes
// in. The container's gate-in and the start of stripping are stamped here too. All of it works
// offline (kept on the phone with the time it was done). The close with the seal and the gate-out
// need a connection: they are checked against all houses when stamped. They are stamped on the
// container page - by a warehouse hand, who has no container page, here (review of system-26).
// A tick whose count differs or whose condition is not Good asks "record an exception?" and leads
// to the position's Damage / short / over screen (Q20, User Council 20 Nov); the ticked line shows
// the condition and the location.

// The count starts empty (W12): null until somebody counted.
type Draft = { pieces: number | null; condition: string; location: string; reason: string };

export function FloorContainer({ id }: { id: string }) {
  const q = useFloorQueue();
  const containerApi = useWarehouseContainer(id);
  const { container: base, isLoading } = containerApi;
  const [customsOpen, setCustomsOpen] = useState(false);
  const c = useMemo(() => (base ? applyPendingContainer(base, q.items) : undefined), [base, q.items]);
  const [confirm, setConfirm] = useState<"gateIn" | "strippingStart" | null>(null);
  // The close or the gate-out being stamped on the phone (a warehouse hand's only way to stamp them).
  const [sealing, setSealing] = useState<"close" | "gateOut" | null>(null);
  // Why the server refused it: shown in its dialog, with the manager's reason field.
  const [refused, setRefused] = useState("");
  const { user } = useAuth();
  const hand = isWarehouseHand(user);
  // A second tap while the first stamp is on its way would send a second write.
  const [stamping, setStamping] = useState(false);
  const toast = useToast();

  if (!c) {
    return <div className="py-10 text-center text-[14px] text-slate-500">{isLoading ? "Loading…" : "Container not found (or not loaded while offline)."}</div>;
  }
  const kind = containerKind(c.direction);
  const seal = sealShown(c);
  const waiting = pendingInContainer(q.items, c.id);
  const next = nextContainerStamp(c);
  const queueable = next && QUEUEABLE_CONTAINER_STAMPS.includes(next) ? (next as "gateIn" | "strippingStart") : null;
  const offer = serverStampOffer(c.id, hand);

  const report = (res: SubmitResult, what: string) => {
    if (res.type === "sent") {
      if (res.outcome === "done" && !res.notice) toast.success(what);
      else if (res.notice) toast.info(res.notice);
      else toast.info(`${what} — already there`);
    } else if (res.type === "queued") toast.info(`${what} — recorded at ${hhmm(res.recordedAt)}, waiting to send`);
    else toast.error(res.type === "refused" ? res.error : `${what} — not kept`);
    return res.type === "sent" || res.type === "queued";
  };

  // The close and the gate-out: sent now or not at all, as on the container page.
  const stampNow = async (k: "close" | "gateOut", extra: { seal?: string; plate?: string; overrideReason?: string; issuesSeen?: string[] }) => {
    try {
      const res = await containerApi.stamp.mutateAsync({ kind: k, ...extra });
      if (res.outcome === "done") toast.success(`${CONTAINER_STAMP_LABEL[k]} stamped`);
      else toast.info(res.notice || `${CONTAINER_STAMP_LABEL[k]} was already stamped`);
      // The seal could not go back to the master job at the close: the server's sentence, and what to do is the office's.
      if (res.outcome === "done" && res.notice) toast.warning(sealNoticeWords(res.notice, hand));
      setSealing(null);
      setRefused("");
    } catch (e) {
      if (!q.noteNetworkError(e)) {
        const said = errorMessage(e, `Failed to stamp ${CONTAINER_STAMP_LABEL[k]}`);
        setRefused(said);
        toast.error(said);
      } else toast.warning(`${CONTAINER_STAMP_LABEL[k]} needs a connection — not stamped. Try again when back online.`);
    }
  };

  const stamp = async (k: "gateIn" | "strippingStart") => {
    if (stamping) return;
    setStamping(true);
    try {
      const res = await q.submit({ kind: "containerStamp", label: CONTAINER_STAMP_LABEL[k], payload: { containerId: c.id, containerNumber: c.number, kind: k } });
      report(res, `${CONTAINER_STAMP_LABEL[k]} stamped`);
    } finally {
      setStamping(false);
      setConfirm(null);
    }
  };

  return (
    <div className="flex flex-col gap-4 pb-28">
      <FloorCard>
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className={LABEL_TEXT}>Container</div>
            <div className={`break-all ${PAGE_TITLE} ${REF}`}>{c.number}</div>
          </div>
          <Badge tone={CONTAINER_STATUS_TONE[c.status] ?? ""}>{c.status}</Badge>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-slate-500">
          <Badge tone={kind === "export" ? "i" : "b"}>{KIND_LABEL[kind]}</Badge>
          <span>{c.equipment || "—"}</span>
          {/* Not an import box's papers seal before its customs step: the door seal is read blind (S5-03). */}
          {seal && <span className={REF}>seal {seal}</span>}
          {waiting.length > 0 && <span className="font-semibold text-amber-700">{waiting.length} waiting to send</span>}
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <KpiTile centered wrapLabel label="Houses" value={String(countedHouses(c.positions).length)} />
          <KpiTile centered wrapLabel label={TERMS.pieces} value={nf(c.totals.pieces)} />
          <KpiTile centered wrapLabel label={kind === "export" ? "Stuffed" : "Done"} value={`${kind === "export" ? c.positions.filter((h) => h.stuffedAt).length : tallyHouses(c).length - openHouses(c).length}`} />
        </div>
        {/* How the box is to be stuffed (Council Outlay 19, W7), to read only; the plan opens with a connection. */}
        {kind === "export" && c.sailings.length > 0 && (
          <Link href={boxPlanHref(c.id)} className={`${bigDefaultLink} mt-3`}>
            Loading plan
          </Link>
        )}
      </FloorCard>

      {kind === "import" &&
        strippingComplete(c) &&
        ((c.missingFromLine ?? []).length > 0 ? (
          <div className="rounded-xl bg-amber-50 px-4 py-3 text-center text-[16px] font-bold text-amber-800">
            The houses listed here are all counted. Also on its master job, but not in this container: {c.missingFromLine!.join(", ")}. Tell the office.
          </div>
        ) : (
          <div className="rounded-xl bg-emerald-50 px-4 py-3 text-center text-[16px] font-bold text-emerald-700">Stripping complete — every house accounted for</div>
        ))}

      {kind === "import" ? <TallyList c={c} report={report} /> : <StuffList c={c} report={report} />}

      {next && !queueable && (
        <FloorCard title={CONTAINER_STAMP_LABEL[next]}>
          <p className="m-0 text-[14px] text-slate-700">
            {containerStampBlocked(c, next) ??
              (offer.here
                ? `${CONTAINER_STAMP_LABEL[next]} needs a connection and is checked against every house.`
                : `${CONTAINER_STAMP_LABEL[next]} is stamped on the container page — it needs a connection and is checked against every house.`)}
          </p>
          {!q.online && (
            <div className="mt-2">
              <NeedsConnection what={CONTAINER_STAMP_LABEL[next]} />
            </div>
          )}
          {/* Sent straight away, it would overtake the stuffed marks and ticks still on the phone - checked without them. */}
          {offer.here && waiting.length > 0 && (
            <p className="m-0 mt-2 text-[13px] font-semibold text-amber-700">{serverStampWaits(waiting.length)}</p>
          )}
          {offer.here ? (
            <button
              type="button"
              className={`${bigPrimary} mt-3`}
              disabled={!!containerStampBlocked(c, next) || !q.online || waiting.length > 0 || containerApi.stamp.isPending}
              onClick={() => setSealing(next === "close" ? "close" : "gateOut")}
            >
              {CONTAINER_STAMP_LABEL[next]}
            </button>
          ) : (
            <Link href={offer.href} className={`${bigDefaultLink} mt-3`}>
              Open the container page
            </Link>
          )}
        </FloorCard>
      )}

      {/* An import box is stripped once customs let us unload it (Owl Council 2, C7): recorded here, needs a connection. */}
      {kind === "import" && queueable === "strippingStart" && !c.customs.unload && (
        <FloorCard title="Customs before stripping">
          {/* The papers seal is not named here (S5-03): the door seal is read blind, and compared once typed. */}
          <p className="m-0 text-[14px] text-slate-700">Who let us unload, the T1 it came under, and the seal as it arrived on the door.</p>
          {q.online ? (
            <button type="button" className={`${bigPrimary} mt-3`} onClick={() => setCustomsOpen(true)}>
              Record the customs step
            </button>
          ) : (
            <div className="mt-2">
              <NeedsConnection what="The customs step" />
            </div>
          )}
          <CustomsUnloadModal
            c={c}
            open={customsOpen}
            saving={containerApi.customsUnload.isPending}
            onClose={() => setCustomsOpen(false)}
            onSubmit={(req) =>
              containerApi.customsUnload
                .mutateAsync(req)
                .then(() => toast.success("Customs step recorded — the stripping can start"))
                .catch((e) => {
                  toast.error(errorMessage(e, "Failed to record the customs step"));
                  throw e;
                })
            }
          />
        </FloorCard>
      )}

      {queueable && (
        <div className="fixed inset-x-0 bottom-0 z-10 border-t border-slate-200 bg-white/95 px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">
          <div className="mx-auto max-w-[560px]">
            {containerStampBlocked(c, queueable) && <div className="mb-2 text-[13px] font-semibold text-red-600">{containerStampBlocked(c, queueable)}</div>}
            <button type="button" className={bigPrimary} disabled={!!containerStampBlocked(c, queueable) || stamping} onClick={() => setConfirm(queueable)}>
              {CONTAINER_STAMP_LABEL[queueable]}
            </button>
          </div>
        </div>
      )}

      {sealing && (
        <SealPlateModal c={c} kind={sealing} manager={isManager(user)} saving={containerApi.stamp.isPending} refused={refused} onClose={() => { setSealing(null); setRefused(""); }} onSubmit={(v) => void stampNow(sealing, v)} />
      )}

      {confirm && (
        <ConfirmModal
          open
          onClose={() => setConfirm(null)}
          onConfirm={() => stamp(confirm)}
          title={CONTAINER_STAMP_LABEL[confirm]}
          description={`Stamp the ${CONTAINER_STAMP_LABEL[confirm].toLowerCase()} on ${c.number}? Only a manager can void it.${
            q.online ? "" : ` No connection — it will be sent when the phone is back online, with the time now (${hhmm(new Date().toISOString())}).`
          }`}
          confirmLabel={CONTAINER_STAMP_LABEL[confirm]}
          loading={stamping}
        />
      )}
    </div>
  );
}

const by = (at: string | null, who: string) => `${at ? formatDateTime(at) : ""}${who ? ` · ${who}` : ""}`;

// ─── Import: the stripping tally ───────────────────────────────

function TallyList({ c, report }: { c: WarehouseContainer; report: (res: SubmitResult, what: string) => boolean }) {
  const q = useFloorQueue();
  const [openId, setOpenId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState(false);
  // After a tick that found something: the question, with the way to the exception screen.
  const [ask, setAsk] = useState<{ movementId: string; ref: string; questions: string[]; prefill: ExceptionPrefill | null } | null>(null);
  const blocked = tallyBlocked(c);

  const draftOf = (h: ContainerHouse): Draft => drafts[h.movementId] ?? { pieces: null, condition: "Good", location: "", reason: "" };
  const set = (h: ContainerHouse, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [h.movementId]: { ...draftOf(h), ...patch } }));

  const send = async (h: ContainerHouse, outcome: "received" | "short" | "not_arrived") => {
    const d = draftOf(h);
    const ref = h.positionRef || h.gateRef;
    setBusy(true);
    try {
      const res = await q.submit({
        kind: "tally",
        movement: { movementId: h.movementId, ref },
        label: `${TALLY_LABEL[outcome]} · ${c.number}`,
        payload: {
          containerId: c.id,
          containerNumber: c.number,
          tally: { outcome, pieces: d.pieces, condition: d.condition, location: d.location.trim(), reason: d.reason.trim() },
        },
      });
      const said = outcome === "received" ? `${ref} ticked off — received` : outcome === "short" ? `${ref} received short with ${d.pieces} colli — a Short exception holds it` : `${ref} marked ${TALLY_LABEL[outcome]!.toLowerCase()}`;
      if (report(res, said)) {
        setOpenId(null);
        const questions = tallyQuestions(outcome, h.pieces, d.pieces, d.condition);
        // The exception screen opens with what the tick found (mock council S11-1).
        setAsk(questions.length ? { movementId: h.movementId, ref, questions, prefill: tallyPrefill(outcome, h.pieces, d.pieces, d.condition) } : null);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <FloorCard title={`${TERMS.strippingTally} (${openHouses(c).length} open)`}>
      {blocked && <div className="mb-2 text-[14px] font-semibold text-red-600">{blocked}</div>}
      {ask && (
        <div role="alert" className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-3">
          <div className="text-[14px] font-semibold text-amber-900">
            {ask.ref}: {ask.questions.join(" · ")} — record an exception?
          </div>
          <div className="mt-1 text-[13px] text-amber-800">While it is open the cargo is on hold.</div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <FloorLink href={`/warehouse/floor/${ask.movementId}?${exceptionViewQuery(ask.prefill)}`} className={bigPrimaryLink}>
              Damage / short / over
            </FloorLink>
            <button type="button" className={bigDefault} onClick={() => setAsk(null)}>
              Not now
            </button>
          </div>
        </div>
      )}
      <ul className="-mx-4 m-0 list-none p-0">
        {c.positions.map((h) => {
          const ref = h.positionRef || h.gateRef;
          const done = !!h.tallyOutcome;
          const pending = h.tickedBy.endsWith("waiting to send");
          const d = draftOf(h);
          // Old register links and inbound cargo are not tallied (the server refuses them too).
          const exempt = done ? null : tallyExempt(h, c.direction);
          const open = openId === h.movementId && !done && !exempt;
          return (
            <li key={h.id} className="border-t border-slate-100 px-4 py-3 first:border-t-0">
              <button
                type="button"
                className="flex w-full min-h-[48px] items-center gap-3 bg-transparent border-none p-0 text-left cursor-pointer"
                disabled={done || !!blocked || !!exempt}
                onClick={() => setOpenId(open ? null : h.movementId)}
              >
                {done ? (
                  pending ? <ClockCircleOutlined className="text-[22px] text-amber-500" /> : <CheckCircleFilled className={`text-[22px] ${h.tallyOutcome === "received" ? "text-emerald-500" : "text-amber-500"}`} />
                ) : (
                  <span className="h-6 w-6 rounded-full border-2 border-indigo-500" />
                )}
                <span className="min-w-0 flex-1">
                  <span className={`block ${REF} text-[16px] font-bold text-slate-900`}>
                    {ref} <DangerousMark house={h} /> {h.cancelled && <Badge tone="r">Cancelled</Badge>}
                  </span>
                  <span className="block truncate text-[13px] text-slate-500">
                    {h.customer || "—"} · {nf(h.pieces)} colli expected
                  </span>
                  {done && (
                    <span className="block text-[13px] text-slate-500">
                      <Badge tone={TALLY_TONE[h.tallyOutcome] ?? ""}>{TALLY_LABEL[h.tallyOutcome] ?? h.tallyOutcome}</Badge>
                      {h.tallyPieces != null ? ` ${h.tallyPieces} colli` : ""} {by(h.tickedAt, h.tickedBy)}
                    </span>
                  )}
                  {done && conditionAndLocation(h.tallyCondition, h.tallyLocation) && (
                    <span className={`block text-[13px] ${conditionNotGood(h.tallyCondition) ? "font-semibold text-red-600" : "text-slate-500"}`}>
                      {conditionAndLocation(h.tallyCondition, h.tallyLocation)}
                    </span>
                  )}
                  {exempt && <span className="block text-[13px] text-slate-500">Not tallied. {exempt}</span>}
                  {done && h.tallyOutcome === "short" && tallyReceives(h.tallyOutcome, h.tallyPieces) && <span className="block text-[13px] text-slate-500">Received with what came; the rest is a Short exception.</span>}
                </span>
              </button>
              {open && (
                <div className="mt-3 flex flex-col gap-3">
                  {/* An import house is not held for the scale (W6): weighed only when the paperwork looks wrong. */}
                  {h.mayReweigh && h.reweighKg == null && (
                    <FloorLink href={`/warehouse/floor/${h.movementId}?view=reweigh`} className={`${LINK} text-[14px] font-semibold`}>
                      {TERMS.reweigh} {ref} — only if the paperwork looks wrong
                    </FloorLink>
                  )}
                  <CountStepper label="Colli counted" value={d.pieces} onChange={(v) => set(h, { pieces: v })} />
                  {d.pieces === null && <div className="text-[13px] font-semibold text-amber-700">Count the colli first — {nf(h.pieces)} expected.</div>}
                  {d.pieces !== null && h.pieces > 0 && d.pieces < h.pieces && (
                    <div className="text-[13px] font-semibold text-amber-700">
                      Short {h.pieces - d.pieces} — give the reason and press {TERMS.short}: the house is received with the {d.pieces} that came, the rest is a Short exception.
                    </div>
                  )}
                  {d.pieces !== null && d.pieces > h.pieces && h.pieces > 0 && (
                    <div className="text-[13px] font-semibold text-amber-700">Over {d.pieces - h.pieces} — record an exception after the tally (Damage / short / over)</div>
                  )}
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Condition">
                    {TALLY_CONDITIONS.map((x) => (
                      <Chip key={x} on={d.condition === x} tone={x === "Good" ? "indigo" : "red"} onClick={() => set(h, { condition: x })}>
                        {x}
                      </Chip>
                    ))}
                  </div>
                  <Input value={d.location} placeholder="Location (zone / rack)" maxLength={100} onChange={(e) => set(h, { location: e.target.value })} className="!h-12 !text-[16px]" />
                  <button type="button" className={bigPrimary} disabled={busy || d.pieces === null || d.pieces === 0 || (h.pieces > 0 && d.pieces < h.pieces)} onClick={() => send(h, "received")}>
                    Tick received
                  </button>
                  <Input.TextArea
                    autoSize={{ minRows: 1, maxRows: 3 }}
                    value={d.reason}
                    placeholder="Reason — for short / not arrived"
                    onChange={(e) => set(h, { reason: e.target.value })}
                    className="!text-[16px]"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" className={bigDefault} disabled={busy || !d.reason.trim() || !!shortCountProblem(d.pieces, h.pieces)} onClick={() => send(h, "short")}>
                      {TERMS.short}
                    </button>
                    <button type="button" className={bigDanger} disabled={busy || !d.reason.trim()} onClick={() => send(h, "not_arrived")}>
                      {TERMS.notArrived}
                    </button>
                  </div>
                  <FloorLink href={`/warehouse/floor/${h.movementId}`} className={`${LINK} text-center text-[14px] font-semibold`}>
                    Open position {ref}
                  </FloorLink>
                </div>
              )}
            </li>
          );
        })}
        {c.positions.length === 0 && <li className="px-4 py-3 text-[14px] text-slate-500">No houses in this container — they are added on the container page.</li>}
      </ul>
    </FloorCard>
  );
}

// ─── Export: stuffing ─────────────────────────────────────────

function StuffList({ c, report }: { c: WarehouseContainer; report: (res: SubmitResult, what: string) => boolean }) {
  const q = useFloorQueue();
  const [busy, setBusy] = useState<string | null>(null);
  const blocked = !c.gateInAt ? "Stamp the container gate-in first — it must be at the dock" : c.closedAt || c.gateOutAt ? "The stuffing is closed" : null;

  const toggle = async (h: ContainerHouse) => {
    const ref = h.positionRef || h.gateRef;
    const stuffed = !h.stuffedAt;
    setBusy(h.movementId);
    try {
      const res = await q.submit({
        kind: "stuffed",
        movement: { movementId: h.movementId, ref },
        label: `${stuffed ? "Stuffed" : "Taken back out"} · ${c.number}`,
        payload: { containerId: c.id, containerNumber: c.number, stuffed },
      });
      report(res, `${ref} ${stuffed ? "stuffed" : "taken back out"}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <FloorCard title={`${TERMS.stuffingPlan} (${c.positions.filter((h) => h.stuffedAt).length} of ${c.positions.length} stuffed)`}>
      {blocked && <div className="mb-2 text-[14px] font-semibold text-red-600">{blocked}</div>}
      <ul className="-mx-4 m-0 list-none p-0">
        {c.positions.map((h, i) => {
          const ref = h.positionRef || h.gateRef;
          const pending = h.stuffedBy.endsWith("waiting to send");
          return (
            <li key={h.id} className="flex items-center gap-3 border-t border-slate-100 px-4 py-3 first:border-t-0">
              <span className="w-6 text-center text-[14px] font-bold tabular-nums text-slate-400">{i + 1}</span>
              <span className="min-w-0 flex-1">
                <span className={`block ${REF} text-[16px] font-bold text-slate-900`}>
                  {ref} <DangerousMark house={h} /> {h.cancelled && <Badge tone="r">Cancelled</Badge>}
                </span>
                <span className="block truncate text-[13px] text-slate-500">
                  {h.customer || "—"} · {nf(h.pieces)} colli · {nf(h.weightKg)} kg
                </span>
                {(h.customsIssues ?? []).map((issue) => (
                  <span key={issue} className="block text-[13px] font-semibold text-amber-700">
                    {issueSentence(issue)}
                  </span>
                ))}
                {h.stuffedAt && <span className="block text-[13px] text-slate-500">{pending ? "Waiting to send" : `Stuffed ${by(h.stuffedAt, h.stuffedBy)}`}</span>}
              </span>
              <button
                type="button"
                aria-pressed={!!h.stuffedAt}
                disabled={!!blocked || busy === h.movementId}
                onClick={() => toggle(h)}
                className={`min-h-[48px] min-w-[112px] rounded-xl border px-3 text-[14px] font-bold cursor-pointer disabled:opacity-50 ${
                  h.stuffedAt ? "border-emerald-500 bg-emerald-50 text-emerald-700" : "border-transparent bg-indigo-600 text-white hover:bg-indigo-700"
                }`}
              >
                {h.stuffedAt ? "Stuffed ✓" : "Stuff"}
              </button>
            </li>
          );
        })}
        {c.positions.length === 0 && <li className="px-4 py-3 text-[14px] text-slate-500">Nothing planned — the stuffing plan is made on the container page.</li>}
      </ul>
    </FloorCard>
  );
}
