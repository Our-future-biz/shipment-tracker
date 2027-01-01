"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Input, Modal, Select, Space, type InputRef } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { GeoSelect } from "@/components/GeoSelect";
import { apiErrorMessage } from "@/lib/api";
import { containerTypeOptions } from "@/lib/cargo";
import type { CoLoadingSailing, CoLoadingSailingNew } from "@/hooks/useCoLoadingServices";
import { useAskToDiscard } from "@/hooks/useAskToDiscard";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import { businessToday } from "@/lib/date";
import { HINT, LABEL_TEXT, MODAL_TITLE } from "@/styles/ui";
import { containersProblem } from "../_lib/figures";
import { isEdited, startFrom, type Edited } from "../_lib/meanwhile";
import { halfDayProblem, type HalfDays, sailingFormError, sailingWeek, sameSailingWords, voyageNeeded, weekMismatchWords } from "../_lib/sailings";
import { CutoffDayHint } from "./CutoffDayHint";
import { CutoffInput } from "./CutoffInput";
import { SailingDayInput } from "./SailingDayInput";

/** The form: as the sailing is sent, but an emptied Containers field stays empty - never taken as 1 (COL-2480). */
type Form = Omit<CoLoadingSailingNew, "containerCount" | "cutoffTime" | "docsCutoffTime"> & { containerCount: number | null; cutoffTime: string; docsCutoffTime: string };

const EMPTY: Form = {
  vessel: "",
  voyage: "",
  pol: "",
  pod: "",
  hub: "",
  containerType: "",
  containerCount: 1,
  cutoffDate: null,
  cutoffTime: "",
  docsCutoffDate: null,
  docsCutoffTime: "",
  departureDate: null,
};

// The container types grouped by size, as Container Details offers them.
const CONTAINER_TYPE_GROUPS = containerTypeOptions("");

