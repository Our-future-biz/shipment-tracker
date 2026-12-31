"use client";

import { useEffect, useState } from "react";
import { Button, Checkbox, Input, Select } from "antd";
import { WarningOutlined } from "@ant-design/icons";
import { AppModal } from "@/components/AppModal";
import { MoveFillNote } from "@/components/coLoading/MoveFillNote";
import { useCoLoadingSailings, useSailingUtilization, type CoLoadingSailing, type RollOptions } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessToday, formatDate } from "@/lib/date";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { containersWords, fillWords, moveFillWords, type AddedCargo } from "../_lib/boxUtilization";
import { lateWords, sailingsInOrder, sailingTitle } from "../_lib/sailings";

interface MoveShipmentModalProps {
  open: boolean;
  onClose: () => void;
  /** The sailing the shipment is on now. */
  sailing: CoLoadingSailing;
  /** The shipment to move; null while none is picked. */
  shipment: { id: string; jobNumber: string } | null;
  /** Several shipments moved together with the one reason: how many. Then `shipment` is not needed. */
  several?: number;
  /** Those of them that left the sailing while the dialog was open, in words: once none is left, nothing can be moved. */
  leftMeanwhile?: string | null;
  /** What they bring to the box they are moved to. */
  cargo: AddedCargo;
  /** The sailing picked on opening: the next one, for "Roll to next sailing". */
  initialTo?: string | null;
  /** `options`: what the move takes with it (Owl Council 2, L4), ticked by default. */
  onMove: (toSailingId: string, reason: string, options: RollOptions) => Promise<void>;
  moving: boolean;
}

