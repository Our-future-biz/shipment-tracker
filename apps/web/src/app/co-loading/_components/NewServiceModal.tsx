"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Input, Modal, Select, Space, type InputRef } from "antd";
import { GeoSelect } from "@/components/GeoSelect";
import { apiErrorMessage } from "@/lib/api";
import { DROPDOWN_OPTIONS, SERVICE_NAME_HINTS } from "@/lib/columnConfig";
import { useCoLoadingSailings, type CoLoadingService, type CoLoadingServiceNew } from "@/hooks/useCoLoadingServices";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import { HINT, LABEL_TEXT, MODAL_TITLE } from "@/styles/ui";
import { DIRECTION_OPTIONS, FREQUENCY_OPTIONS, MODE_OPTIONS, serviceNowWords } from "../_lib/services";
import { ChangedMeanwhile } from "./ChangedMeanwhile";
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
// The form of a service as it is now, for Edit service.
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
// (the server refuses a change: they decide its shipments, checklist and money). Its own component,
// so New Service reads no sailings.
function LaneLock({ serviceId, onLocked }: { serviceId: string; onLocked: (locked: boolean) => void }) {
  const { sailings, isLoading } = useCoLoadingSailings(serviceId);
  const locked = isLoading || sailings.length > 0;
  useEffect(() => onLocked(locked), [locked, onLocked]);
  return null;
}

/**
 * New Service, and Edit service for a service that exists (`service`): the same form, filled with what
 * the service is now. Managers and admins only, as the server checks.
 */
export function NewServiceModal({
  open,
  onClose,
  onCreate,
  saving,
  service,
}: {
  open: boolean;
  onClose: () => void;
  /** `shown`: the service as the form showed it, so a save over a colleague's change since is refused. */
  onCreate: (input: CoLoadingServiceNew, shown: CoLoadingServiceNew) => Promise<CoLoadingService>;
  saving: boolean;
  service?: CoLoadingService;
}) {
  const editing = !!service;
  // Edit service starts from the service as it is now, only as it opens: one read again while it is open must not
  // undo what is being typed.
  const edited = useMeanwhileForm<CoLoadingServiceNew>(open, service ? formOf(service) : EMPTY);
  const { form } = edited;
  const [laneLocked, setLaneLocked] = useState(false);
  const focus = useFocusOnOpen<InputRef>();
  const [error, setError] = useState<string | null>(null);
  // A change answers what the form last said was wrong, so that line goes until the next try.
  const set = <K extends keyof CoLoadingServiceNew>(key: K, value: CoLoadingServiceNew[K]) => {
    edited.set({ [key]: value });
    setError(null);
  };

  // Each opening starts without the last one's error line.
  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const close = () => {
    edited.restart();
    setError(null);
    onClose();
  };
  // One create at a time: Enter pressed twice in the name must not send the service twice (the
  // second would be refused as a name the company has already). A ref, as `saving` only follows a render later.
  const sending = useRef(false);
  const save = async () => {
    if (saving || sending.current) return;
    if (!form.name.trim()) return setError("Give the service a name.");
    if (!form.serviceName) return setError("Pick the Service Name.");
    if (!form.frequency) return setError("Pick the frequency.");
    sending.current = true;
    try {
      await onCreate(form, edited.shown);
      close();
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

  return (
    <Modal
      open={open}
      title={<span className={MODAL_TITLE}>{editing ? "Edit service" : "New Service"}</span>}
      onCancel={close}
      afterOpenChange={focus.afterOpenChange}
      width={560}
      destroyOnHidden
      footer={
        <Space>
          <Button onClick={close}>Cancel</Button>
          <Button type="primary" loading={saving} onClick={save}>
            {editing ? "Save changes" : "Create service"}
          </Button>
        </Space>
      }
    >
      <div className="flex flex-col gap-4 pt-2">
        {service && open && <LaneLock serviceId={service.id} onLocked={setLaneLocked} />}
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
        {editing && laneLocked && (
          <p className={`${HINT} m-0`}>
            The Service Name, direction and mode stay as they are once the service has sailings: they decide its shipments, checklist and money. For
            another lane, close this service and create a new one.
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
    </Modal>
  );
}