// "Create new sailing" on a Co-Loading service's page: the vessel its cargo goes on. For an
// import whose vessel is not known yet, the Vessel is the week it sails (WEEK 44) and the Voyage may
// be left out. Every other field is needed, but the two cut-offs and the departure date: a sailing has one
// container unless more are given, and these can be changed later with Edit sailing.
export function CreateSailingModal({
  open,
  onClose,
  onCreate,
  saving,
  start,
  sailings,
  listState,
}: {
  /** The service's sailings: one made twice is warned of, never refused. */
  sailings: readonly CoLoadingSailing[];
  /** Why the service's last sailing is not known: its sailings are still read, or could not be; null once they are. */
  listState: "reading" | "failed" | null;
  /** What the form starts from: the service's last sailing moved on (lib nextSailingStart); null on a service with none. */
  start?: { from: string; values: CoLoadingSailingNew } | null;
  open: boolean;
  onClose: () => void;
  onCreate: (input: CoLoadingSailingNew) => Promise<CoLoadingSailing>;
  saving: boolean;
}) {
  const [edited, setEdited] = useState<Edited<Form>>(startFrom(EMPTY));
  const { form } = edited;
  const focus = useFocusOnOpen<InputRef>();
  // Out of range or empty is said under the field and Create waits, as Edit sailing does - never changed to 1 or 20.
  const countProblem = containersProblem(form.containerCount);
  const [half, setHalf] = useState<HalfDays>({});
  const cutoffProblem = halfDayProblem(half, form, "cutoffDate");
  const docsProblem = halfDayProblem(half, form, "docsCutoffDate");
  const departureProblem = halfDayProblem(half, form, "departureDate");
  // A day typed in part is something typed too, though the form does not have it.
  const typed = isEdited(edited) || !!cutoffProblem || !!docsProblem || !!departureProblem;
  const [error, setError] = useState<string | null>(null);
  // Each opening starts from the last sailing as it is then (Council Outlay 14, A4). The sailings are read again as it
  // opens: until something is typed, the form follows a sailing a colleague made meanwhile (CO31-0985).
  const startKey = JSON.stringify(start ?? null);
  // The start the form was filled in from: said above it.
  const [filled, setFilled] = useState<typeof start>(null);
  const fillIn = () => {
    setEdited(startFrom(start ? { ...EMPTY, ...start.values } : EMPTY));
    setFilled(start);
    setHalf({});
  };
  useEffect(() => {
    if (open) fillIn();
    // Only opening sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (open && !saving && !typed) fillIn();
    // Only another start sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startKey]);
  // A change answers what the form last said was wrong, so that line goes until the next try.
  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setEdited((now) => ({ ...now, form: { ...now.form, [key]: value } }));
    setError(null);
    ask.stay();
  };
  const week = sailingWeek(form.vessel);
  const needsVoyage = voyageNeeded(form.vessel);
  // Warnings only: the user decides. Not while it saves: the sailing just made is then in the list itself.
  const warnings = saving ? [] : [sameSailingWords(form, sailings, businessToday()), weekMismatchWords(form.vessel, form.departureDate)].filter((words) => words !== null);

  const close = () => {
    setEdited(startFrom(EMPTY));
    setError(null);
    onClose();
  };
  // Closing with something typed asks once, and waits while it saves: a refusal is then still seen here.
  const ask = useAskToDiscard({ saving, unsaved: typed, onClose: close });
  // One create at a time: a double click must not make the sailing twice (COL-0610). A ref, as `saving` only follows a render later.
  const sending = useRef(false);
  const save = async () => {
    if (saving || sending.current) return;
    const missing = sailingFormError(form);
    if (missing) return setError(missing);
    if (form.containerCount === null || countProblem || cutoffProblem || docsProblem || departureProblem) return;
    sending.current = true;
    ask.stay();
    try {
      await onCreate({ ...form, containerCount: form.containerCount });
      close();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      sending.current = false;
    }
  };

  const field = (label: string, input: React.ReactNode, hint?: React.ReactNode) => (
    <label className="flex flex-col gap-1.5">
      <span className={LABEL_TEXT}>{label}</span>
      {input}
      {hint && <span className={HINT}>{hint}</span>}
    </label>
  );

  return (
    <Modal
      open={open}
      title={<span className={MODAL_TITLE}>Create new sailing</span>}
      onCancel={ask.close}
      afterOpenChange={focus.afterOpenChange}
      width={560}
      destroyOnHidden
      footer={
        <Space wrap>
          {ask.leaving && (
            <span className="text-[13px] text-amber-700" role="alert">
              The sailing is not saved. Close again to discard it.
            </span>
          )}
          <Button onClick={ask.close} disabled={saving}>
            {ask.leaving ? "Discard" : "Cancel"}
          </Button>
          <Button type="primary" loading={saving} disabled={countProblem !== null || cutoffProblem !== null || docsProblem !== null || departureProblem !== null} onClick={save}>
            Create sailing
          </Button>
        </Space>
      }
    >
      <div className="flex flex-col gap-4 pt-2">
        {filled && (
          <p className={`${HINT} m-0`} role="status">
            Filled in from {filled.from}, the service&apos;s last sailing{filled.values.departureDate || filled.values.vessel ? ", moved on to the next one" : ""}. Check it and change what differs.
          </p>
        )}
        {!start && listState === "reading" && (
          <p className={`${HINT} m-0`} role="status">
            Reading the service&apos;s sailings, to fill in the next one…
          </p>
        )}
        {!start && listState === "failed" && (
          <p className="m-0 text-[13px] text-amber-700" role="status">
            The service&apos;s sailings could not be read, so nothing is filled in from the last one. Check that this sailing is not there already.
          </p>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 items-start">
          {field(
            "Vessel",
            <Input
              ref={focus.ref}
              value={form.vessel}
              maxLength={100}
              placeholder="e.g. MSC Anna, or WEEK 44"
              onChange={(e) => set("vessel", e.target.value)}
            />,
            // A week is saved as WEEK 44 however it is typed; say so once it is read as one.
            week
              ? `Saved as ${week}: the vessel isn't known yet.`
              : "The vessel's name, or the week it sails while it isn't known.",
          )}
          {field(
            needsVoyage ? "Voyage" : "Voyage (optional with a week)",
            <Input
              value={form.voyage}
              maxLength={40}
              placeholder={needsVoyage ? "e.g. 445W" : "Not known yet"}
              onChange={(e) => set("voyage", e.target.value)}
            />,
          )}
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {field(
            "Port of Loading",
            <GeoSelect
              kind="place"
              seaports
              allowClear
              value={form.pol}
              onChange={(v) => set("pol", v ?? "")}
            />,
          )}
          {field(
            "Port of Discharge",
            <GeoSelect
              kind="place"
              seaports
              allowClear
              value={form.pod}
              onChange={(v) => set("pod", v ?? "")}
            />,
          )}
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {field(
            "HUB",
            <GeoSelect
              kind="place"
              allowClear
              value={form.hub}
              onChange={(v) => set("hub", v ?? "")}
            />,
          )}
          {field(
            "Container Type",
            <Select
              showSearch
              value={form.containerType || undefined}
              placeholder="e.g. 40' HC"
              options={CONTAINER_TYPE_GROUPS}
              onChange={(v) => set("containerType", v)}
            />,
          )}
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 items-start">
          {field(
            "Containers",
            <DecimalInput
              aria-label="Number of containers"
              value={form.containerCount}
              onChange={(v) => set("containerCount", v)}
              status={countProblem ? "error" : undefined}
              className="!w-full"
            />,
            countProblem ? <span className="text-red-600">{countProblem}</span> : "How many of that type, 1 to 20. Box utilization adds their capacity up.",
          )}
          {field(
            "Cargo in by, the cut-off (optional)",
            <CutoffInput label="Cut-off" day={form.cutoffDate} time={form.cutoffTime} onDay={(day, part) => { set("cutoffDate", day || null); if (!day && !part) set("cutoffTime", ""); }} onTime={(time) => set("cutoffTime", time)} half={!!cutoffProblem} onHalf={(on) => setHalf((h) => ({ ...h, cutoffDate: on }))} />,
            cutoffProblem ? <span className="text-red-600" role="alert">{cutoffProblem}</span> : <CutoffDayHint day={form.cutoffDate} onMove={(day) => set("cutoffDate", day)} otherwise="Into the hub. Without an hour, the whole day counts." />,
          )}
          {field(
            "Documents by (optional)",
            <CutoffInput label="Documents cut-off" day={form.docsCutoffDate} time={form.docsCutoffTime} onDay={(day, part) => { set("docsCutoffDate", day || null); if (!day && !part) set("docsCutoffTime", ""); }} onTime={(time) => set("docsCutoffTime", time)} half={!!docsProblem} onHalf={(on) => setHalf((h) => ({ ...h, docsCutoffDate: on }))} />,
            docsProblem ? <span className="text-red-600" role="alert">{docsProblem}</span> : "When the shipping documents must be in.",
          )}
          {field(
            "Departure date (optional)",
            <SailingDayInput label="Departure date" value={form.departureDate} onChange={(day) => set("departureDate", day || null)} half={!!departureProblem} onHalf={(on) => setHalf((h) => ({ ...h, departureDate: on }))} />,
            departureProblem ? <span className="text-red-600" role="alert">{departureProblem}</span> : "The day the sailing leaves. Its exchange rates value the box costs.",
          )}
        </div>
        {warnings.map((words) => (
          <p key={words} className="m-0 text-[13px] text-amber-700" role="status">
            {words}
          </p>
        ))}
        {error && (
          <div role="alert" className="text-[13px] text-red-600">
            {error}
          </div>
        )}
      </div>
    </Modal>
  );
}
