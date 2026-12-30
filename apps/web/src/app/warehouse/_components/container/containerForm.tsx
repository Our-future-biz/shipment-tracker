"use client";

import { useMemo, useState } from "react";
import { useGateLog } from "@/hooks/useGateLog";
import type { WarehouseContainer } from "@/hooks/useWarehouseRecords";
import { ErrCode, isAPIError, type interfaces } from "@/lib/api/client";
import { PACKINGS } from "@/app/warehouse/gate-log/_lib/gate";
import { TERMS } from "@/app/warehouse/_lib/glossary";
import { addBlocked, cancelledFirstHouse, candidateCancelled, EQUIPMENT_TYPES, masterJobChanges, masterJobChangesText } from "@/app/warehouse/_lib/containerPlan";
import { sealShown } from "@/app/warehouse/_lib/containerSeam";
import { KEEP_OPEN, RecordFormModal, type FieldDef } from "../tabs/shared";
import { CancelledConfirm } from "./CancelledConfirm";

// The container's record form (Containers tab and the container page): register / details and the
// unloading / loading schedule. The houses are managed on the container page (stuffing plan /
// stripping tally); a new container may take its first house here. The VGM of an export container is
// worked out and sent on its VGM card - the typed VGM form that stood beside it is gone (Test Council
// S5-13: it could say "Submitted" while the card said "Not sent" and the gate-out refused).

export type ContainerFormMode = "register" | "schedule";

export const CONTAINER_DIRECTIONS = [
  { value: "Unloading", label: "Unloading — import, stripped" },
  { value: "Loading", label: "Loading — export, stuffed" },
];
const SCHEDULE_STATUSES = ["Scheduled", "Arrived", "Devanning", "Devanned", "Empty returned"];

/**
 * The words of the seal field (Test Council S5-03). On an import container it is the seal on the
 * papers - what the seal on the door is checked against at the customs step - and says so, so nobody
 * "corrects" it to the seal on the door. Once the container is gated in, or its customs step is
 * recorded, changing it is a manager's, with a reason (`locked`) - as the seal of an export container is
 * from its close until it has gone out.
 */
export function sealField(container: (Pick<WarehouseContainer, "direction" | "gateInAt" | "gateOutAt" | "customs"> & { closedAt?: string | null }) | undefined): { label: string; locked: boolean } {
  if (!container) return { label: "Seal number (import: the seal on the papers)", locked: false };
  if (container.direction === "Loading") return { label: "Seal number", locked: !!container.closedAt && !container.gateOutAt };
  return { label: "Seal on the papers", locked: !container.gateOutAt && (!!container.gateInAt || !!container.customs?.unload) };
}

/**
 * Where the form stands with the seal of an import container:
 * - "masterJob": its Master Job's line names the seal, so it is corrected there and has no field here - until the
 *   stripping has started: the customs step, which reads it from there, is over then;
 * - "hidden": the door seal is still to be read blind (sealShown), so the field stays empty and says why;
 * - "shown": as any other field.
 */
export function sealEntry(container: (Parameters<typeof sealShown>[0] & { gateOutAt: string | null }) | undefined): "shown" | "hidden" | "masterJob" {
  if (!container || container.direction === "Loading" || container.gateOutAt) return "shown";
  if (container.fromMasterJob?.line?.sealNumber.trim() && !container.strippingStartedAt) return "masterJob";
  return sealShown(container) === null && container.seal.trim() ? "hidden" : "shown";
}

/**
 * What a save of the form sends: only what was changed since it was opened, so it never puts back a value a
 * colleague changed meanwhile. A changed seal goes with the one the form was opened with (the server refuses it when
 * the container has another by now) and its reason, as a changed number with its own. `blind`: the seal was not shown at the opening - left empty it is
 * no change.
 */
export function containerChanges(opened: Partial<WarehouseContainer>, blind: boolean, input: interfaces.WarehouseContainerInput): interfaces.WarehouseContainerInput {
  const { sealChangeReason, numberChangeReason, ...values } = input;
  const start = { ...opened, ...(blind ? { seal: "" } : {}) } as Record<string, unknown>;
  const changed: interfaces.WarehouseContainerInput = Object.fromEntries(Object.entries(values).filter(([key, v]) => String(v ?? "") !== String(start[key] ?? "")));
  if (changed.number !== undefined && numberChangeReason?.trim()) changed.numberChangeReason = numberChangeReason;
  if (changed.seal === undefined) return changed;
  return { ...changed, expectedSeal: opened.seal ?? "", ...(sealChangeReason?.trim() ? { sealChangeReason } : {}) };
}

