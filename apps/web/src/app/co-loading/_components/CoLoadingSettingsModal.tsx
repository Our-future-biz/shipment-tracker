"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Input, type InputRef } from "antd";
import { AppModal } from "@/components/AppModal";
import { DecimalInput } from "@/components/DecimalInput";
import { useCoLoadingSettings } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessToday, formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import type { interfaces } from "@/lib/api/client";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { notOneNumber, planningPctProblem, screeningDaysProblem, waitingFromProblem } from "../_lib/figures";
import { rebase, refusedMeanwhile, startFrom, type Edited } from "../_lib/meanwhile";
import type { ChecklistDirection } from "../_lib/sailingLog";
import { dueAfterTyping, dueProblem, dueToSend } from "../_lib/checklistDue";
import { afterPartSave, checklistProblem, checklistSteps, DUE_OF, partNowWords, partOf, partUnsaved, plannedCbm, settingsForm, START_PCT, unsavedWords, type SettingsForm, type SettingsPart } from "../_lib/settingsForm";
import { ChangedMeanwhile } from "./ChangedMeanwhile";
import { ChangeHistory } from "./ChangeHistory";
import { ChecklistDueFields } from "./ChecklistDueFields";

/** The dialog while its settings are read: empty, never the ones read last time as if they were the stored ones. */
const NOT_READ: SettingsForm = { pct: null, from: "", days: null, import: "", export: "", importDue: [], exportDue: [] };
/** What the share means on three common boxes: their inside volumes in cbm. */
const EXAMPLES: [string, number][] = [
  ["20' DC", 33.1],
  ["40' DC", 67.5],
  ["40' HC", 76.4],
];

