"use client";

import { Button } from "antd";
import { useSailingStage } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { SAILING_STAGE_LABEL } from "../_lib/sailings";

/**
 * A stage others have reported already (Council Outlay 19, K3): Arrived, as the Master Job holds the arrival day; Devanned, as
 * our warehouse stripped the box. Offered with why, in the server's words; a person sets it, never the app.
 */
export function SailingStageOffer({ sailingId, offer }: { sailingId: string; offer: { stage: "arrived" | "devanned"; why: string } }) {
  const set = useSailingStage(sailingId);
  const message = useMessages();
  const label = SAILING_STAGE_LABEL[offer.stage];
  const confirm = async () => {
    try {
      await set.mutateAsync({ stage: offer.stage });
      message.success(`Stage set to ${label}`);
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };
  return (
    <p role="status" className="m-0 mt-2.5 flex flex-wrap items-center gap-2 text-[13px] text-slate-700">
      {offer.why}
      <Button size="small" type="primary" loading={set.isPending} onClick={() => void confirm()}>
        Set to {label}
      </Button>
    </p>
  );
}