export function ContainerFormModal({
  mode,
  container,
  saving,
  onClose,
  onSubmit,
  onDelete,
}: {
  mode: ContainerFormMode;
  container?: WarehouseContainer;
  saving?: boolean;
  onClose: () => void;
  onSubmit: (input: interfaces.WarehouseContainerInput) => Promise<unknown>;
  onDelete?: () => Promise<unknown>;
}) {
  const { movements } = useGateLog();
  // As the form was opened: the page reads the container again behind it, the typed fields stay (RecordFormModal).
  const [opened, setOpened] = useState(container);
  const [blind] = useState(() => sealEntry(container) !== "shown");
  // A cancelled shipment's position becomes the first house only once the person confirms it: `answer` settles the save.
  const [asking, setAsking] = useState<{ ref: string; answer: (yes: boolean) => void } | null>(null);

  // A new container's first house: positions that may go into it (either direction; the server
  // takes the container's direction from the position when none is chosen). A cancelled shipment's is marked.
  const positionOptions = useMemo(
    () =>
      movements
        .filter((m) => m.warehouseTaskId && (addBlocked(m, "Loading") === null || addBlocked(m, "Unloading") === null))
        .map((m) => ({
          value: m.id,
          label: `${m.positionRef || m.gateRef}${m.customer ? ` — ${m.customer}` : ""} · ${m.visit === "výdej" ? TERMS.outbound : TERMS.inbound}${candidateCancelled({}, m) ? " · cancelled" : ""}`,
        })),
    [movements],
  );

  const stamped = !!container?.gateInAt;
  // Those typed in this form: the direction is Edit details'.
  const changes = container ? masterJobChanges(container).filter((ch) => ch.key !== "direction") : [];
  const seal = sealField(container);
  const entry = sealEntry(container);
  const mczNumber = container?.fromMasterJob ? container.fromMasterJob.mczNumber || container.masterJob : "";
  const identity: FieldDef[] = [
    { name: "number", label: "Container number", type: "container", required: true, placeholder: "MSCU6119027" },
    ...(container?.direction === "Loading" && seal.locked ? [{ name: "numberChangeReason", label: "Why the container number is changed after the close (a manager's change)" }] : []),
    ...(container ? [] : [{ name: "movementId", label: "First house (position)", type: "select" as const, options: positionOptions }]),
  ];
  const registerFields: FieldDef[] = [
    ...identity,
    { name: "direction", label: "Loading / unloading", type: "select", options: CONTAINER_DIRECTIONS, required: true },
    { name: "equipment", label: "Equipment", type: "select", options: EQUIPMENT_TYPES },
    ...(entry === "masterJob" ? [] : [{ name: "seal", label: entry === "hidden" ? "Seal on the papers (hidden until the customs step — type only to change it)" : seal.label }]),
    // The server asks it only when the seal really changes; left empty otherwise.
    ...(seal.locked && entry !== "masterJob"
      ? [
          {
            name: "sealChangeReason",
            label:
              container?.direction === "Loading"
                ? "Why the seal is changed after the close (a manager's change — sent to the master job again)"
                : "Why the seal on the papers is changed (a manager's change — the seal on the door is recorded at the customs step)",
          },
        ]
      : []),
    { name: "bookingNumber", label: "Booking number", section: "Sailing" },
    { name: "mblNumber", label: "MBL number" },
    { name: "vessel", label: "Vessel" },
    { name: "voyage", label: "Voyage" },
    { name: "plate", label: `Truck ${TERMS.plate.toLowerCase()} (takes the container away)` },
    { name: "pieces", label: TERMS.pieces, type: "number", section: "Container figures (FCL)" },
    { name: "packages", label: "Packages", type: "select", options: PACKINGS },
    { name: "weightKg", label: TERMS.weightKg, type: "number" },
    { name: "cbm", label: TERMS.volumeCbm, type: "number", step: 0.01 },
    { name: "note", label: "Note", type: "textarea" },
  ];
  const scheduleFields: FieldDef[] = [
    // A container made from a master job stays that one's; one made by hand may name one, which links nothing.
    ...(container?.fromMasterJob ? [] : [{ name: "masterJob", label: "Master job (a note only — it links nothing)", section: "Unloading / loading schedule" }]),
    { name: "carrier", label: "Carrier", section: "Unloading / loading schedule" },
    { name: "dischargePort", label: "Port of Discharge" },
    { name: "arrivedAt", label: "Arrived at WH", type: "datetime" },
    { name: "houses", label: "Houses expected", type: "number" },
    // A note only: dock slots are booked per position in Dock & Yard (user council W20).
    { name: "dockSlot", label: "Dock slot note", placeholder: "Booked in Dock & Yard" },
    { name: "detentionExpiry", label: "Detention expiry (the job's free time wins)", type: "date" },
    { name: "scheduleStatus", label: "Status", type: "select", options: SCHEDULE_STATUSES },
  ];
  const fields = mode === "register" ? (container ? registerFields : [...registerFields, ...scheduleFields]) : scheduleFields;
  const notes = !container
    ? ["Houses are added on the container page: the stuffing plan of an export container, the stripping tally of an import one."]
    : mode === "register"
      ? [
          stamped ? "The yard dates follow the container's stamps. A plate entered after the gate-out of an export container is sent to the shipments of its houses." : "",
          entry === "masterJob" ? `The seal on the papers comes from master job ${mczNumber}: correct it there, on the container's line.` : "",
          // The page and the list show the master job's (liveSailingFacts); what is typed here is only what the box was made with.
          container.fromMasterJob?.now ? `The booking, MBL, vessel and voyage shown are master job ${mczNumber}'s: correct them there — typed here, they change only what the container was made with.` : "",
        ]
      : [
          mczNumber ? `Made from master job ${mczNumber} — that link does not change here.` : "",
          changes.length > 0 ? `The master job now has ${masterJobChangesText(changes)}.` : "",
        ];

  const answer = (yes: boolean) => {
    asking?.answer(yes);
    setAsking(null);
  };

  return (
    <>
      <RecordFormModal<interfaces.WarehouseContainerInput>
        open
        title={container ? `Container ${container.number}` : "New container"}
        note={notes.filter(Boolean).join(" ") || undefined}
        fields={fields}
        initial={container ? (blind ? { ...container, seal: "" } : container) : { direction: "Unloading", scheduleStatus: "Scheduled" }}
        saving={saving}
        onCancel={onClose}
        onSubmit={async (values) => {
          if (!opened) {
            // A cleared first house means "no house yet".
            const input = "movementId" in values ? { ...values, movementId: values.movementId || null } : values;
            // Declined, nothing is saved and the form stays as typed.
            const cancelled = cancelledFirstHouse(movements, input.movementId);
            if (cancelled && !(await new Promise<boolean>((settle) => setAsking({ ref: cancelled, answer: settle })))) return KEEP_OPEN;
            return onSubmit(input);
          }
          const changes = containerChanges(opened, blind, values);
          if (Object.keys(changes).length === 0) return;
          try {
            await onSubmit(changes);
          } catch (e) {
            // The refusal names the seal the container has now: the next save is judged against that one.
            const now: unknown = isAPIError(e) && e.code === ErrCode.Aborted ? e.details?.seal : undefined;
            if (typeof now === "string") setOpened({ ...opened, seal: now });
            throw e;
          }
        }}
        onDelete={onDelete}
        // The first house sets the direction: outbound cargo is stripped from an import container,
        // inbound cargo stuffed into an export one.
        onValuesChange={(changed, set) => {
          const m = changed.movementId ? movements.find((x) => x.id === changed.movementId) : undefined;
          if (m) set({ direction: m.visit === "výdej" ? "Unloading" : "Loading" });
        }}
        okText={container ? "Save" : "Create"}
      />
      <CancelledConfirm open={!!asking} refs={asking ? [asking.ref] : []} loading={false} onClose={() => answer(false)} onConfirm={() => answer(true)} />
    </>
  );
}