// Co-Loading → Settings: the share of a box's inside volume the company plans with. Mixed
// cargo never fills the whole box, so Box utilization measures against this planning volume.
// Everyone sees the figure; managers and admins change it.
export function CoLoadingSettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { settings, isError, refetch, save, saveChecklist, saveWaitingFrom, saveScreeningDays } = useCoLoadingSettings();
  const message = useMessages();
  const canEdit = settings?.canEdit ?? false;
  // The share, the day the waiting lists count from (Owl Council 2, L3) and the sailings' checklists (Council
  // Outlay 14, C5; one step per line), each saved by itself.
  const [edited, setEdited] = useState<Edited<SettingsForm>>(startFrom(NOT_READ));
  const { form, shown } = edited;
  const { pct, from } = form;
  // Out of range, or with decimals, is said and Save waits - never changed to the limit (COL-2595).
  // So is a text that is no one number ("80-85"), of which the field would keep a part.
  const [pctTyped, setPctTyped] = useState("");
  const pctUnread = notOneNumber(pctTyped);
  const pctProblem = pctUnread ? `${pctUnread}: type one number.` : planningPctProblem(pct);
  const [daysTyped, setDaysTyped] = useState("");
  const daysUnread = notOneNumber(daysTyped);
  const daysProblem = daysUnread ? `${daysUnread}: type one number.` : screeningDaysProblem(form.days);
  // What is wrong with the day the waiting lists count from, once it was to be saved; the field tells a half-typed day.
  const [fromProblem, setFromProblem] = useState<string | null>(null);
  const fromRef = useRef<InputRef>(null);
  // The parts a colleague changed meanwhile, once a save was refused over them.
  const [changed, setChanged] = useState<SettingsPart[]>([]);
  // Closing with a part typed and not saved asks once: the second try closes, as the box costs do.
  const [leaving, setLeaving] = useState(false);
  const unsaved = unsavedWords(edited);

  // Each opening reads the settings anew and fills the form from that answer, once: a colleague's change since the
  // page was loaded shows, rather than being saved over (COL-0209). The fields wait for it (`reading`), and a later
  // read in the background never undoes what is being typed.
  const [reading, setReading] = useState(true);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setEdited(startFrom(NOT_READ));
    setChanged([]);
    setLeaving(false);
    setPctTyped("");
    setDaysTyped("");
    setFromProblem(null);
    setReading(true);
    void refetch().then(({ data, isError: failed }) => {
      if (!live || failed || !data) return;
      setEdited(startFrom(settingsForm(data)));
      setReading(false);
    });
    return () => {
      live = false;
    };
    // Only opening sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const set = (more: Partial<SettingsForm>) => {
    setEdited((now) => ({ ...now, form: { ...now.form, ...more } }));
    setLeaving(false);
  };
  // The field's onInput comes after its onChange, so what is typed now stands.
  const setPct = (share: number | null) => {
    set({ pct: share });
    setPctTyped("");
  };
  const close = () => {
    if (save.isPending) return;
    if (unsaved && !leaving) return setLeaving(true);
    onClose();
  };
  // A part saved: it stands as the server keeps it, and the others as they are typed.
  const took = (part: SettingsPart, saved: interfaces.CoLoadingSettings) => {
    setEdited((now) => afterPartSave(now, part, saved));
    setChanged([]);
    setLeaving(false);
  };
  // A refusal over a colleague's change: the settings are read again and what they changed is said, with what is typed kept.
  const failed = async (err: unknown) => {
    message.error(apiErrorMessage(err));
    if (!refusedMeanwhile(apiErrorMessage(err))) return;
    const { data } = await refetch();
    if (!data) return;
    const now = settingsForm(data);
    setChanged([...new Set(rebase(edited, now).changed.map(partOf))]);
    setEdited((e) => rebase(e, now).edited);
  };
  const saveFrom = async () => {
    const problem = waitingFromProblem(from, businessToday(), fromRef.current?.input?.validity.badInput);
    setFromProblem(problem);
    if (problem) return;
    try {
      took("from", await saveWaitingFrom.mutateAsync({ waitingFrom: from || null, expected: shown.from || null }));
      message.success(from ? `Waiting lists count shipments made from ${formatDate(from)}` : "Waiting lists count every shipment not yet departed");
    } catch (err) {
      await failed(err);
    }
  };
  const saveDays = async () => {
    if (form.days === null || daysProblem) return;
    try {
      took("days", await saveScreeningDays.mutateAsync({ days: form.days, expected: shown.days ?? undefined }));
      message.success(`A clear screening counts for ${form.days} days in Co-Loading`);
    } catch (err) {
      await failed(err);
    }
  };
  const saveList = async (direction: ChecklistDirection) => {
    const steps = checklistSteps(form[direction]);
    const due = form[DUE_OF[direction]];
    const problem = checklistProblem(steps) ?? dueProblem(steps, due);
    if (problem) return void message.error(problem);
    const shownSteps = shown[direction] ? shown[direction].split("\n") : [];
    try {
      took(direction, await saveChecklist.mutateAsync({ direction, steps, expected: shownSteps, due: dueToSend(steps, due), expectedDue: dueToSend(shownSteps, shown[DUE_OF[direction]]) }));
      message.success(`Checklist for ${direction} sailings saved`);
    } catch (err) {
      await failed(err);
    }
  };

  const handleSave = async () => {
    if (pct === null || pctProblem) return;
    try {
      const saved = await save.mutateAsync({ planningVolumePct: pct, expected: shown.pct ?? undefined });
      message.success("Settings saved. The boxes that have not left yet are measured by them; the others keep the share they left with.");
      // Another part typed and not saved keeps the dialog open, and is said.
      const rest = unsavedWords(afterPartSave(edited, "pct", saved));
      took("pct", saved);
      if (rest) setLeaving(true);
      else onClose();
    } catch (err) {
      await failed(err);
    }
  };

  return (
    <AppModal
      open={open}
      onClose={close}
      title="Co-Loading settings"
      size="large"
      subtitle="How full a box is planned to, how long a clear screening counts, and the checklist every sailing carries."
      footer={
        <div className="flex justify-end gap-2">
          {canEdit && (
            <Button className="mr-auto" disabled={save.isPending || reading} onClick={() => setPct(START_PCT)}>
              Starting figure
            </Button>
          )}
          {leaving && (
            <span className="self-center text-[13px] text-amber-700" role="alert">
              Not saved: {unsaved}. Close again to discard.
            </span>
          )}
          <Button onClick={close} disabled={save.isPending}>
            {leaving ? "Discard" : canEdit ? "Cancel" : "Close"}
          </Button>
          {canEdit && (
            <Button type="primary" loading={save.isPending} disabled={pct === null || !partUnsaved(edited, "pct") || pctProblem !== null} onClick={handleSave}>
              Save
            </Button>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {isError && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            The settings could not be read. Boxes are still planned to the share saved last. Close this and open it again to try once more.
          </p>
        )}
        {reading && !isError && <p className={`${HINT} m-0`}>Reading the settings…</p>}
        <ChangedMeanwhile now={changed.map((part) => partNowWords(shown, part))} />
        <label className="flex max-w-[260px] flex-col gap-1.5">
          <span className={LABEL_TEXT}>Planning share of the inside volume (%)</span>
          {/* "85,5" reads as 85.5 (COL-1284): said to be no whole number, never saved as another figure. */}
          <DecimalInput
            aria-label="Planning share of a box's inside volume in percent"
            controls={false}
            disabled={!canEdit || reading}
            value={pct}
            onChange={setPct}
            onInput={setPctTyped}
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
            {EXAMPLES.map(([name, inside]) => `a ${name} is planned to ${plannedCbm(inside, pct).toLocaleString("en-US", { maximumFractionDigits: 1 })} of ${inside} cbm`).join(", ")}.
          </p>
        )}
        <div className="flex flex-col gap-2 border-t border-slate-100 pt-4">
          <span className={LABEL_TEXT}>Waiting lists count shipments made from</span>
          <span className={HINT}>
            A shipment waits for a sailing while it is on none, is not cancelled and has not departed (no ATD). Set the day Co-Loading started to be worked, and older jobs stop waiting, except one taken off a sailing; they can still be linked by hand. Empty: every shipment not yet departed waits.
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              ref={fromRef}
              type="date"
              aria-label="The day the waiting lists count from"
              className="!w-[170px]"
              disabled={!canEdit || reading}
              value={from}
              onChange={(e) => {
                set({ from: e.target.value });
                setFromProblem(null);
              }}
            />
            {canEdit && (
              <Button size="small" loading={saveWaitingFrom.isPending} disabled={!partUnsaved(edited, "from")} onClick={() => void saveFrom()}>
                Save the day
              </Button>
            )}
          </div>
          {fromProblem && (
            <span className="text-[12px] text-red-600" role="alert">
              {fromProblem}
            </span>
          )}
        </div>
        <div className="flex flex-col gap-2 border-t border-slate-100 pt-4">
          <span className={LABEL_TEXT}>A clear sanctions screening counts for (days)</span>
          <span className={HINT}>
            After that a party is to be screened again, and only a manager closes a sailing with it. From 30 to 365, for Co-Loading only: the Customer Database and Trucking go by a year.
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <DecimalInput
              aria-label="How many days a clear sanctions screening counts for"
              controls={false}
              disabled={!canEdit || reading}
              value={form.days}
              onChange={(days) => {
                set({ days });
                setDaysTyped("");
              }}
              onInput={setDaysTyped}
              className="!w-[110px]"
            />
            {canEdit && (
              <Button size="small" loading={saveScreeningDays.isPending} disabled={form.days === null || daysProblem !== null || !partUnsaved(edited, "days")} onClick={() => void saveDays()}>
                Save the days
              </Button>
            )}
          </div>
          {daysProblem && (
            <span className="text-[12px] text-red-600" role="alert">
              {daysProblem}
            </span>
          )}
        </div>
        <div className="flex flex-col gap-2 border-t border-slate-100 pt-4">
          <span className={LABEL_TEXT}>Sailing checklist</span>
          <span className={HINT}>
            The steps ticked on every sailing&apos;s &quot;Checklist and history&quot; tab, one per line, at most 15. A step taken off the list stays on the sailings where it is already ticked. Under each list, when a step is due: not ticked by then, it is marked on the sailing and the board.
          </span>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(["import", "export"] as const).map((direction) => (
              <div key={direction} className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-slate-700">{direction === "import" ? "Import services" : "Export services"}</span>
                <Input.TextArea
                  aria-label={`Checklist steps for ${direction} sailings, one per line`}
                  rows={7}
                  disabled={!canEdit || reading}
                  value={form[direction]}
                  onChange={(e) => set({ [direction]: e.target.value, [DUE_OF[direction]]: dueAfterTyping(checklistSteps(form[direction]), checklistSteps(e.target.value), form[DUE_OF[direction]]) })}
                />
                <ChecklistDueFields direction={direction} steps={checklistSteps(form[direction])} due={form[DUE_OF[direction]]} disabled={!canEdit || reading} onChange={(due) => set({ [DUE_OF[direction]]: due })} />
                {canEdit && (
                  <Button className="self-start" size="small" loading={saveChecklist.isPending && saveChecklist.variables?.direction === direction} disabled={saveChecklist.isPending || !partUnsaved(edited, direction)} onClick={() => void saveList(direction)}>
                    Save {direction} checklist
                  </Button>
                )}
              </div>
            ))}
          </div>
        </div>
        <p className={`${HINT} m-0`}>
          {canEdit ? "" : "Managers, admins and superadmins change these settings. "}
          {settings && !settings.changed ? `The planning share is the starting figure, ${START_PCT}%. ` : ""}
          A lower weight for the leg between the port and the hub is set per service, on the service&apos;s own page.
        </p>
        <div className="border-t border-slate-100 pt-4">
          <ChangeHistory serviceId={null} />
        </div>
      </div>
    </AppModal>
  );
}
