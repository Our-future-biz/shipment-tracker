"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "antd";
import { AppModal } from "@/components/AppModal";
import { SailingFactsTable } from "@/components/coLoading/SailingFactsTable";
import type { SailingShipmentFacts } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { HINT, REF } from "@/styles/ui";
import { changeWords, copyResultWords, toCopyOf } from "../_lib/shipmentFacts";

// "Copy to linked shipments" (Council Outlay 14, A3): the sailing's vessel, voyage, departure (as
// ETD), cut-off (as Closing Date) and the ETA worked out written to its shipments by hand, after seeing what each holds
// now and what it would get. Only the shipments that differ are listed to tick; one in a master job,
// a cancelled one and one that has departed are named and left alone. Each shipment is saved by its
// own rules: one that refuses is said, with why, and the others are still written.
export function CopyToShipmentsModal({
  open,
  onClose,
  sailingName,
  facts,
  onCopy,
  copying,
}: {
  open: boolean;
  onClose: () => void;
  sailingName: string;
  facts: SailingShipmentFacts[];
  onCopy: (shipmentIds: string[]) => Promise<{ copied: number; refused: { jobNumber: string; reason: string }[] }>;
  copying: boolean;
}) {
  const toChange = useMemo(() => toCopyOf(facts), [facts]);
  const skipped = facts.filter((f) => f.skipped && f.changes.length > 0);
  const [ticked, setTicked] = useState<string[]>([]);
  const [said, setSaid] = useState<{ text: string; tone: "red" | "amber" } | null>(null);
  // Every shipment that differs starts ticked: the usual case is "all of them".
  useEffect(() => {
    if (!open) return;
    setTicked(toChange.map((f) => f.shipmentId));
    setSaid(null);
    // Only opening sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const picked = toChange.filter((f) => ticked.includes(f.shipmentId));

  const handleCopy = async () => {
    try {
      const result = await onCopy(picked.map((f) => f.shipmentId));
      // All written: the dialog closes on the caller's word. A refusal stays to be read.
      if (result.refused.length === 0) onClose();
      else setSaid({ text: copyResultWords(result), tone: "amber" });
    } catch (err) {
      setSaid({ text: apiErrorMessage(err), tone: "red" });
    }
  };

  return (
    <AppModal
      open={open}
      onClose={copying ? () => undefined : onClose}
      size="large"
      title={`Copy ${sailingName} to its shipments`}
      subtitle="The vessel, the voyage, the departure as ETD, the cut-off as Closing Date and the ETA worked out from the days at sea. Nothing is written until you press Copy."
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={copying}>
            Close
          </Button>
          <Button type="primary" loading={copying} disabled={picked.length === 0} onClick={handleCopy}>
            {picked.length === 0 ? "Copy" : `Copy to ${picked.length === 1 ? "1 shipment" : `${picked.length} shipments`}`}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {toChange.length === 0 ? (
          <p className="m-0 text-[13px] text-slate-700" role="status">
            {skipped.length > 0 ? "Nothing to copy: the shipments that differ from this sailing are left alone, as below." : "Every shipment already has what this sailing gives."} A week is not copied as a vessel, and a date the sailing does not have is not copied either.
          </p>
        ) : (
          <SailingFactsTable facts={toChange} ticked={ticked} onTick={setTicked} />
        )}
        {toChange.some((f) => f.changes.some((c) => c.old)) && <p className={`${HINT} m-0`}>A value in amber is on the shipment now and would be replaced.</p>}
        {skipped.length > 0 && (
          <div className={HINT}>
            Left alone though they differ:
            <ul className="m-0 list-none p-0">
              {skipped.map((f) => (
                <li key={f.shipmentId}>
                  <span className={REF}>{f.jobNumber}</span> ({f.skipped!.replace(/\.$/, "").toLowerCase()}) — {changeWords(f.changes).join(" · ")}
                </li>
              ))}
            </ul>
            {skipped.some((f) => f.fromMasterJob) && "Change the Master Job to change those in it: on this sailing's own, with “Update from the sailing” on the Master Job card."}
          </div>
        )}
        {said && (
          <p className={`m-0 text-[13px] ${said.tone === "red" ? "text-red-600" : "text-amber-800"}`} role="alert">
            {said.text}
          </p>
        )}
      </div>
    </AppModal>
  );
}
