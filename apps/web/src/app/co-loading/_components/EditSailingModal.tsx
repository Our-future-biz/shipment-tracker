"use client";

import { useEffect, useState } from "react";
import { Button, Input, Popconfirm, Select } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { AppModal } from "@/components/AppModal";
import { GeoSelect } from "@/components/GeoSelect";
import { useAskToDiscard } from "@/hooks/useAskToDiscard";
import { useSailingDetails, useSailingRemove, type CoLoadingSailing, type SailingShown } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { containerTypeOptions } from "@/lib/cargo";
import { useMessages } from "@/lib/toast";
import { businessToday, formatDate } from "@/lib/date";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { containersProblem } from "../_lib/figures";
import { departureNotYet, droppedCostsWords, halfDayProblem, type HalfDays, masterJobKeepsSailing, mayMoveDeparture, putBackLocked, rebaseEdit, sailingEditOf, sailingFormError, sailingTitle, sailingWeek, voyageNeeded, weekMismatchWords } from "../_lib/sailings";
import { CutoffDayHint } from "./CutoffDayHint";
import { CutoffInput } from "./CutoffInput";
import { SailingDayInput } from "./SailingDayInput";

// The container types grouped by size, as Create new sailing offers them.
const CONTAINER_TYPE_GROUPS = containerTypeOptions("");

interface Form {
  vessel: string;
  voyage: string;
  pol: string;
  pod: string;
  hub: string;
  containerType: string;
  containerCount: number | null;
  cutoffDate: string;
  cutoffTime: string;
  docsCutoffDate: string;
  docsCutoffTime: string;
  departureDate: string;
}

/** The sailing as a form opens on it, as the server compares it with the sailing it holds. */
const shownOf = (s: CoLoadingSailing): SailingShown => ({
  vessel: s.vessel,
  voyage: s.voyage,
  pol: s.pol,
  pod: s.pod,
  hub: s.hub,
  containerType: s.containerType,
  containerCount: s.containerCount,
  cutoffDate: s.cutoffDate ?? null,
  cutoffTime: s.cutoffTime ?? "",
  docsCutoffDate: s.docsCutoffDate ?? null,
  docsCutoffTime: s.docsCutoffTime ?? "",
  departureDate: s.departureDate ?? null,
});

const formOf = (s: CoLoadingSailing): Form => ({
  vessel: s.vessel,
  voyage: s.voyage,
  pol: s.pol,
  pod: s.pod,
  hub: s.hub,
  containerType: s.containerType,
  containerCount: s.containerCount,
  cutoffDate: s.cutoffDate ?? "",
  cutoffTime: s.cutoffTime ?? "",
  docsCutoffDate: s.docsCutoffDate ?? "",
  docsCutoffTime: s.docsCutoffTime ?? "",
  departureDate: s.departureDate ?? "",
});

