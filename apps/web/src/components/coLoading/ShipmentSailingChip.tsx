"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Dropdown, Input, Tooltip } from "antd";
import { DisconnectOutlined, DownOutlined, PlusOutlined, SwapOutlined } from "@ant-design/icons";
import { AppModal } from "@/components/AppModal";
import { BoxFillChip } from "@/app/co-loading/_components/BoxFillChip";
import { MoveFillNote } from "@/components/coLoading/MoveFillNote";
import { RemoveFromSailingModal } from "@/app/co-loading/_components/RemoveFromSailingModal";
import { boxCargoOf, containersWords, fillWords, movedCargo, moveFillWords, putFillWords } from "@/app/co-loading/_lib/boxUtilization";
import { closedWords, CUTOFF_TONE, cutoffState, cutoffText, cutoffWords, linkNeedsReason, SAILING_STAGE_LABEL, SAILING_STAGE_TONE, sailingDeparted, sailingHref, sailingTitle, stageOf } from "@/app/co-loading/_lib/sailings";
import { shipmentSailingKind, useSailingUtilization, useShipmentSailing, type ShipmentSailingItem } from "@/hooks/useCoLoadingServices";
import { LinkedDiffersModal, type LinkedDiffers } from "./LinkedDiffersModal";
import { ShipmentScreeningMark } from "./ShipmentScreeningMark";
import { apiErrorMessage, ErrCode, isAPIError } from "@/lib/api";
import { businessToday, formatDate } from "@/lib/date";
import { CANCELLED_STATUS } from "@/lib/enums";
import { filledWords } from "@/lib/sailingFacts";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT, LINK } from "@/styles/ui";

/** A shipment as its Co-Loading chip needs it: with its cargo, for whether the box it is put in still takes it. */
type ChipShipment = Parameters<typeof boxCargoOf>[0] & {
  id: string;
  jobNumber: string;
  serviceName?: string | null;
  freightMode?: string | null;
  loadType?: string | null;
  status?: string | null;
};

/** The sailing's place in the header, in a few words: "WEEK 51 · cut-off 03.12.2026 · box 13%". */
export function sailingChipWords(s: { vessel: string; voyage: string; cutoffDate: string | null; cutoffTime?: string; fill?: { fullPct: number | null } }, formatDay: (d: string) => string = (d) => d): string {
  return [sailingTitle(s), s.cutoffDate ? `cut-off ${cutoffText(s.cutoffDate, s.cutoffTime, formatDay)}` : "", s.fill && s.fill.fullPct !== null ? `box ${s.fill.fullPct}%` : ""].filter(Boolean).join(" · ");
}

/**
 * A move from the shipment's page refused, in words that fit the page (Review R1-m9): a move from here always takes
 * the shipment off the old sailing's Master Job, so one refused for that has nothing to untick here - ask its people or
 * a manager, or move it on the sailing's own page, where the move can leave it on the Master Job. Any other refusal,
 * of a right too, is said in the server's words.
 */
export function moveRefusalWords(err: unknown, jobNumber: string, fromSailing: string): string {
  if (isAPIError(err) && err.code === ErrCode.PermissionDenied && err.message.includes("off the Master Job of"))
    return `Only its Handled By or Holiday Cover, or a manager, can take ${jobNumber} off the Master Job of ${fromSailing}, which a move from here does. Nothing was moved: ask them, or move it on the sailing's own page, where it can stay on the Master Job.`;
  return apiErrorMessage(err);
}

/**
 * A put or a move from the shipment's page refused, as its dialog says it: in the server's words - on another sailing
 * meanwhile, the service closed, not this box's kind of shipment - but a move (`movingFrom`, the sailing it is on) in
 * this page's words, as moveRefusalWords says them.
 */
export const chipRefusalWords = (err: unknown, jobNumber: string, movingFrom: string | null): string => (movingFrom === null ? apiErrorMessage(err) : moveRefusalWords(err, jobNumber, movingFrom));

