"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Input, Modal, Select, Space, type InputRef } from "antd";
import { GeoSelect } from "@/components/GeoSelect";
import { apiErrorMessage } from "@/lib/api";
import { DROPDOWN_OPTIONS, SERVICE_NAME_HINTS } from "@/lib/columnConfig";
import { useCoLoadingSailings, type CoLoadingService, type CoLoadingServiceNew } from "@/hooks/useCoLoadingServices";
import { useAskToDiscard } from "@/hooks/useAskToDiscard";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import { HINT, LABEL_TEXT, MODAL_TITLE } from "@/styles/ui";
import { DIRECTION_OPTIONS, FREQUENCY_OPTIONS, LANE_LOCK_WORDS, laneLock, type LaneLock, MODE_OPTIONS, serviceNowWords } from "../_lib/services";
import { ChangedMeanwhile } from "./ChangedMeanwhile";
import { SettingsPane } from "./SettingsPane";
import { useMeanwhileForm } from "./useMeanwhileForm";

const EMPTY: CoLoadingServiceNew = {
  name: "",
  serviceName: "",
  frequency: "",
  direction: "import",
  mode: "sea_lcl",
  origin: "",
  destination: "",
  note: "",
};

// New Service: a lane customer service will consolidate on. Its Service Name is picked from the shipments'
// Service Name list (ISHA, Domestic), so the shipments that are its own can come into it from the
// Shipments module later; here the service is only made.
const SERVICE_NAME_OPTIONS = DROPDOWN_OPTIONS["Service Name"]!.map((value) => ({
  value,
  label: value,
}));
// The form of a service as it is now, for its Settings.
const formOf = (service: CoLoadingService): CoLoadingServiceNew => ({
  name: service.name,
  serviceName: service.serviceName,
  frequency: service.frequency,
  direction: service.direction,
  mode: service.mode,
  origin: service.origin,
  destination: service.destination,
  note: service.note,
});

// The sailings of the service being edited: once it has one, its Service Name, direction and mode stay
// (the server refuses a change: they decide its shipments, checklist and money), and they wait while the sailings are
// read or could not be. Its own component, so New Service reads no sailings.
function LaneLockRead({ serviceId, onLock }: { serviceId: string; onLock: (lock: LaneLock) => void }) {
  const lock = laneLock(useCoLoadingSailings(serviceId));
  useEffect(() => onLock(lock), [lock, onLock]);
  return null;
}

/**
 * New Service, and the Service section of Settings for a service that exists (`service`): the same form, filled with
 * what the service is now. Managers and admins only, as the server checks.
 */
