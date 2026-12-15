"use client";

import { useEffect, useState } from "react";
import { Button, Input } from "antd";
import { AppModal } from "@/components/AppModal";
import { DecimalInput } from "@/components/DecimalInput";
import { useCoLoadingSettings } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import type { interfaces } from "@/lib/api/client";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { planningPctProblem } from "../_lib/figures";
import { afterChecklistSave, checklistTexts, type ChecklistDirection } from "../_lib/sailingLog";

const START_PCT = 85;
/** What the share means on three common boxes: their inside volumes in cbm. */
const EXAMPLES: [string, number][] = [
  ["20' DC", 33.1],
  ["40' DC", 67.5],
  ["40' HC", 76.4],
];

// Co-Loading Concept → Settings: the share of a box's inside volume the company plans with. Mixed
// cargo never fills the whole box, so Box utilization measures against this planning volume.
// Everyone sees the figure; managers and admins change it.
export function CoLoadingSettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { settings, isLoading, isFetching, isError, refetch, save, saveChecklist, saveWaitingFrom } = useCoLoadingSettings();
  const message = useMessages();
  const stored = settings?.planningVolumePct ?? START_PCT;
  const canEdit = settings?.canEdit ?? false;
  const [pct, setPct] = useState<number | null>(stored);
  // Out of range, or with decimals, is said and Save waits - never changed to the limit (COL-2595).
  const pctProblem = planningPctProblem(pct);

  // The sailings' checklist (Council Outlay 14, C5): one step per line, for import and for export services.
  const storedLists = checklistTexts(settings);
  const [lists, setLists] = useState(storedLists);
  // The day the waiting lists count from (Owl Council 2, L3): saved by itself, like a checklist.
  const storedFrom = settings?.waitingFrom ?? "";
  const [from, setFrom] = useState(storedFrom);

  // The stored settings fill the form each time it opens, and once they are first read. A save puts back only
  // its own list (afterChecklistSave): a later refetch never wipes what is being typed in the other.
  const fillFrom = (s: interfaces.CoLoadingSettings | null) => {
    setPct(s?.planningVolumePct ?? START_PCT);
    setLists(checklistTexts(s));
    setFrom(s?.waitingFrom ?? "");
  };
  useEffect(() => {
    if (open) fillFrom(settings);
    // Only opening and the first read set this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isLoading]);
  // Each opening also reads the settings anew and fills the form from that answer: a colleague's change since the
  // page was loaded shows, rather than being saved over (COL-0209). The fields wait for it (isFetching).
  useEffect(() => {
    if (!open) return;
    let live = true;
    void refetch().then(({ data }) => {
      if (live && data) fillFrom(data);
    });
    return () => {
      live = false;
    };
    // Only opening sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const saveFrom = async () => {
    try {
      await saveWaitingFrom.mutateAsync(from || null);
      message.success(from ? `Waiting lists count shipments made from ${formatDate(from)}` : "Waiting lists count every shipment not yet departed");
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };
  const saveList = async (direction: ChecklistDirection) => {
    try {
      const saved = await saveChecklist.mutateAsync({ direction, steps: lists[direction].split("\n") });
      setLists((now) => afterChecklistSave(now, direction, saved));
      message.success(`Checklist for ${direction} sailings saved`);
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };

  const handleSave = async () => {
    if (pct === null || pctProblem) return;
    try {
      await save.mutateAsync(pct);
      message.success("Settings saved. Every box's fill is worked out again with them.");
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };

  return (
    <AppModal
      open={open}
      onClose={save.isPending ? () => undefined : onClose}
      title="Co-Loading settings"
      size="large"
      subtitle="How full a box is planned to, and the checklist every sailing carries."
      footer={
        <div className="flex justify-end gap-2">
          {canEdit && (
            <Button className="mr-auto" disabled={save.isPending} onClick={() => setPct(START_PCT)}>
              Starting figure
            </Button>
          )}
          <Button onClick={onClose} disabled={save.isPending}>
            {canEdit ? "Cancel" : "Close"}
          </Button>
          {canEdit && (
            <Button type="primary" loading={save.isPending} disabled={pct === null || pct === stored || pctProblem !== null || isFetching} onClick={handleSave}>
              Save
            </Button>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {isError && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            The settings could not be read. Boxes are planned to {START_PCT}% until they can.
          </p>
        )}
        <label className="flex max-w-[260px] flex-col gap-1.5">
          <span className={LABEL_TEXT}>Planning share of the inside volume (%)</span>
          {/* "85,5" reads as 85.5 (COL-1284): said to be no whole number, never saved as another figure. */}
          <DecimalInput
            aria-label="Planning share of a box's inside volume in percent"
            controls={false}
            disabled={!canEdit || isLoading || isFetching}
            value={pct}
            onChange={setPct}
            className="!w-full"
          />
          {pctProblem ? (
            <span className="text-[12px] text-red-600" role="alert">
              {pctProblem}
            </span>
          ) : (
            <span className={HINT}>From 50 to 100. Box utilization is full at this share of the box.</span>
          )}
        </label>
        {pct !== null && !pctProblem && (
          <p className="m-0 rounded-lg bg-slate-50 px-3 py-2.5 text-[13px] text-slate-700">
            At {pct}%:{" "}
            {EXAMPLES.map(([name, inside]) => `a ${name} is planned to ${(Math.round(inside * pct) / 100).toLocaleString("en-US", { maximumFractionDigits: 1 })} of ${inside} cbm`).join(", ")}.
          </p>
        )}
        <div className="flex flex-col gap-2 border-t border-slate-100 pt-4">
          <span className={LABEL_TEXT}>Waiting lists count shipments made from</span>
          <span className={HINT}>
            A shipment waits for a sailing while it is on none, is not cancelled and has not departed (no ATD). Set the day Co-Loading started to be worked, and older jobs stop waiting; they can still be linked by hand. Empty: every shipment not yet departed waits.
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Input type="date" aria-label="The day the waiting lists count from" className="!w-[170px]" disabled={!canEdit || isLoading || isFetching} value={from} onChange={(e) => setFrom(e.target.value)} />
            {canEdit && (
              <Button size="small" loading={saveWaitingFrom.isPending} disabled={from === storedFrom} onClick={() => void saveFrom()}>
                Save the day
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-2 border-t border-slate-100 pt-4">
          <span className={LABEL_TEXT}>Sailing checklist</span>
          <span className={HINT}>
            The steps ticked on every sailing&apos;s &quot;Checklist and history&quot; tab, one per line, at most 15. A step taken off the list stays on the sailings where it is already ticked.
          </span>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(["import", "export"] as const).map((direction) => (
              <label key={direction} className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-slate-700">{direction === "import" ? "Import services" : "Export services"}</span>
                <Input.TextArea
                  aria-label={`Checklist steps for ${direction} sailings, one per line`}
                  rows={7}
                  disabled={!canEdit || isLoading || isFetching}
                  value={lists[direction]}
                  onChange={(e) => setLists((now) => ({ ...now, [direction]: e.target.value }))}
                />
                {canEdit && (
                  <Button className="self-start" size="small" loading={saveChecklist.isPending} disabled={lists[direction].trim() === storedLists[direction].trim()} onClick={() => void saveList(direction)}>
                    Save {direction} checklist
                  </Button>
                )}
              </label>
            ))}
          </div>
        </div>
        <p className={`${HINT} m-0`}>
          {canEdit ? "" : "Managers and admins change these settings. "}
          {settings && !settings.changed ? "This is the starting figure; nobody has changed it yet. " : ""}
          A lower weight for the leg between the port and the hub is set per service, on the service&apos;s own page.
        </p>
      </div>
    </AppModal>
  );
}
