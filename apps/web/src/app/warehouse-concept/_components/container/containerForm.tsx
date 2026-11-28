"use client";

import { useMemo } from "react";
import { useGateLog } from "@/hooks/useGateLog";
import type { WarehouseContainer } from "@/hooks/useWarehouseRecords";
import type { interfaces } from "@/lib/api/client";
import { PACKINGS } from "@/app/warehouse-concept/gate-log/_lib/gate";
import { TERMS } from "@/app/warehouse-concept/_lib/glossary";
import { addBlocked, EQUIPMENT_TYPES } from "@/app/warehouse-concept/_lib/containerPlan";
import { RecordFormModal, type FieldDef } from "../tabs/shared";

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
 * recorded, changing it is a manager's, with a reason (`locked`).
 */
export function sealField(container: Pick<WarehouseContainer, "direction" | "gateInAt" | "gateOutAt" | "customs"> | undefined): { label: string; locked: boolean } {
  if (!container) return { label: "Seal number (import: the seal on the papers)", locked: false };
  if (container.direction === "Loading") return { label: "Seal number", locked: false };
  return { label: "Seal on the papers", locked: !container.gateOutAt && (!!container.gateInAt || !!container.customs?.unload) };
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

  // A new container's first house: positions that may go into it (either direction; the server
  // takes the container's direction from the position when none is chosen).
  const positionOptions = useMemo(
    () =>
      movements
        .filter((m) => m.warehouseTaskId && (addBlocked(m, "Loading") === null || addBlocked(m, "Unloading") === null))
        .map((m) => ({
          value: m.id,
          label: `${m.positionRef || m.gateRef}${m.customer ? ` — ${m.customer}` : ""} · ${m.visit === "výdej" ? TERMS.outbound : TERMS.inbound}`,
        })),
    [movements],
  );

  const stamped = !!container?.gateInAt;
  const seal = sealField(container);
  const identity: FieldDef[] = [
    { name: "number", label: "Container number", type: "container", required: true, placeholder: "MSCU6119027" },
    ...(container ? [] : [{ name: "movementId", label: "First house (position)", type: "select" as const, options: positionOptions }]),
  ];
  const registerFields: FieldDef[] = [
    ...identity,
    { name: "direction", label: "Loading / unloading", type: "select", options: CONTAINER_DIRECTIONS, required: true },
    { name: "equipment", label: "Equipment", type: "select", options: EQUIPMENT_TYPES },
    { name: "seal", label: seal.label },
    // The server asks it only when the seal really changes; left empty otherwise.
    ...(seal.locked ? [{ name: "sealChangeReason", label: "Why the seal on the papers is changed (a manager's change — the seal on the door is recorded at the customs step)" }] : []),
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
    { name: "masterJob", label: "Master job", section: "Unloading / loading schedule" },
    { name: "carrier", label: "Carrier" },
    { name: "dischargePort", label: "Port of Discharge" },
    { name: "arrivedAt", label: "Arrived at WH", type: "datetime" },
    { name: "houses", label: "Houses expected", type: "number" },
    // A note only: dock slots are booked per position in Dock & Yard (user council W20).
    { name: "dockSlot", label: "Dock slot note", placeholder: "Booked in Dock & Yard" },
    { name: "detentionExpiry", label: "Detention expiry (the job's free time wins)", type: "date" },
    { name: "scheduleStatus", label: "Status", type: "select", options: SCHEDULE_STATUSES },
  ];
  const fields = mode === "register" ? (container ? registerFields : [...registerFields, ...scheduleFields]) : scheduleFields;

  return (
    <RecordFormModal<interfaces.WarehouseContainerInput>
      open
      title={container ? `Container ${container.number}` : "New container"}
      note={
        container
          ? stamped && mode === "register"
            ? "The yard dates follow the container's stamps. A plate entered after the gate-out of an export container is sent to the shipments of its houses."
            : undefined
          : "Houses are added on the container page: the stuffing plan of an export container, the stripping tally of an import one."
      }
      fields={fields}
      initial={container ?? { direction: "Unloading", scheduleStatus: "Scheduled" }}
      saving={saving}
      onCancel={onClose}
      onSubmit={(values) => {
        // A cleared first house means "no house yet".
        const input = "movementId" in values ? { ...values, movementId: values.movementId || null } : values;
        return onSubmit(input);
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
  );
}
