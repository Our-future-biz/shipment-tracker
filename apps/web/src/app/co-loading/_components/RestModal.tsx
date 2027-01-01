"use client";

import { useEffect, useState } from "react";
import { Button, Input, Radio, Select } from "antd";
import { AppModal } from "@/components/AppModal";
import { useCoLoadingSailings, type CoLoadingSailing } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { businessDateTime, businessToday, formatDate } from "@/lib/date";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { REST_CHOICES, REST_NOTE_MAX, restMissing, type RestDecision } from "../_lib/rest";
import { sailingsInOrder, sailingTitle } from "../_lib/sailings";

interface RestModalProps {
  onClose: () => void;
  sailing: CoLoadingSailing;
  /** The shipment loaded in part and its rest; null while the dialog is closed. */
  shipment: { id: string; jobNumber: string; rest: interfaces.RestOfShipment } | null;
  saving: boolean;
  /** `decision` "" takes the word back: the rest is open again. */
  onSay: (said: { decision: RestDecision | ""; toSailingId?: string; note?: string; seenAt: string | null }) => Promise<void>;
}

// Where the rest of a shipment loaded in part went (Council Outlay 19, W4): on another sailing of the service, sent another
// way, or not coming. It closes the sailing's open item and is kept in its history; no weight, volume or amount is moved by it.
export function RestModal({ onClose, sailing, shipment, saving, onSay }: RestModalProps) {
  const { sailings, isLoading, isError, error: sailingsError, refetch } = useCoLoadingSailings(shipment ? sailing.serviceId : "");
  const coming = sailingsInOrder(sailings, businessToday()).coming.filter((s) => s.id !== sailing.id);
  const [decision, setDecision] = useState<RestDecision | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  // What the page showed when the dialog opened: said since by a colleague, the save is refused.
  const [opened, setOpened] = useState<interfaces.RestOfShipment | null>(null);
  const id = shipment?.id;
  useEffect(() => {
    const rest = shipment?.rest ?? null;
    setOpened(rest);
    setDecision(rest?.decision ?? null);
    setTo(rest?.sailing?.id ?? null);
    setNote(rest?.note ?? "");
    setError(null);
    // Only another shipment, or opening again, starts it anew.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const send = async (said: Parameters<RestModalProps["onSay"]>[0]) => {
    try {
      await onSay(said);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  };
  const save = () => {
    const missing = restMissing({ decision, to, note });
    if (missing) return setError(missing);
    void send({ decision: decision!, ...(decision === "sailing" ? { toSailingId: to! } : {}), note: note.trim(), seenAt: opened?.at ?? null });
  };
  const colli = (opened?.colli ?? 0).toLocaleString("en-US");
  // The sailing said before may have left since: it stays to be read, among those still to come.
  const named = opened?.sailing && !coming.some((s) => s.id === opened.sailing!.id) ? [{ value: opened.sailing.id, label: opened.sailing.name }] : [];
  return (
    <AppModal
      open={shipment !== null}
      onClose={saving ? () => undefined : onClose}
      title={`Where did the other ${colli} colli go?`}
      subtitle={`${shipment?.jobNumber ?? ""} was loaded in part on ${sailingTitle(sailing)}`}
      footer={
        <div className="flex justify-end gap-2">
          {opened?.decision && (
            <Button type="text" className="mr-auto" disabled={saving} onClick={() => void send({ decision: "", seenAt: opened.at })}>
              Open again
            </Button>
          )}
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="primary" loading={saving} onClick={save}>
            Save
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <Radio.Group
          aria-label="Where the rest went"
          className="!flex !flex-col !gap-2"
          value={decision}
          options={REST_CHOICES.map((c) => ({ ...c }))}
          onChange={(e) => {
            setDecision(e.target.value as RestDecision);
            setError(null);
          }}
        />
        {decision === "sailing" && (
          <label className="flex flex-col gap-1.5">
            <span className={LABEL_TEXT}>Sailing</span>
            <Select
              aria-label="The sailing the rest goes on"
              placeholder="Pick a sailing"
              loading={isLoading}
              value={to}
              onChange={(value) => {
                setTo(value);
                setError(null);
              }}
              options={[...named, ...coming.map((s) => ({ value: s.id, label: `${sailingTitle(s)}${s.departureDate ? ` · leaves ${formatDate(s.departureDate)}` : ""}` }))]}
            />
            {isError && sailings.length === 0 ? (
              <span className="text-[12px] text-red-600" role="alert">
                The service&apos;s sailings could not be read - {apiErrorMessage(sailingsError)}.{" "}
                <Button size="small" onClick={() => void refetch()}>
                  Try again
                </Button>
              </span>
            ) : (
              <span className={HINT}>{!isLoading && coming.length === 0 ? "This service has no other sailing still to come: create the next one on its page first." : "That sailing names it as still to come. Put its room aside yourself: it is in no figure there."}</span>
            )}
          </label>
        )}
        <label className="flex flex-col gap-1.5">
          <span className={LABEL_TEXT}>{decision === "other_way" ? "How it was sent" : "Note (optional)"}</span>
          <Input.TextArea
            aria-label="Note on the rest"
            rows={2}
            maxLength={REST_NOTE_MAX}
            placeholder={decision === "other_way" ? "e.g. By air from Hamburg on 12.01." : undefined}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setError(null);
            }}
          />
        </label>
        <p className={`${HINT} m-0`}>
          The shipment&apos;s weight, volume and amounts stay whole on this sailing.
          {opened?.at ? ` Said by ${opened.byName || "somebody"} on ${businessDateTime(opened.at)}.` : ""}
        </p>
        {error && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}