/** One sailing to pick, as a row: its name and service, its dates, how full it is. */
function SailingChoice({ sailing, picked, onPick, today }: { sailing: ShipmentSailingItem; picked: boolean; onPick: () => void; today: string }) {
  const near = cutoffWords(sailing.cutoffDate, today);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={picked}
      onClick={onPick}
      className={`flex w-full cursor-pointer flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border px-3 py-2 text-left ${picked ? "border-indigo-500 bg-indigo-50" : "border-slate-200 bg-white hover:border-slate-300"}`}
    >
      <span className="min-w-0">
        <span className="block text-[13px] font-semibold text-slate-900">{sailingTitle(sailing)}</span>
        <span className="block text-[12px] text-slate-500">
          {sailing.serviceLabel} · {containersWords(sailing)}
          {linkNeedsReason(sailing) && <span className="ml-1 font-medium text-amber-700">· {closedWords(sailing)}</span>}
        </span>
      </span>
      <span className="text-[12px] text-slate-700 tabular-nums">
        Cut-off {cutoffText(sailing.cutoffDate, sailing.cutoffTime, formatDate) || "—"}
        {near && <span className={`ml-1 font-medium ${CUTOFF_TONE[cutoffState(sailing.cutoffDate, today, sailing.cutoffTime)]}`}>{near}</span>}
        <span className="mx-1.5 text-slate-300">·</span>
        Departure {formatDate(sailing.departureDate) || "—"}
      </span>
      {sailing.fill && <BoxFillChip fill={sailing.fill} />}
    </button>
  );
}

