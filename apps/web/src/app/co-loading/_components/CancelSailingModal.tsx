"use client";

import { useEffect, useState } from "react";
import { Button, Checkbox, Input, Radio, Select } from "antd";
import { AppModal } from "@/components/AppModal";
import { MoveFillNote } from "@/components/coLoading/MoveFillNote";
import { useCoLoadingSailings, useSailingCancel, useSailingUtilization, type CoLoadingSailing } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessToday, formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { containersWords, fillWords, movedCargo, moveFillWords, type BoxUtilization } from "../_lib/boxUtilization";
import { CANCEL_REASON_MAX, cancelDoneWords, cancelMissing } from "../_lib/cancelSailing";
import { lateWords, nextSailingAfter, sailingsInOrder, sailingTitle } from "../_lib/sailings";

interface CancelSailingModalProps {
  open: boolean;
  onClose: () => void;
  sailing: CoLoadingSailing;
  /** The sailing's box as the page has it; null while it is not read. */
  box: BoxUtilization | null;
}

// "Cancel sailing" (Council Outlay 19, K14), for managers and admins before it has left: all its shipments go to one other
// sailing of the service, or to the waiting list, with one reason. The sailing stays in the record as Cancelled, off the
// board, the schedule and the quotes, and its customers stand under Customers to tell.
export function CancelSailingModal({ open, onClose, sailing, box }: CancelSailingModalProps) {
  const { sailings, isLoading, isError, error: sailingsError, refetch } = useCoLoadingSailings(open ? sailing.serviceId : "");
  const today = businessToday();
  const others = sailingsInOrder(sailings, today).coming.filter((s) => s.id !== sailing.id);
  const [where, setWhere] = useState<"sailing" | "waiting">("sailing");
  // Until another one is picked: the next sailing of the service.
  const [picked, setPicked] = useState<string | null>(null);
  const to = picked ?? nextSailingAfter(sailing, sailings, today)?.id ?? null;
  const [reason, setReason] = useState("");
  const [copyFacts, setCopyFacts] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const cancel = useSailingCancel(sailing.id);
  const message = useMessages();
  useEffect(() => {
    if (!open) return;
    setWhere("sailing");
    setPicked(null);
    setReason("");
    setCopyFacts(true);
    setError(null);
  }, [open]);
  const rows = (box?.rows ?? []).filter((r) => r.counted);
  const empty = box !== null && box.rows.length === 0;
  const moves = where === "sailing" && !empty;
  const target = open && moves ? others.find((s) => s.id === to) : undefined;
  const { box: targetBox, isError: targetFailed } = useSailingUtilization(target?.id ?? "");
  const late = target ? lateWords(target, today) : "";
  const name = sailingTitle(sailing);

  const save = async () => {
    const missing = cancelMissing({ moves, to: target?.id ?? null, reason });
    if (missing) return setError(missing);
    try {
      const done = await cancel.mutateAsync({ reason: reason.trim(), toSailingId: target?.id ?? null, copyFacts });
      message.success(cancelDoneWords(name, done, target ? sailingTitle(target) : ""));
      for (const note of done.notes) message.warning(note);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open}
      onClose={cancel.isPending ? () => undefined : onClose}
      title={`Cancel sailing ${name}`}
      subtitle="It stays in the record as Cancelled, off the board, the schedule and the quotes. This cannot be taken back."
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={cancel.isPending}>
            Keep the sailing
          </Button>
          <Button danger type="primary" loading={cancel.isPending} onClick={() => void save()}>
            Cancel the sailing
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {empty ? (
          <p className="m-0 text-[13px] text-slate-700">No shipment is on it.</p>
        ) : (
          <>
            <div className="flex flex-col gap-1.5">
              <span className={LABEL_TEXT}>{box ? `Its ${rows.length === 1 ? "1 shipment goes" : `${rows.length} shipments go`}` : "Its shipments go"}</span>
              <Radio.Group
                aria-label="Where its shipments go"
                value={where}
                options={[
                  { value: "sailing", label: "To another sailing" },
                  { value: "waiting", label: "To the waiting list" },
                ]}
                onChange={(e) => {
                  setWhere(e.target.value as "sailing" | "waiting");
                  setError(null);
                }}
              />
            </div>
            {where === "sailing" && (
              <>
                <label className="flex flex-col gap-1.5">
                  <span className={LABEL_TEXT}>Sailing</span>
                  <Select
                    aria-label="The sailing its shipments go to"
                    placeholder="Pick a sailing"
                    loading={isLoading}
                    value={to}
                    onChange={(value) => {
                      setPicked(value);
                      setError(null);
                    }}
                    options={others.map((s) => ({ value: s.id, label: `${sailingTitle(s)}${s.departureDate ? ` · leaves ${formatDate(s.departureDate)}` : ""}${lateWords(s, today) ? ` · ${lateWords(s, today)}` : ""} · ${containersWords(s)}${s.fill ? ` · ${fillWords(s.fill)}` : ""}` }))}
                  />
                  {isError && sailings.length === 0 ? (
                    <span className="text-[12px] text-red-600" role="alert">
                      The service&apos;s sailings could not be read - {apiErrorMessage(sailingsError)}.{" "}
                      <Button size="small" onClick={() => void refetch()}>
                        Try again
                      </Button>
                    </span>
                  ) : (
                    !isLoading && others.length === 0 && <span className="text-[12px] text-amber-700">This service has no other sailing still to come: create the next one first, or send them to the waiting list.</span>
                  )}
                </label>
                {target && late && (
                  <p className="m-0 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
                    {sailingTitle(target)}: {late}. They can still be moved to it.
                  </p>
                )}
                <MoveFillNote {...moveFillWords(targetBox, targetFailed, target, movedCargo(rows))} />
                <Checkbox checked={copyFacts} onChange={(e) => setCopyFacts(e.target.checked)}>
                  Write the new sailing&apos;s vessel, voyage, departure, cut-off and ETA to the shipments
                </Checkbox>
              </>
            )}
            <p className={`${HINT} m-0`}>
              They are taken off this sailing&apos;s Master Job. Their Person in Charge and Sales Person are told in each shipment&apos;s chat; the customers then stand under Customers to tell.
            </p>
          </>
        )}
        <label className="flex flex-col gap-1.5">
          <span className={LABEL_TEXT}>Why</span>
          <Input.TextArea
            aria-label="Why the sailing is cancelled"
            rows={2}
            maxLength={CANCEL_REASON_MAX}
            placeholder="e.g. Blank sailing announced by the carrier"
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setError(null);
            }}
          />
        </label>
        {error && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}
