"use client";

import { useEffect, useState } from "react";
import { Button, Spin } from "antd";
import { AppModal } from "@/components/AppModal";
import { useSailingShipmentFacts } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { copyResultWords } from "@/lib/sailingFacts";
import { useMessages } from "@/lib/toast";
import { HINT } from "@/styles/ui";
import { SailingFactsTable } from "./SailingFactsTable";

/** The shipments just put on a sailing that hold another vessel or date than it, and the sailing. */
export interface LinkedDiffers {
  sailingId: string;
  sailingName: string;
  shipmentIds: string[];
}

/**
 * Asked after a link (Council Outlay 19, K1, D1): what a shipment had empty was filled in with the sailing's vessel and dates;
 * what already held another value was left as it is, and is shown here beside the sailing's - to be replaced, or not.
 */
export function LinkedDiffersModal({ linked, onClose }: { linked: LinkedDiffers | null; onClose: () => void }) {
  const { facts, isLoading, isError, error: readError, refetch, copy } = useSailingShipmentFacts(linked?.sailingId ?? "", !!linked);
  const message = useMessages();
  const [unticked, setUnticked] = useState<string[]>([]);
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    setUnticked([]);
    setSaid(null);
  }, [linked]);
  const rows = facts.filter((f) => linked?.shipmentIds.includes(f.shipmentId) && !f.skipped && f.changes.length > 0);
  const ticked = rows.map((f) => f.shipmentId).filter((id) => !unticked.includes(id));

  const replace = async () => {
    try {
      const result = await copy.mutateAsync(ticked);
      if (result.refused.length > 0) return setSaid(copyResultWords(result));
      if (result.copied > 0) message.success(copyResultWords(result));
      else message.warning(copyResultWords(result));
      onClose();
    } catch (err) {
      setSaid(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={!!linked}
      onClose={copy.isPending ? () => undefined : onClose}
      size="large"
      title={`Replace what ${linked?.shipmentIds.length === 1 ? "the shipment already holds" : "these shipments already hold"}?`}
      subtitle={`Another vessel or date than ${linked?.sailingName ?? "the sailing"}'s is on ${linked?.shipmentIds.length === 1 ? "it" : "them"}. Nothing was written over.`}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={copy.isPending}>
            {rows.length === 0 ? "Close" : "Leave as it is"}
          </Button>
          <Button type="primary" loading={copy.isPending} disabled={ticked.length === 0} onClick={() => void replace()}>
            {ticked.length > 1 ? `Replace on ${ticked.length} shipments` : "Replace"}
          </Button>
        </div>
      }
    >
      {isLoading ? (
        <div className="flex justify-center p-6">
          <Spin />
        </div>
      ) : isError ? (
        <p className="m-0 flex flex-wrap items-center gap-2 text-[13px] text-red-600" role="alert">
          What the shipments hold could not be read - {apiErrorMessage(readError)}.
          <Button size="small" onClick={() => void refetch()}>
            Try again
          </Button>
        </p>
      ) : rows.length === 0 ? (
        <p className="m-0 text-[13px] text-slate-700" role="status">
          Nothing differs any more.
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          <SailingFactsTable facts={rows} ticked={ticked} onTick={(ids) => setUnticked(rows.map((f) => f.shipmentId).filter((id) => !ids.includes(id)))} />
          <p className={`${HINT} m-0`}>A value in amber is on the shipment now and would be replaced.</p>
        </div>
      )}
      {said && (
        <p className="m-0 mt-3 text-[13px] text-amber-800" role="alert">
          {said}
        </p>
      )}
    </AppModal>
  );
}