// A shipment's Co-Loading sailing, in the header of its own page on every tab (Council Outlay
// 14, A1): the sailing it is on, as a link, with its cut-off and how full its box is - or, for a
// shipment Co-Loading is for and that is on none, "Put on a sailing". Moving it on and taking it off
// are here too. The calls are the sailing page's own, so the server holds to the same rules.
// Nothing shows for a shipment Co-Loading is not for; a read that failed is said, in the server's words.
export function ShipmentSailingChip({ shipment, className }: { shipment: ChipShipment; className: string }) {
  const { place, isError, error: readError, link, unlink, move } = useShipmentSailing(shipment.id, shipmentSailingKind(shipment));
  const message = useMessages();
  const today = businessToday();
  // "put": on no sailing, picking one. "move": on one, picking another of its service with the reason. "remove": asked before it is taken off (RemoveFromSailingModal).
  const [dialog, setDialog] = useState<"put" | "move" | "remove" | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Just put on a sailing, and it holds another vessel or date: asked with old and new (Council Outlay 19, K1).
  const [differing, setDiffering] = useState<LinkedDiffers | null>(null);
  // What it counts in the box it is on: that is what a move brings to the other one (ownCargo while that box is not read).
  const { box: boxNow } = useSailingUtilization(dialog === "move" ? (place?.on?.id ?? "") : "");
  const { box: boxThere, isError: boxThereFailed } = useSailingUtilization(dialog === "move" || dialog === "put" ? (picked ?? "") : "");
  useEffect(() => {
    setPicked(null);
    setReason("");
    setError(null);
  }, [dialog]);

  // Not "on no sailing": whether it is on one is not known.
  if (!place && isError) {
    const why = `Its Co-Loading sailing could not be read - ${apiErrorMessage(readError)}.`;
    return (
      <Tooltip title={why}>
        <span className={`${className} !cursor-default !text-amber-700`} role="status" aria-label={why}>
          Co-Loading: not read
        </span>
      </Tooltip>
    );
  }
  if (!place) return null;
  const { on, services, coming } = place;
  if (!on && services.length === 0) return null;

  const busy = link.isPending || unlink.isPending || move.isPending;
  // A shipment moves only within its sailing's service, never onto the sailing it is on.
  const choices = dialog === "move" && on ? coming.filter((c) => c.serviceId === on.serviceId && c.id !== on.id) : coming;
  const close = () => !busy && setDialog(null);
  // Putting it on a sailing closed for cargo asks why (Council Outlay 14, C3).
  const moveTo = dialog === "move" ? choices.find((c) => c.id === picked) : undefined;
  // Put in a box it would overfill: warned with the figures, as Link shipments does.
  const ownCargo = [{ counted: shipment.status !== CANCELLED_STATUS, ...boxCargoOf(shipment) }];
  const putWarning = dialog === "put" ? putFillWords(boxThere, boxThereFailed, choices.find((c) => c.id === picked), movedCargo(ownCargo)) : null;
  const pickedNeedsReason = choices.some((c) => c.id === picked && linkNeedsReason(c));

  const confirm = async () => {
    try {
      const to = choices.find((c) => c.id === picked);
      if (!to) return setError("Pick the sailing.");
      if (dialog === "move" && on) {
        if (!reason.trim()) return setError("Say why the shipment is moved.");
        const result = await move.mutateAsync({ fromSailingId: on.id, toSailingId: to.id, reason: reason.trim() });
        message.success(`${shipment.jobNumber} moved to ${sailingTitle(to)}`);
        // What the roll could not do with it (its dates, the old Master Job): said, to be put right by hand.
        for (const note of result.notes) message.warning(note);
      } else {
        if (linkNeedsReason(to) && !reason.trim()) return setError(`This sailing is ${closedWords(to)}: say why the shipment still goes on it.`);
        const { notes, filled, differs } = await link.mutateAsync({ sailingId: to.id, reason: linkNeedsReason(to) ? reason.trim() : undefined });
        message.success(`${shipment.jobNumber} put on ${sailingTitle(to)}${filledWords(filled)}`);
        for (const note of notes ?? []) message.warning(note);
        if (differs?.length) setDiffering({ sailingId: to.id, sailingName: sailingTitle(to), shipmentIds: differs });
      }
      setDialog(null);
    } catch (err) {
      setError(chipRefusalWords(err, shipment.jobNumber, dialog === "move" && on ? sailingTitle(on) : null));
    }
  };

  const closedHint = "Its service is closed: nothing moves until a manager reopens it.";
  return (
    <>
      {on ? (
        // On a phone its facts wrap inside it: on one line it ran off the screen, the arrow with it (CO31-3414).
        <span className="inline-flex max-w-full items-stretch">
          <Tooltip title={`${on.serviceLabel} · ${on.fill ? fillWords(on.fill) : "box not read"}`}>
            <Link href={sailingHref(on)} className={`${className} !rounded-r-none max-sm:!h-auto max-sm:min-h-8 max-sm:min-w-0 max-sm:!shrink max-sm:flex-wrap max-sm:!justify-start max-sm:gap-y-0 max-sm:py-1`} aria-label={`Co-Loading sailing ${sailingChipWords(on, formatDate)}`}>
              <span className="text-slate-500">Co-Loading</span>
              <span className="min-w-0 text-left font-semibold max-sm:whitespace-normal max-sm:break-words">{sailingTitle(on)}</span>
              {on.cutoffDate && (
                <span className={(!sailingDeparted(on, today) && CUTOFF_TONE[cutoffState(on.cutoffDate, today, on.cutoffTime)]) || "text-slate-500"}>cut-off {cutoffText(on.cutoffDate, on.cutoffTime, formatDate)}</span>
              )}
              {on.docsCutoffDate && <span className="text-slate-500">documents {cutoffText(on.docsCutoffDate, on.docsCutoffTime, formatDate)}</span>}
              {on.fill && on.fill.fullPct !== null && <span className={on.fill.fullPct > 100 ? "font-semibold text-red-600" : "text-slate-500"}>box {on.fill.fullPct}%</span>}
              {stageOf(on) !== "open" && <span className={SAILING_STAGE_TONE[stageOf(on)] === "amber" ? "font-medium text-amber-700" : "text-slate-500"}>{SAILING_STAGE_LABEL[stageOf(on)].toLowerCase()}</span>}
            </Link>
          </Tooltip>
          <Dropdown
            trigger={["click"]}
            placement="bottomRight"
            menu={{
              items: [
                { key: "move", disabled: on.serviceClosed, icon: <SwapOutlined />, label: on.serviceClosed ? <span title={closedHint}>Move to another sailing</span> : "Move to another sailing" },
                { key: "remove", danger: !on.serviceClosed, disabled: on.serviceClosed, icon: <DisconnectOutlined />, label: on.serviceClosed ? <span title={closedHint}>Remove from sailing</span> : "Remove from sailing" },
              ],
              onClick: ({ key }) => setDialog(key === "move" ? "move" : "remove"),
            }}
          >
            <button type="button" className={`${className} !rounded-l-none !border-l-0 !px-2 max-sm:!h-auto`} aria-label="Move or remove from the sailing">
              <DownOutlined className="text-[10px]" />
            </button>
          </Dropdown>
        </span>
      ) : (
        <button type="button" className={className} onClick={() => setDialog("put")}>
          <PlusOutlined />
          Put on a sailing
        </button>
      )}
      {/* Its parties' sanctions screening, where the shipment is put in a box (Test Council S2-Q2). */}
      <ShipmentScreeningMark screening={place.screening} />

      <AppModal
        open={dialog === "put" || dialog === "move"}
        onClose={close}
        size="large"
        title={dialog === "move" && on ? `Move ${shipment.jobNumber} to another sailing` : `Put ${shipment.jobNumber} on a sailing`}
        subtitle={
          dialog === "move" && on
            ? `It leaves ${sailingTitle(on)}, takes the new sailing's vessel and dates, and comes off the old sailing's Master Job. That sailing's history keeps where it went and why.`
            : "The sailings still to come of the services for its Service Name, the soonest first."
        }
        footer={
          <div className="flex justify-end gap-2">
            <Button onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button type="primary" loading={busy} disabled={choices.length === 0} onClick={confirm}>
              {dialog === "move" ? "Move" : "Put on the sailing"}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          {choices.length === 0 ? (
            <p className="m-0 text-[13px] text-slate-700" role="status">
              No {dialog === "move" ? "other " : ""}sailing still to come. Create the next one on the service&apos;s page:{" "}
              {(dialog === "move" && on ? [{ id: on.serviceId, name: on.serviceLabel }] : services).map((s, i) => (
                <span key={s.id}>
                  {i > 0 && ", "}
                  <Link href={`/co-loading/${s.id}`} className={LINK}>
                    {s.name}
                  </Link>
                </span>
              ))}
              .
            </p>
          ) : (
            <div role="radiogroup" aria-label="Sailing" className="flex flex-col gap-2">
              {choices.map((c) => (
                <SailingChoice
                  key={c.id}
                  sailing={c}
                  today={today}
                  picked={picked === c.id}
                  onPick={() => {
                    setPicked(c.id);
                    setError(null);
                  }}
                />
              ))}
            </div>
          )}
          <MoveFillNote {...moveFillWords(boxThere, boxThereFailed, moveTo, movedCargo(boxNow ? boxNow.rows.filter((r) => r.shipmentId === shipment.id) : ownCargo))} />
          <MoveFillNote warning={putWarning} after={null} />
          {(dialog === "move" || (dialog === "put" && pickedNeedsReason)) && choices.length > 0 && (
            <label className="flex flex-col gap-1.5">
              <span className={LABEL_TEXT}>Why</span>
              <Input.TextArea
                aria-label={dialog === "move" ? "Why the shipment is moved" : "Why the shipment still goes on this sailing"}
                rows={2}
                maxLength={300}
                placeholder={dialog === "move" ? "e.g. Box full, rolled to the next week" : "e.g. Carrier accepted late cargo"}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setError(null);
                }}
              />
            </label>
          )}
          {choices.length > 0 && <p className={`${HINT} m-0`}>A box past its cut-off or over its limit still takes the shipment: the marks say so, and you decide.</p>}
          {error && (
            <p className="m-0 text-[13px] text-red-600" role="alert">
              {error}
            </p>
          )}
        </div>
      </AppModal>

      <LinkedDiffersModal linked={differing} onClose={() => setDiffering(null)} />

      {/* Off an Open sailing with one click; off one closed for cargo or gone only with the reason (Owl Council 2, C11). */}
      <RemoveFromSailingModal
        open={dialog === "remove"}
        onClose={close}
        sailing={on}
        shipmentIds={[shipment.id]}
        what={shipment.jobNumber}
        removing={unlink.isPending}
        onRemove={async (why, leaveMasterJob) => {
          if (!on) return;
          // With the dialog's tick, off the sailing's Master Job too (Test Council S1-01, S2-06).
          const answer = await unlink.mutateAsync({ sailingId: on.id, reason: why, leaveMasterJob });
          message.success(`${shipment.jobNumber} taken off ${sailingTitle(on)}${answer.leftMasterJob ? " and its Master Job" : ""}`);
          for (const note of answer.notes ?? []) message.warning(note);
        }}
      />
    </>
  );
}
