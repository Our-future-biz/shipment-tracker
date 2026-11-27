"use client";

import { Button, Popconfirm } from "antd";
import { SectionCard } from "@/components/SectionCard";
import { apiErrorMessage } from "@/lib/api";
import { businessDateTime } from "@/lib/date";
import { useToast } from "@/lib/toast";
import type { TruckingSettings } from "@/hooks/useTrucking";
import { HINT } from "@/styles/ui";
import { retentionRunText } from "../../_lib/settings";

interface RetentionSectionProps {
  retention: TruckingSettings["retention"];
  canClear: boolean;
  clearNow: () => Promise<unknown>;
  busy: boolean;
}

// How long Trucking keeps personal data and what the daily job last removed (Owl Council 3, C9 · D29).
// A manager can run it at once; it removes only what is past its period.
export const RetentionSection = ({ retention, canClear, clearNow, busy }: RetentionSectionProps) => {
  const toast = useToast();
  const handleClear = async () => {
    try {
      await clearNow();
      toast.success("Old personal data checked and removed");
    } catch (e) {
      toast.error(`Could not run it: ${apiErrorMessage(e)}`);
    }
  };
  return (
    <SectionCard
      title="Personal data"
      extra={
        canClear ? (
          <Popconfirm
            title="Remove personal data past its period now?"
            description="Only what is past the periods below is removed. It cannot be brought back."
            okText="Remove now"
            onConfirm={() => void handleClear()}
          >
            <Button size="small" loading={busy}>
              Clear now
            </Button>
          </Popconfirm>
        ) : null
      }
    >
      <ul className="m-0 flex flex-col gap-1 pl-5 text-[13px] text-slate-700">
        {retention.lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className={`mb-0 mt-2 ${HINT}`}>
        {retentionRunText(retention.lastRun, businessDateTime)} The job runs once a day on the server; hauliers see the privacy notice on their order link and in the portal.
      </p>
    </SectionCard>
  );
};
