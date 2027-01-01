"use client";

import { useEffect, useState } from "react";
import { Button } from "antd";
import { AppModal } from "@/components/AppModal";
import { ChangeCells } from "@/components/coLoading/SailingFactsTable";
import type { MasterJobChange, useSailingMasterJob } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { HINT, TH } from "@/styles/ui";
import { closingHourCleared } from "../_lib/shipmentFacts";

/** What the sailing would change on its Master Job: each field as it is there now, and as it would be. */
export function MasterJobChanges({ changes }: { changes: readonly MasterJobChange[] }) {
  return (
    <table className="w-full border-collapse">
      <thead>
        <tr>
          <th className={TH}>Field</th>
          <th className={TH}>Now on the Master Job</th>
          <th className={TH}>Becomes</th>
        </tr>
      </thead>
      <tbody>
        {changes.map((c) => (
          <tr key={c.field}>
            <ChangeCells change={c} />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * "Change the Master Job too?": asked from its Master Job card while the two differ (after an edit of the sailing, "The sailing moved" asks). Shows
 * what the Master Job holds and what the sailing gives; nothing is written until it is confirmed. The Master Job writes it
 * onto its shipments, by its own rules.
 */
export function SailingMasterJobFactsModal({ open, onClose, sailingName, sailingMasterJob }: { open: boolean; onClose: () => void; sailingName: string; sailingMasterJob: ReturnType<typeof useSailingMasterJob> }) {
  const { data, copyFacts } = sailingMasterJob;
  const message = useMessages();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [open]);
  const masterJob = data?.masterJob;
  const changes = masterJob?.changes ?? [];
  const hourCleared = closingHourCleared(changes, masterJob?.closingTime);
  // Unlinked or deleted by a colleague while this asks: said, and closed for good, so it does not come back by itself with the next Master Job.
  const gone = open && !!data && !masterJob;
  useEffect(() => {
    if (!gone) return;
    message.error("The Master Job is no longer on this sailing: a colleague unlinked or deleted it meanwhile. It was not changed.");
    onClose();
    // Only its going sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone]);

  const handleCopy = async () => {
    if (!masterJob) return;
    try {
      await copyFacts.mutateAsync(changes);
      message.success(`${masterJob.mczNumber} and its shipments changed to sailing ${sailingName}`);
      onClose();
    } catch (err) {
      // In the server's words; the hook reads the differences again.
      setError(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open && !!masterJob}
      onClose={onClose}
      closable={!copyFacts.isPending}
      title={`Change ${masterJob?.mczNumber ?? "the Master Job"} and its shipments too?`}
      subtitle={`The sailing ${sailingName} differs from its Master Job.`}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={copyFacts.isPending}>
            Leave them as they are
          </Button>
          <Button type="primary" loading={copyFacts.isPending} disabled={changes.length === 0} onClick={() => void handleCopy()}>
            Change them
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {changes.length === 0 ? (
          <p className="m-0 text-[13px] text-slate-700" role="status">
            The Master Job has what this sailing gives.
          </p>
        ) : (
          <MasterJobChanges changes={changes} />
        )}
        {hourCleared && (
          <p className="m-0 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
            {hourCleared}
          </p>
        )}
        <p className={`${HINT} m-0`}>
          The Master Job writes these onto its shipments.
          {changes.some((c) => c.field === "vessel" || c.field === "voyage" || c.field === "estimatedDeparture") && " One marked Short-shipped keeps its own vessel, voyage and ETD."} The ports and the HUB are never changed from here.
          {changes.some((c) => c.field === "estimatedDeparture") && " Its ETA stays as it is: correct it on the Master Job once the carrier gives a new one."}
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
