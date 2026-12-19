"use client";

import { ConfirmModal } from "@/components/ConfirmModal";
import { useAuth } from "@/lib/auth/AuthContext";
import { TruckingTextModal } from "../../_components/TruckingTextModal";
import type { TariffVersionSummary } from "@/hooks/useTrucking";
import { rejectsAnother, versionLabel, type TariffSide } from "../../_lib/tariffs";

interface TariffDiscardDialogProps {
  /** The draft to throw away; null = closed. */
  version: Pick<TariffVersionSummary, "versionNo" | "createdBy" | "createdByUserId"> | null;
  side: TariffSide | undefined;
  loading: boolean;
  onClose: () => void;
  /** Reports its own error and rejects, so the reason typed stays. */
  onDiscard: (reason?: string) => Promise<void>;
}

// A draft thrown away: one's own (or a sell draft) after a question, another manager's buy prices with a reason the
// uploader is told (Council Outlay 16, D26).
export const TariffDiscardDialog = ({ version, side, loading, onClose, onDiscard }: TariffDiscardDialogProps) => {
  const { user } = useAuth();
  if (!version) return null;
  if (rejectsAnother(version, side, user?.id)) {
    return (
      <TruckingTextModal
        title={`Reject the prices of draft ${versionLabel(version)}`}
        hint={`The draft is removed from the versions. ${version.createdBy || "The one who uploaded it"} is told why in their bell.`}
        placeholder="Reason (required)"
        okText="Reject prices"
        danger
        onClose={onClose}
        onSubmit={onDiscard}
      />
    );
  }
  return (
    <ConfirmModal
      open
      onClose={onClose}
      onConfirm={() => void onDiscard().catch(() => undefined)}
      title={`Discard draft ${versionLabel(version)}?`}
      description="The draft is removed from the versions. It was never used for pricing."
      confirmLabel="Discard draft"
      danger
      loading={loading}
    />
  );
};