// "Edit sailing": all of the sailing (Council Outlay 14, A2). A week becomes the vessel once it is
// named, a wrong port or container type is put right, and every change is kept in the sailing's
// record. The number of containers adds up in Box utilization; the departure date's ČNB rates value
// the box costs. Anyone changes these - but once a container has box costs, only managers and admins
// change the container type and the number of containers, and once the sailing has left only they
// move its departure date, the day it left (Test Council S1-Q2 (b)); nothing while the service is
// closed. A manager or admin may remove a sailing made by mistake, while it holds nothing. A save
// refused because a colleague changed the sailing meanwhile reads it again: the form takes their
// values where nothing was typed, keeps what was, and says what they changed (Test Council S1-10).
// A field that became locked meanwhile goes back to its stored value, and that is said, so the rest can be saved.
export function EditSailingModal({ open, onClose, sailing, isManager, masterJob, onRemoved, onFactsSaved }: { open: boolean; onClose: () => void; sailing: CoLoadingSailing; isManager: boolean; /** The MCZ number of its Master Job, where the page knows it: the sailing is not removed while it has one. */ masterJob?: string | null; onRemoved?: () => void; /** Saved with another vessel, voyage or departure date: what its Master Job holds too. */ onFactsSaved?: () => void }) {
  // Once a container has box costs, these move the managers' figures: only they change them (Council Review 7, K13).
  const costed = sailing.costedContainers ?? [];
  const locked = costed.length > 0 && !isManager;
  const dateLocked = !mayMoveDeparture(sailing, isManager);
  const save = useSailingDetails(sailing.id);
  const remove = useSailingRemove(sailing.id);
  const message = useMessages();
  const [form, setForm] = useState<Form>(formOf(sailing));
  // The sailing as the form showed it when it opened - not as it is read again behind the open dialog.
  const [shown, setShown] = useState<SailingShown>(shownOf(sailing));
  const [half, setHalf] = useState<HalfDays>({});
  const [error, setError] = useState<string | null>(null);
  // A save was refused over a colleague's change: the sailing read again is taken in, and what they changed is said.
  const [meanwhile, setMeanwhile] = useState(false);
  const [changedMeanwhile, setChangedMeanwhile] = useState<{ label: string; now: string }[]>([]);
  // The fields put back to their stored value because they were locked while the dialog was open.
  const [putBack, setPutBack] = useState<{ label: string; now: string; why: string }[]>([]);
  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    touched();
  };
  const touched = () => {
    setError(null);
    ask.stay();
  };
  useEffect(() => {
    if (!open) return;
    setForm(formOf(sailing));
    setShown(shownOf(sailing));
    setError(null);
    setMeanwhile(false);
    setChangedMeanwhile([]);
    setPutBack([]);
    setHalf({});
    // Only opening sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (!open || !meanwhile) return;
    const rebased = rebaseEdit(form, shown, shownOf(sailing));
    if (rebased.changed.length === 0) return;
    setForm(rebased.form);
    setShown(rebased.shown);
    setChangedMeanwhile(rebased.changed.map((c) => ({ label: c.label, now: c.now === null ? "none" : c.field === "cutoffDate" || c.field === "docsCutoffDate" || c.field === "departureDate" ? formatDate(c.now) : c.now })));
    setMeanwhile(false);
    // The sailing read again after the refusal sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sailing, meanwhile]);
  useEffect(() => {
    if (!open || (!locked && !dateLocked)) return;
    const [now, locks] = [shownOf(sailing), { box: locked, departure: dateLocked }];
    const { back } = putBackLocked(form, shown, now, locks);
    if (back.length === 0) return;
    // Over what the effect above has just set, not over the form as it was before it.
    const fields = back.map((b) => b.field);
    const stored = formOf(sailing);
    setForm((f) => ({ ...f, ...Object.fromEntries(fields.map((k) => [k, stored[k]])) }));
    setShown((s) => ({ ...s, ...Object.fromEntries(fields.map((k) => [k, now[k]])) }));
    setPutBack((before) => [
      ...before.filter((b) => !back.some((x) => x.label === b.label)),
      ...back.map((b) => ({
        label: b.label,
        now: b.now === null ? "none" : b.field === "departureDate" ? formatDate(b.now) : b.now,
        why: b.field === "departureDate" ? "the sailing has left, and only managers and admins move the day it left" : "the sailing has box costs now, and only managers and admins change it",
      })),
    ]);
    // The sailing read again with a new lock sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sailing, locked, dateLocked]);

  const start = formOf(sailing);
  const same = (Object.keys(start) as (keyof Form)[]).every((k) => (typeof form[k] === "string" ? (form[k] as string).trim() : form[k]) === start[k]);
  const week = sailingWeek(form.vessel);
  const needsVoyage = voyageNeeded(form.vessel);
  const wrongOrder = !!form.cutoffDate && !!form.departureDate && form.cutoffDate > form.departureDate;
  const docsWrongOrder = !!form.docsCutoffDate && !!form.departureDate && form.docsCutoffDate > form.departureDate;
  const count = form.containerCount;
  // Out of range or empty is said under the field and Save waits, as Create new sailing does - never changed to 1 or 20.
  const countProblem = containersProblem(count);
  const cutoffProblem = halfDayProblem(half, form, "cutoffDate");
  const docsProblem = halfDayProblem(half, form, "docsCutoffDate");
  const departureProblem = halfDayProblem(half, form, "departureDate");
  // A day typed in part is a change typed too, though the form does not have it.
  const unsaved = !same || !!cutoffProblem || !!docsProblem || !!departureProblem;
  // Costs of a container the sailing would no longer have are kept and not counted: said before saving.
  const dropped = count === null ? [] : costed.filter((n) => n > count);
  const typeChanged = form.containerType !== sailing.containerType;
  const busy = save.isPending || remove.isPending;
  // Closing with a change typed asks once, and waits while it saves.
  const ask = useAskToDiscard({ saving: busy, unsaved, onClose });
  const notYet = departureNotYet(sailing, form.departureDate, businessToday());
  // A warning only: the user decides.
  const weekWarning = weekMismatchWords(form.vessel, form.departureDate);

  const handleSave = async () => {
    ask.stay();
    if (count === null || countProblem || cutoffProblem || docsProblem || departureProblem) return;
    const missing = sailingFormError(form);
    if (missing) return setError(missing);
    try {
      // With the sailing as this form opened on it: a save over a colleague's change since then is refused, in the server's words (Owl Council 2, T6).
      await save.mutateAsync({ ...sailingEditOf(sailing, { ...form, containerCount: count, cutoffDate: form.cutoffDate || null, docsCutoffDate: form.docsCutoffDate || null, departureDate: form.departureDate || null }), expected: { ...shown, costedContainers: costed } });
      message.success(`Sailing ${sailingTitle({ vessel: week ?? form.vessel.trim(), voyage: form.voyage.trim() })} saved`);
      onClose();
      if ((["vessel", "voyage", "departureDate"] as const).some((k) => form[k].trim() !== start[k])) onFactsSaved?.();
    } catch (err) {
      const words = apiErrorMessage(err);
      setError(words);
      // The hook reads the sailing again on a refusal; this one is over a colleague's change.
      if (words.includes("changed meanwhile")) setMeanwhile(true);
    }
  };
  const handleRemove = async () => {
    try {
      await remove.mutateAsync();
      message.success(`Sailing ${sailingTitle(sailing)} removed`);
      onClose();
      onRemoved?.();
    } catch (err) {
      // Said in the server's words: it holds shipments, a Master Job, or box costs.
      setError(apiErrorMessage(err));
    }
  };

  // An emptied day takes its hour with it; one being typed anew does not.
  const setCutoff = (day: string, part: boolean) => setForm((f) => ({ ...f, cutoffDate: day, cutoffTime: day || part ? f.cutoffTime : "" }));
  const setDocs = (day: string, part: boolean) => setForm((f) => ({ ...f, docsCutoffDate: day, docsCutoffTime: day || part ? f.docsCutoffTime : "" }));
  const field = (label: string, input: React.ReactNode, hint?: React.ReactNode, tone: "hint" | "amber" | "red" = "hint") => (
    <label className="flex flex-col gap-1.5">
      <span className={LABEL_TEXT}>{label}</span>
      {input}
      {hint && (
        <span className={tone === "red" ? "text-[12px] text-red-600" : tone === "amber" ? "text-[12px] text-amber-700" : HINT} role={tone === "red" ? "alert" : tone === "amber" ? "status" : undefined}>
          {hint}
        </span>
      )}
    </label>
  );

  return (
    <AppModal
      open={open}
      onClose={ask.close}
      title={`Edit sailing ${sailingTitle(sailing)}`}
      subtitle="Its vessel, ports and containers, its cut-offs and its departure date. Every change is kept."
      size="large"
      maskClosable={!unsaved}
      footer={
        <div className="flex items-center justify-between gap-2">
          {/* A sailing made by mistake: managers and admins, while it holds no shipment, no Master Job and no box cost. */}
          {isManager ? (
            <Popconfirm
              title="Remove this sailing?"
              // Its Master Job keeps it, said before trying where the page knows of one; the server judges it again.
              description={masterJobKeepsSailing(masterJob) ?? "Only a sailing with no shipments, no Master Job and no box costs can be removed."}
              okText="Remove"
              okButtonProps={{ danger: true, disabled: !!masterJob }}
              cancelText="Keep it"
              onConfirm={handleRemove}
            >
              <Button danger type="text" loading={remove.isPending} disabled={save.isPending}>
                Remove sailing
              </Button>
            </Popconfirm>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            {ask.leaving && (
              <span className="self-center text-[13px] text-amber-700" role="alert">
                The changes are not saved. Close again to discard them.
              </span>
            )}
            <Button onClick={ask.close} disabled={busy}>
              {ask.leaving ? "Discard" : "Cancel"}
            </Button>
            <Button type="primary" loading={save.isPending} disabled={countProblem !== null || cutoffProblem !== null || docsProblem !== null || departureProblem !== null || same || wrongOrder || docsWrongOrder || notYet !== null || remove.isPending} onClick={handleSave}>
              Save
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 items-start">
          {field(
            "Vessel",
            <Input aria-label="Vessel" value={form.vessel} maxLength={100} placeholder="e.g. MSC Anna, or WEEK 44" onChange={(e) => set("vessel", e.target.value)} />,
            // A week is saved as WEEK 44 however it is typed; say so once it is read as one.
            week ? `Saved as ${week}: the vessel isn't known yet.` : "The vessel's name, or the week it sails while it isn't known.",
          )}
          {field(
            needsVoyage ? "Voyage" : "Voyage (optional with a week)",
            <Input aria-label="Voyage" value={form.voyage} maxLength={40} placeholder={needsVoyage ? "e.g. 445W" : "Not known yet"} onChange={(e) => set("voyage", e.target.value)} />,
          )}
          {field("Port of Loading", <GeoSelect kind="place" seaports allowClear value={form.pol} onChange={(v) => set("pol", v ?? "")} />)}
          {field("Port of Discharge", <GeoSelect kind="place" seaports allowClear value={form.pod} onChange={(v) => set("pod", v ?? "")} />)}
          {field("HUB", <GeoSelect kind="place" allowClear value={form.hub} onChange={(v) => set("hub", v ?? "")} />)}
          {field(
            "Container Type",
            <Select aria-label="Container type" showSearch value={form.containerType || undefined} placeholder="e.g. 40' HC" options={CONTAINER_TYPE_GROUPS} onChange={(v) => set("containerType", v)} disabled={locked} />,
            typeChanged ? "Another type holds another volume and weight: Box utilization and the break-even are worked out anew." : undefined,
            "amber",
          )}
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 items-start">
          {field(
            "Containers",
            <DecimalInput aria-label="Number of containers" value={count} onChange={(v) => set("containerCount", v)} status={countProblem ? "error" : undefined} disabled={locked} className="!w-full" />,
            countProblem ?? (dropped.length > 0 ? droppedCostsWords(dropped) : "From 1 to 20. Box utilization adds their capacity up."),
            countProblem ? "red" : dropped.length > 0 ? "amber" : "hint",
          )}
          {field(
            "Cargo in by (cut-off)",
            <CutoffInput label="Cut-off" day={form.cutoffDate} time={form.cutoffTime} onDay={(day, part) => { setCutoff(day, part); touched(); }} onTime={(time) => set("cutoffTime", time)} half={!!cutoffProblem} onHalf={(on) => setHalf((h) => ({ ...h, cutoffDate: on }))} />,
            cutoffProblem ?? <CutoffDayHint day={form.cutoffDate} onMove={(day) => set("cutoffDate", day)} otherwise="Into the hub. Without an hour, the whole day counts. Empty for none." />,
            cutoffProblem ? "red" : "hint",
          )}
          {field(
            "Documents by",
            <CutoffInput label="Documents cut-off" day={form.docsCutoffDate} time={form.docsCutoffTime} onDay={(day, part) => { setDocs(day, part); touched(); }} onTime={(time) => set("docsCutoffTime", time)} half={!!docsProblem} onHalf={(on) => setHalf((h) => ({ ...h, docsCutoffDate: on }))} />,
            docsWrongOrder ? "The documents cut-off cannot be after the departure date." : (docsProblem ?? "When the shipping documents must be in. Empty for none."),
            docsWrongOrder || docsProblem ? "red" : "hint",
          )}
          {field(
            "Departure date",
            <SailingDayInput label="Departure date" value={form.departureDate} disabled={dateLocked} onChange={(day) => set("departureDate", day)} half={!!departureProblem} onHalf={(on) => setHalf((h) => ({ ...h, departureDate: on }))} />,
            wrongOrder
              ? "The cut-off cannot be after the departure date."
              : (departureProblem ??
                notYet ??
                weekWarning ??
                (dateLocked
                  ? "The sailing has left: this is the day it left, and only managers and admins move it."
                  : "The day the sailing leaves. Its exchange rates value the box costs on Earnings.")),
            wrongOrder || departureProblem || notYet ? "red" : weekWarning ? "amber" : "hint",
          )}
        </div>
        {changedMeanwhile.length > 0 && (
          <p className="m-0 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
            Changed meanwhile: {changedMeanwhile.map((c) => `${c.label} is now ${c.now}`).join(" · ")}. The form shows it as it is now, with what you typed kept: check it and save again.
          </p>
        )}
        {putBack.length > 0 && (
          <p className="m-0 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
            {putBack.map((b) => `${b.label} was put back to ${b.now}: ${b.why}.`).join(" ")} The rest you typed is kept: check it and save.
          </p>
        )}
        {locked && (
          <p className={`${HINT} m-0`}>
            This sailing has box costs, so only managers and admins change its container type and its number of containers.{" "}
            {dateLocked ? "" : "Anyone moves the departure date until the sailing has left: the box costs are then valued at that day's rates, and Earnings tells the managers that the date moved."}
          </p>
        )}
        {error && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}