// "Move to another sailing": cargo left behind goes to another sailing of the same service, with
// the reason typed. This sailing's "Taken off" list keeps where it went and why. A move by itself
// changes only the box: two ticks, on by default, also write the new sailing's vessel and dates to
// the shipment and take it off this sailing's Master Job (Owl Council 2, L4) - else the customer's
// tracking link keeps showing the old sailing. Since Test Council S1-03 the first writes the ETA too
// and leaves no old vessel under a week-named sailing, and the second takes the old box's container,
// Master B/L, booking and dates off it - its departure too, for a shipment that did not sail in the
// box (Review R1-M1). Taking it off the Master Job is its Person in Charge's, Holiday Cover's or a
// manager's to ask for (S1-04): the server refuses the move otherwise, naming the shipments. The new
// sailing's facts are written through each shipment's own rules: one the person may not change is
// moved and named (Review R1-m9). Its Person in Charge and Sales Person are told in its chat either way.
export function MoveShipmentModal({ open, onClose, sailing, shipment, several, leftMeanwhile = null, cargo, initialTo, onMove, moving }: MoveShipmentModalProps) {
  const { sailings, isLoading, isError, error: sailingsError, refetch } = useCoLoadingSailings(sailing.serviceId);
  // The list holds this sailing itself once read: empty, it was not read, and "no other sailing" would be a guess.
  const unread = isError && sailings.length === 0;
  const noneLeft = !!leftMeanwhile && several === 0;
  // Cargo is rolled forward, never onto a sailing that has left: only those still to come are offered, the soonest first (Council Outlay 14, A2).
  const today = businessToday();
  const others = sailingsInOrder(sailings, today).coming.filter((s) => s.id !== sailing.id);
  const [to, setTo] = useState<string | null>(null);
  const target = open ? others.find((s) => s.id === to) : undefined;
  const { box: targetBox, isError: targetFailed } = useSailingUtilization(target?.id ?? "");
  const late = target ? lateWords(target, today) : "";
  const [reason, setReason] = useState("");
  const [options, setOptions] = useState<RollOptions>({ copyFacts: true, leaveMasterJob: true });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setTo(initialTo ?? null);
    setReason("");
    setOptions({ copyFacts: true, leaveMasterJob: true });
    setError(null);
    // Only opening sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleMove = async () => {
    if (!to || !others.some((s) => s.id === to)) return setError("Pick the sailing to move it to.");
    if (!reason.trim()) return setError(several && several > 1 ? "Say why the shipments are moved." : "Say why the shipment is moved.");
    try {
      await onMove(to, reason.trim(), options);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open}
      onClose={moving ? () => undefined : onClose}
      title={several ? `Move ${several === 1 ? "1 shipment" : `${several} shipments`} to another sailing` : shipment ? `Move ${shipment.jobNumber} to another sailing` : "Move to another sailing"}
      subtitle={`${several && several > 1 ? "They leave" : "It leaves"} ${sailingTitle(sailing)}. Its history here keeps where ${several && several > 1 ? "they" : "it"} went and why.`}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={moving}>
            Cancel
          </Button>
          <Button type="primary" loading={moving} disabled={others.length === 0 || noneLeft} onClick={handleMove}>
            Move
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {leftMeanwhile && (
          <p className="m-0 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
            {leftMeanwhile}
          </p>
        )}
        {unread ? (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            The service&apos;s sailings could not be read - {apiErrorMessage(sailingsError)}.{" "}
            <Button size="small" onClick={() => void refetch()}>
              Try again
            </Button>
          </p>
        ) : !isLoading && others.length === 0 ? (
          <p className="m-0 text-[13px] text-slate-700" role="status">
            This service has no other sailing still to come. Create the next sailing on the service&apos;s page first.
          </p>
        ) : (
          <>
            <label className="flex flex-col gap-1.5">
              <span className={LABEL_TEXT}>Move to</span>
              <Select
                aria-label="Sailing to move the shipment to"
                placeholder="Pick a sailing"
                loading={isLoading}
                value={to}
                onChange={(value) => {
                  setTo(value);
                  setError(null);
                }}
                options={others.map((s) => ({ value: s.id, label: `${sailingTitle(s)}${s.departureDate ? ` · leaves ${formatDate(s.departureDate)}` : ""}${lateWords(s, today) ? ` · ${lateWords(s, today)}` : ""} · ${containersWords(s)}${s.fill ? ` · ${fillWords(s.fill)}` : ""}` }))}
              />
              <span className={HINT}>The other sailings of this service still to come, the soonest first, each with how full it is.</span>
            </label>
            {target && late && (
              <p className="m-0 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
                <WarningOutlined className="mt-0.5" />
                <span>
                  {sailingTitle(target)}: {late}. You can still move {several && several > 1 ? "them" : "it"}.
                </span>
              </p>
            )}
            <MoveFillNote {...moveFillWords(targetBox, targetFailed, target, cargo)} />
            <label className="flex flex-col gap-1.5">
              <span className={LABEL_TEXT}>Why</span>
              <Input.TextArea
                aria-label="Why the shipment is moved"
                rows={2}
                maxLength={300}
                placeholder="e.g. Box full, rolled to the next week"
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setError(null);
                }}
              />
            </label>
            <div className="flex flex-col gap-1.5">
              <Checkbox checked={options.copyFacts} onChange={(e) => setOptions((o) => ({ ...o, copyFacts: e.target.checked }))}>
                Write the new sailing&apos;s vessel, voyage, departure, cut-off and ETA to {several && several > 1 ? "the shipments" : "the shipment"}
              </Checkbox>
              <Checkbox checked={options.leaveMasterJob} onChange={(e) => setOptions((o) => ({ ...o, leaveMasterJob: e.target.checked }))}>
                Take {several && several > 1 ? "them" : "it"} off this sailing&apos;s Master Job, if {several && several > 1 ? "they are" : "it is"} on it, with the old box&apos;s container, Master B/L, booking and dates - and its departure (ATD), as {several && several > 1 ? "they" : "it"} did not sail in it
              </Checkbox>
              <span className={HINT}>
                Without these the shipment keeps the old vessel and dates, and the customer&apos;s tracking link keeps showing them. A sailing named by its week gives no vessel yet: the old one is taken off. Off a sailing that has left, the day it left is taken back as the ATD. Only its Handled By, its Holiday Cover or a manager takes a shipment off the Master Job; the new vessel and dates are written where you may change the shipment, and one you may not is moved and named. Its Person in Charge and Sales Person are told in its chat what changed and what to check; the customer is told by you.
              </span>
            </div>
          </>
        )}
        {error && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}
