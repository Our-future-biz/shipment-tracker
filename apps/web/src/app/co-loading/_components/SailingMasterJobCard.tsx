"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Checkbox, Input, Popconfirm } from "antd";
import { AppModal } from "@/components/AppModal";
import { ConfirmModal } from "@/components/ConfirmModal";
import { LoadFailed } from "@/components/LoadFailed";
import { SectionCard } from "@/components/SectionCard";
import { useSailingMasterJob, useSailingShipmentFacts } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { formatDate, businessDateTime } from "@/lib/date";
import { hubBoxWords } from "../_lib/hubBoxes";
import { vgmBoxLine } from "../_lib/masterJobVgm";
import { HINT, LABEL_TEXT, LINK, REF } from "@/styles/ui";
import { masterJobDiffers, otherVessels, stillFree } from "../_lib/shipmentFacts";
import { SailingMasterJobFactsModal } from "./SailingMasterJobFactsModal";

const many = (n: number) => (n === 1 ? "1 shipment" : `${n} shipments`);
/** "24.11.2026 16:00", the date alone when no time is known, "—" when none. */
const closingText = (date: string | null, time: string) => (date ? `${formatDate(date)}${time ? ` ${time}` : ""}` : "—");

// The sailing's Master Job, on its Linked shipments tab (Council Outlay 14, C2; one per sailing, D16):
// "Create master job" with the sailing's shipments ticked, or an existing one linked by its MCZ
// number. Once it has one, the card shows the Master B/L, the container numbers and seals, and which
// of the sailing's shipments are on it. What a Master Job does to its shipments - the fields it
// copies onto them, the tracking - is the Master Job's own doing, as on the Master Jobs page.
// A shipment marked Short-shipped is not offered: it can be ticked, and is put on only after a question.
// What the sailing has otherwise than its Master Job is said, with "Update from the sailing".
export function SailingMasterJobCard({ sailingId, sailingName, closed }: { sailingId: string; sailingName: string; closed: boolean }) {
  const sailingMasterJob = useSailingMasterJob(sailingId);
  const { data, isLoading, isError, error: readError, refetch, create, link, putOn, unlink } = sailingMasterJob;
  const { facts } = useSailingShipmentFacts(sailingId);
  const message = useMessages();
  /** The dialog of shipments to tick: for a new Master Job, or to put on the one it has. */
  const [picking, setPicking] = useState<"create" | "putOn" | null>(null);
  const [confirmingShort, setConfirmingShort] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [picks, setPicks] = useState<string[]>([]);
  const [mcz, setMcz] = useState("");
  const [error, setError] = useState<string | null>(null);
  const free = (data?.shipments ?? []).filter((s) => s.place === "none");
  const offered = free.filter((s) => !s.shortShipped);
  // What is ticked and still free: one put in another Master Job meanwhile cannot be unticked, so it no longer counts.
  const ticked = stillFree(picks, data?.shipments ?? []);
  // The dialog opens with every shipment that is in no Master Job ticked, but those marked Short-shipped.
  useEffect(() => {
    if (picking) setPicks(offered.map((s) => s.shipmentId));
    setConfirmingShort(false);
    setError(null);
    // Only opening sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picking]);

  if (isLoading) return null;
  if (!data)
    return (
      <SectionCard title="Master Job">
        <LoadFailed what="the sailing's Master Job" error={isError ? apiErrorMessage(readError) : "it was not read"} onRetry={() => void refetch()} />
      </SectionCard>
    );
  const { masterJob, shipments } = data;
  const on = shipments.filter((s) => s.place === "on");
  const other = shipments.filter((s) => s.place === "other");
  const busy = create.isPending || link.isPending || putOn.isPending || unlink.isPending;
  const differs = masterJob ? masterJobDiffers(masterJob) : [];
  const vessels = picking === "create" ? otherVessels(facts, ticked) : [];
  const short = free.filter((s) => s.shortShipped && ticked.includes(s.shipmentId));
  const closedHint = "The service is closed: nothing changes until a manager reopens it.";

  const run = async (what: () => Promise<unknown>, done: string) => {
    try {
      await what();
      message.success(done);
      return true;
    } catch (err) {
      // In the server's words: who may change the shipment, a Master Job of another kind, an invoiced shipment.
      message.error(apiErrorMessage(err));
      return false;
    }
  };

  const submitPicked = async (shortShippedConfirmed: boolean) => {
    setConfirmingShort(false);
    try {
      const picked = { shipmentIds: ticked, ...(shortShippedConfirmed ? { shortShippedConfirmed } : {}) };
      await (picking === "create" ? create.mutateAsync(picked) : putOn.mutateAsync({ ...picked, masterJobId: masterJob?.id }));
      message.success(picking === "create" ? `Master Job created with ${many(ticked.length)}` : `${many(ticked.length)} put on ${masterJob?.mczNumber ?? "the Master Job"}`);
      setPicking(null);
    } catch (err) {
      // In the server's words: who may change which shipment, an invoiced shipment. The others can still be put on.
      setError(apiErrorMessage(err));
    }
  };
  const picksPending = create.isPending || putOn.isPending;
  // A refusal was about the shipments ticked then: another choice takes it away.
  const handleTick = (shipmentId: string, on: boolean) => {
    setError(null);
    setPicks(on ? [...ticked, shipmentId] : ticked.filter((id) => id !== shipmentId));
  };

  // The Link button and Enter in the box: one link at a time, so a second Enter while one is sent sends nothing.
  const handleLinkMcz = () => {
    const number = mcz.trim();
    if (closed || busy || !number) return;
    void run(() => link.mutateAsync(number), `Master Job linked to ${sailingName}`).then((ok) => ok && setMcz(""));
  };

  return (
    <SectionCard title="Master Job">
      {masterJob ? (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-x-6 gap-y-3 break-words sm:grid-cols-2 xl:grid-cols-4 [&>*]:min-w-0">
            <div>
              <div className={LABEL_TEXT}>Master Job</div>
              <Link href={`/master-jobs?open=${masterJob.id}`} className={`${REF} ${LINK} font-semibold`}>
                {masterJob.mczNumber}
              </Link>
            </div>
            <div>
              <div className={LABEL_TEXT}>Master B/L</div>
              <span className="text-[13px] text-slate-900">{masterJob.masterBolNumber || "—"}</span>
            </div>
            {/* The booking and its closings, as the Master Job holds them (Owl Council 2, L7: one box, one record). */}
            <div>
              <div className={LABEL_TEXT}>Booking</div>
              <span className="text-[13px] text-slate-900">{masterJob.bookingNumber || "—"}</span>
            </div>
            <div>
              <div className={LABEL_TEXT}>Cargo / VGM closing</div>
              <span className="text-[13px] text-slate-900">
                {closingText(masterJob.closingDate, masterJob.closingTime)} / {closingText(masterJob.vgmClosing, masterJob.vgmClosingTime)}
              </span>
              {/* "VGM sent" as the warehouse marked it on its box (Test Council S5-Q4 (b)): beside the closing the desk watches. Carried on the
                  Master Job read only for an export sailing where the warehouse answered; nothing otherwise. */}
              {(masterJob.vgm?.boxes ?? []).map((b) => {
                const line = vgmBoxLine(b, businessDateTime);
                return (
                  <div key={b.number} className={`text-[12px] ${line.tone === "green" ? "text-emerald-700" : "text-amber-700"}`}>
                    <span className={REF}>{b.number}</span>: {line.text}
                  </div>
                );
              })}
            </div>
            <div>
              <div className={LABEL_TEXT}>Vessel · Voyage</div>
              <span className="text-[13px] text-slate-900">{[masterJob.vessel, masterJob.voyage].filter(Boolean).join(" · ") || "—"}</span>
            </div>
            <div>
              <div className={LABEL_TEXT}>Containers · Seals</div>
              {masterJob.containers.length === 0 ? (
                <span className="text-[13px] text-slate-500">None on the Master Job yet</span>
              ) : (
                <ul className="m-0 list-none p-0 text-[13px] text-slate-900">
                  {masterJob.containers.map((c, i) => (
                    <li key={`${c.containerNumber}-${i}`}>
                      <span className={REF}>{c.containerNumber || "No number yet"}</span>
                      <span className="text-slate-500">
                        {c.sealNumber ? ` · seal ${c.sealNumber}` : " · no seal yet"}
                        {c.type ? ` · ${c.type}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          {/* How far our warehouse is with the box (Council Outlay 19, W6): read from its records, nothing is changed from here. */}
          {(masterJob.hub?.boxes ?? []).length > 0 && (
            <div className="text-[13px] text-slate-900">
              <span className={LABEL_TEXT}>At our hub</span>
              {masterJob.hub!.boxes.map((b) => (
                <div key={b.id}>
                  <span className={REF}>{b.number || "No number yet"}</span>: {hubBoxWords(b)}
                </div>
              ))}
            </div>
          )}
          {differs.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-amber-700" role="status">
              <span>Differs from the sailing: {differs.join(" · ")}</span>
              {(masterJob.changes ?? []).length > 0 && (
                <Button size="small" disabled={closed || busy} title={closed ? closedHint : undefined} onClick={() => setUpdating(true)}>
                  Update from the sailing
                </Button>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-slate-100 pt-3">
            <span className="text-[13px] text-slate-700">
              {on.length} of {many(shipments.length)} of this sailing {on.length === 1 ? "is" : "are"} on it
              {masterJob.shipmentCount > on.length ? `; it holds ${masterJob.shipmentCount} in all` : ""}.
            </span>
            {free.length > 0 && (
              <Button size="small" type="primary" disabled={closed || busy} title={closed ? closedHint : free.map((s) => `${s.jobNumber}${s.shortShipped ? " (Short-shipped)" : ""}`).join(", ")} onClick={() => setPicking("putOn")}>
                {offered.length > 0 ? `Put the other ${offered.length} on it…` : "Put a Short-shipped one on it…"}
              </Button>
            )}
            <span className="flex-1" />
            <Popconfirm title="Unlink the Master Job from this sailing?" description="The Master Job and the shipments on it stay as they are." okText="Unlink" cancelText="Keep it" onConfirm={() => void run(() => unlink.mutateAsync(masterJob.id), `${masterJob.mczNumber} unlinked from ${sailingName}`)}>
              <Button size="small" disabled={closed || busy} title={closed ? closedHint : undefined}>
                Unlink
              </Button>
            </Popconfirm>
          </div>
          {other.length > 0 && (
            <p className="m-0 text-[13px] text-amber-700" role="status">
              In another Master Job: {other.map((s) => s.jobNumber).join(", ")}. Take {other.length === 1 ? "it" : "them"} off that one first to put {other.length === 1 ? "it" : "them"} on this one.
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="text-[13px] text-slate-700">This sailing has no Master Job yet.</span>
          <Button type="primary" disabled={closed || busy || free.length === 0} title={closed ? closedHint : free.length === 0 ? "No shipment of this sailing is free for a new Master Job." : undefined} onClick={() => setPicking("create")}>
            Create master job
          </Button>
          <span className="text-[13px] text-slate-500">or link an existing one:</span>
          <Input aria-label="MCZ number of an existing Master Job" className="!w-[190px]" placeholder="MCZ number" maxLength={40} value={mcz} disabled={closed} onChange={(e) => setMcz(e.target.value)} onPressEnter={handleLinkMcz} />
          <Button disabled={closed || busy || !mcz.trim()} loading={link.isPending} onClick={handleLinkMcz}>
            Link
          </Button>
          {closed && <span className={HINT}>{closedHint}</span>}
        </div>
      )}

      <AppModal
        open={picking !== null}
        onClose={() => !picksPending && setPicking(null)}
        title={picking === "putOn" ? `Put shipments on ${masterJob?.mczNumber ?? "the Master Job"}` : `Create master job for ${sailingName}`}
        subtitle={
          picking === "putOn"
            ? "The ticked shipments of this sailing. Untick one to leave it off for now."
            : "A new Master Job with the ticked shipments. It starts with what they agree on, and with the sailing's vessel, voyage and departure."
        }
        footer={
          <div className="flex justify-end gap-2">
            <Button onClick={() => setPicking(null)} disabled={picksPending}>
              Cancel
            </Button>
            <Button
              type="primary"
              loading={picksPending}
              disabled={ticked.length === 0}
              onClick={() => (short.length > 0 ? setConfirmingShort(true) : void submitPicked(false))}
            >
              {picking === "putOn" ? "Put on" : "Create with"} {ticked.length}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-2">
          {(picking === "putOn" ? free : shipments).map((s) => (
            <Checkbox key={s.shipmentId} checked={ticked.includes(s.shipmentId)} disabled={s.place !== "none"} onChange={(e) => handleTick(s.shipmentId, e.target.checked)}>
              <span className={`${REF} font-semibold`}>{s.jobNumber}</span> <span className="text-slate-500">· {s.customer || "no customer"}</span>
              {s.place === "other" && <span className="text-amber-700"> · in another Master Job</span>}
              {s.shortShipped && <span className="text-amber-700"> · Short-shipped, not in this box</span>}
            </Checkbox>
          ))}
          {vessels.length > 0 && (
            <p className="m-0 mt-1 text-[13px] text-amber-700" role="status">
              On another vessel than this sailing: {vessels.join(", ")}. If all ticked shipments agree on it, the Master Job starts with that vessel and without this sailing&apos;s dates; otherwise
              it writes the sailing&apos;s vessel onto them.
            </p>
          )}
          <p className={`${HINT} m-0 mt-1`}>
            The Master Job writes its vessel, dates and Master B/L onto its shipments, as on the Master Jobs page. The shipments&apos; own ports are left as they are. Costs entered on the
            Master Job are shared into its shipments and are not counted again on this sailing&apos;s Earnings.
          </p>
          {error && (
            <p className="m-0 text-[13px] text-red-600" role="alert">
              {error}
            </p>
          )}
        </div>
      </AppModal>
      <ConfirmModal
        open={confirmingShort}
        onClose={() => setConfirmingShort(false)}
        onConfirm={() => void submitPicked(true)}
        title={`Put ${short.map((s) => s.jobNumber).join(", ")} on this Master Job?`}
        description={`${short.length === 1 ? "It is" : "They are"} marked Short-shipped: not in this sailing's box. ${short.length === 1 ? "It keeps its" : "They keep their"} own vessel, voyage, departure and arrival dates and closings, but ${short.length === 1 ? "takes" : "take"} the Master B/L and ${short.length === 1 ? "shares" : "share"} its costs.`}
        confirmLabel="Put on anyway"
      />
      <SailingMasterJobFactsModal open={updating} onClose={() => setUpdating(false)} sailingName={sailingName} sailingMasterJob={sailingMasterJob} />
    </SectionCard>
  );
}
