"use client";

import { useState } from "react";
import { Button } from "antd";
import { AppModal } from "@/components/AppModal";
import type { VersionDatesChange } from "@/hooks/useSupplierTariffs";
import { apiErrorMessage } from "@/lib/api";
import { useToast } from "@/lib/toast";
import { HINT } from "@/styles/ui";
import { datesProblem } from "../_lib/railTariffs";
import { DayField } from "./TariffFormParts";

interface TariffVersionDatesModalProps {
  open: boolean;
  onClose: () => void;
  version: { id: string; updatedAt: string; validFrom: string | null; validTo: string | null };
  /** "v2", for the title and the toast */
  label: string;
  /** The tariff's name, under the title */
  tariffName: string;
  setDates: (change: VersionDatesChange) => Promise<unknown>;
  isSaving: boolean;
}

// Changes the dates of an approved version (managers and admins): it prices from the new start to
// the new end, or with no end. The server refuses dates that overlap another active version of the
// tariff and says which.
export function TariffVersionDatesModal({ open, onClose, version, label, tariffName, setDates, isSaving }: TariffVersionDatesModalProps) {
  const toast = useToast();
  const [draft, setDraft] = useState({ validFrom: version.validFrom, validTo: version.validTo });
  // The version as it was when the dialog opened: its dates changed meanwhile are not put back unseen.
  const [opened] = useState(version);
  const outdated = !isSaving && version.updatedAt !== opened.updatedAt;
  const problem = outdated ? "This version changed meanwhile. Close this window and open it again" : datesProblem(draft, opened);

  const handleSave = async () => {
    if (!draft.validFrom) return;
    try {
      await setDates({ id: version.id, validFrom: draft.validFrom, validTo: draft.validTo, seenAt: opened.updatedAt });
      toast.success(`Dates of ${label} changed`);
      onClose();
    } catch (e) {
      toast.error(`Could not change the dates: ${apiErrorMessage(e)}`);
    }
  };

  // Not while the dates are being saved: the answer would land in a closed dialog.
  const handleClose = () => {
    if (!isSaving) onClose();
  };

  return (
    <AppModal
      open={open}
      onClose={handleClose}
      title={`Change the dates of ${label}`}
      subtitle={tariffName}
      footer={
        <div className="flex items-center justify-end gap-2">
          {problem && <span className="mr-auto text-[13px] text-slate-500">{problem}</span>}
          <Button disabled={isSaving} onClick={onClose}>
            Cancel
          </Button>
          <Button type="primary" loading={isSaving} disabled={!!problem} onClick={handleSave}>
            Save
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <DayField label="Valid from" value={draft.validFrom} onChange={(validFrom) => setDraft({ ...draft, validFrom })} disabled={isSaving} />
          <DayField label="Valid to" value={draft.validTo} onChange={(validTo) => setDraft({ ...draft, validTo })} disabled={isSaving} />
        </div>
        <div className={HINT}>
          Leave “Valid to” empty for no end date. The tariff prices with the new dates straight away, also in “Tariffs available” on quotes. The dates may not overlap
          another active version of this tariff.
        </div>
      </div>
    </AppModal>
  );
}