export function NewServiceModal({
  open,
  onClose,
  onCreate,
  saving,
  service,
}: {
  open: boolean;
  onClose?: () => void;
  /** `shown`: the service as the form showed it, so a save over a colleague's change since is refused. */
  onCreate: (input: CoLoadingServiceNew, shown: CoLoadingServiceNew) => Promise<CoLoadingService>;
  saving: boolean;
  service?: CoLoadingService;
}) {
  const editing = !!service;
  // The Service section starts from the service as it is now. One read again meanwhile does not undo what is being typed;
  // a field nothing was typed in follows it.
  const edited = useMeanwhileForm<CoLoadingServiceNew>(open, service ? formOf(service) : EMPTY, editing);
  const { form } = edited;
  const [lock, setLock] = useState<LaneLock>("reading");
  const laneLocked = lock !== null;
  const focus = useFocusOnOpen<InputRef>();
  const [error, setError] = useState<string | null>(null);
  // A change answers what the form last said was wrong, so that line goes until the next try.
  const set = <K extends keyof CoLoadingServiceNew>(key: K, value: CoLoadingServiceNew[K]) => {
    edited.set({ [key]: value });
    setError(null);
    ask.stay();
  };

  // Each opening starts without the last one's error line.
  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const close = () => {
    edited.restart();
    setError(null);
    onClose?.();
  };
  // Closing with something typed asks once, and waits while it saves: a refusal is then still seen here.
  const ask = useAskToDiscard({ saving, unsaved: edited.unsaved, onClose: close });
  // One create at a time: Enter pressed twice in the name must not send the service twice (the
  // second would be refused as a name the company has already). A ref, as `saving` only follows a render later.
  const sending = useRef(false);
  const save = async () => {
    if (saving || sending.current) return;
    if (!form.name.trim()) return setError("Give the service a name.");
    if (!form.serviceName) return setError("Pick the Service Name.");
    if (!form.frequency) return setError("Pick the frequency.");
    sending.current = true;
    ask.stay();
    try {
      const kept = await onCreate(form, edited.shown);
      if (editing) edited.saved(formOf(kept));
      else close();
    } catch (err) {
      setError(apiErrorMessage(err));
      edited.refused(apiErrorMessage(err));
    } finally {
      sending.current = false;
    }
  };

  const field = (label: string, input: React.ReactNode, hint?: string) => (
    <label className="flex flex-col gap-1.5">
      <span className={LABEL_TEXT}>{label}</span>
      {input}
      {hint && <span className={HINT}>{hint}</span>}
    </label>
  );

  const fields = (
    <div className={`flex flex-col gap-4 ${editing ? "" : "pt-2"}`}>
      {service && open && <LaneLockRead serviceId={service.id} onLock={setLock} />}
      {field(
        "Name",
        <Input
          ref={focus.ref}
          value={form.name}
          maxLength={80}
          placeholder="e.g. Import from Ningbo"
          onChange={(e) => set("name", e.target.value)}
          onPressEnter={save}
        />,
      )}
      {/* Service Name and how often the service runs, side by side as Direction and Mode are. */}
      <div className="grid grid-cols-2 gap-4 items-start">
        {field(
          "Service Name",
          <Select
            value={form.serviceName || undefined}
            placeholder="Pick a Service Name"
            options={SERVICE_NAME_OPTIONS}
            // Each says what it stands for, as where a shipment's Service Name is picked.
            optionRender={(o) => {
              const hint = SERVICE_NAME_HINTS[String(o.value)];
              return hint ? (
                <span className="flex flex-col leading-tight py-0.5">
                  <span>{o.label}</span>
                  <span className="text-[11px] text-slate-500 whitespace-normal">{hint}</span>
                </span>
              ) : (
                o.label
              );
            }}
            onChange={(v) => set("serviceName", v)}
            disabled={editing && laneLocked}
          />,
          SERVICE_NAME_HINTS[form.serviceName],
        )}
        {field(
          "Frequency",
          <Select
            value={form.frequency || undefined}
            placeholder="How often it runs"
            options={[...FREQUENCY_OPTIONS]}
            onChange={(v) => set("frequency", v)}
          />,
        )}
      </div>
      <div className="grid grid-cols-2 gap-4">
        {field(
          "Direction",
          <Select
            value={form.direction}
            options={[...DIRECTION_OPTIONS]}
            onChange={(v) => set("direction", v)}
            disabled={editing && laneLocked}
          />,
        )}
        {field(
          "Mode",
          <Select
            value={form.mode}
            options={[...MODE_OPTIONS]}
            onChange={(v) => set("mode", v)}
            disabled={editing && laneLocked}
          />,
        )}
      </div>
      <div className="grid grid-cols-2 gap-4">
        {field(
          "Origin",
          <GeoSelect
            kind="place"
            seaports
            allowClear
            value={form.origin}
            onChange={(v) => set("origin", v)}
          />,
        )}
        {field(
          "Destination",
          <GeoSelect
            kind="place"
            seaports
            allowClear
            value={form.destination}
            onChange={(v) => set("destination", v)}
          />,
        )}
      </div>
      {editing && lock !== null && (
        <p className={lock === "failed" ? "m-0 text-[13px] text-red-600" : `${HINT} m-0`} role={lock === "failed" ? "alert" : undefined}>
          {LANE_LOCK_WORDS[lock]}
        </p>
      )}
      {field(
        "Note",
        <Input.TextArea
          value={form.note}
          maxLength={1000}
          autoSize={{ minRows: 2, maxRows: 5 }}
          onChange={(e) => set("note", e.target.value)}
        />,
        "Shown on the service's tile.",
      )}
      <ChangedMeanwhile now={edited.changed.map((key) => serviceNowWords(edited.shown, key))} />
      {error && (
        <div role="alert" className="text-[13px] text-red-600">
          {error}
        </div>
      )}
    </div>
  );

  if (service)
    return (
      <SettingsPane id="service" title="Service" subtitle="What it is called and how it runs." unsaved={edited.unsaved} saving={saving} onSave={() => void save()} onUndo={close}>
        {fields}
      </SettingsPane>
    );
  return (
    <Modal
      open={open}
      title={<span className={MODAL_TITLE}>New Service</span>}
      onCancel={ask.close}
      afterOpenChange={focus.afterOpenChange}
      width={560}
      destroyOnHidden
      footer={
        <Space wrap>
          {ask.leaving && (
            <span className="text-[13px] text-amber-700" role="alert">
              The service is not saved. Close again to discard it.
            </span>
          )}
          <Button onClick={ask.close} disabled={saving}>
            {ask.leaving ? "Discard" : "Cancel"}
          </Button>
          <Button type="primary" loading={saving} onClick={save}>
            Create service
          </Button>
        </Space>
      }
    >
      {fields}
    </Modal>
  );
}
