"use client";

import { useEffect, useState } from "react";
import { Button, Select } from "antd";
import { AppModal } from "@/components/AppModal";
import { useSailingShipmentStatus } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { HINT } from "@/styles/ui";
import { statusWords } from "../_lib/shipmentFacts";
import { boxStatusOptions } from "../_lib/statuses";

/** "Set status" of the ticked shipments (Council Outlay 19, K2): one status picked by a person. Each keeps its own rules; what refuses is named and stays to be read. */
export function SetStatusModal({ open, onClose, sailingId, direction, shipmentIds, onDone }: { open: boolean; onClose: () => void; sailingId: string; direction: string; shipmentIds: string[]; onDone: () => void }) {
  const set = useSailingShipmentStatus(sailingId);
  const message = useMessages();
  const [status, setStatus] = useState<string | null>(null);
  const [said, setSaid] = useState<string[]>([]);
  useEffect(() => {
    if (!open) return;
    setStatus(null);
    setSaid([]);
  }, [open]);
  const save = async () => {
    if (!status) return;
    try {
      const result = await set.mutateAsync({ shipmentIds, status });
      const words = statusWords(result, boxStatusOptions(direction).find((o) => o.value === status)?.label ?? status);
      if (words.refused.length > 0) return setSaid([words.done, ...words.refused]);
      message.success(words.done);
      onDone();
      onClose();
    } catch (err) {
      setSaid([apiErrorMessage(err)]);
    }
  };
  return (
    <AppModal
      open={open}
      onClose={onClose}
      closable={!set.isPending}
      title={`Set the status of ${shipmentIds.length === 1 ? "1 shipment" : `${shipmentIds.length} shipments`}`}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={set.isPending}>
            Close
          </Button>
          <Button type="primary" loading={set.isPending} disabled={!status || shipmentIds.length === 0} onClick={() => void save()}>
            Set status
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-2">
        <Select aria-label="Shipment Status" className="w-full" placeholder="Pick the status" value={status} onChange={setStatus} options={boxStatusOptions(direction)} />
        <p className={`${HINT} m-0`}>Each shipment keeps its own rules: one that cannot take it is named, and the others are set. A shipment is cancelled on its own page.</p>
        {said.length > 0 && (
          <ul className="m-0 list-none p-0 text-[13px] text-amber-800" role="alert">
            {said.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
      </div>
    </AppModal>
  );
}
