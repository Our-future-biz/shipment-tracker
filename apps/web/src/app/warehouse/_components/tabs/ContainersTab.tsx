"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PlusOutlined } from "@ant-design/icons";
import { AppGrid, type AppGridColumn } from "@/components/AppGrid";
import { LoadFailed } from "@/components/LoadFailed";
import { useWarehouseContainers, type WarehouseContainer } from "@/hooks/useWarehouseRecords";
import { formatDate, formatDateTime } from "@/lib/date";
import { Badge } from "@/app/warehouse/gate-log/_lib/gate";
import { TERMS } from "@/app/warehouse/_lib/glossary";
import { CONTAINER_STATUSES, CONTAINER_STATUS_TONE, EQUIPMENT_TYPES, KIND_LABEL, containerKind, countedHouses, fillPct, liveSailingFacts } from "@/app/warehouse/_lib/containerPlan";
import { kgWords, sealShown } from "@/app/warehouse/_lib/containerSeam";
import { ContainerFormModal, type ContainerFormMode } from "../container/containerForm";
import { FromMasterJobModal } from "../container/FromMasterJobModal";
import { FillBar } from "../container/FillBar";
import { BulkDeleteButton, dim, nf } from "./shared";
import { BTN, BTN_PRIMARY, REF } from "@/styles/ui";

// Containers: one container, many positions (houses). An import container (Unloading) is stripped
// and its houses tallied; an export container (Loading) is stuffed from a plan of inbound
// positions. The list shows each container with its houses' totals against its capacity; a row
// opens the container page (houses, stamps, log).

/** The yard date of a stamp, or the typed date from before the stamps. */
const yardDate = (at: string | null, typed: string) => (at ? formatDateTime(at) : formatDate(typed));

export const containerHref = (id: string) => `/warehouse/containers/${id}`;

const vesselOf = (c: WarehouseContainer) => {
  const live = liveSailingFacts(c);
  return [live.vessel, live.voyage].filter(Boolean).join(" / ");
};
const bookingOf = (c: WarehouseContainer) => {
  const live = liveSailingFacts(c);
  return [live.bookingNumber, live.mblNumber].filter(Boolean).join(" / ");
};
const positionsOf = (c: WarehouseContainer) => c.positions.map((h) => `${h.positionRef || h.gateRef}${h.cancelled ? " (cancelled)" : ""}`).join(", ");
/** The Master Job it was made from, or the one noted on it. */
const masterJobOf = (c: WarehouseContainer) => c.fromMasterJob?.mczNumber || c.masterJob;

export function ContainersTab() {
  const router = useRouter();
  const { items, isLoading, loadError, retry, create, remove, isSaving } = useWarehouseContainers();
  const [creating, setCreating] = useState<ContainerFormMode | null>(null);
  const [fromMasterJob, setFromMasterJob] = useState(false);

  const columns: AppGridColumn<WarehouseContainer>[] = [
    {
      key: "number",
      title: "Container",
      width: 160,
      text: (c) => c.number,
      sorter: (a, b) => a.number.localeCompare(b.number),
      // A real link to the container page, as the row opens it (user council W15: the bold blue
      // number read as a link and did nothing when clicked).
      render: (_, c) => (
        <Link href={containerHref(c.id)} onClick={(e) => e.stopPropagation()} className={`${REF} font-bold !text-indigo-600 hover:underline`}>
          {c.number}
        </Link>
      ),
    },
    {
      key: "kind",
      title: "Kind",
      width: 140,
      text: (c) => KIND_LABEL[containerKind(c.direction)],
      filterOptions: Object.values(KIND_LABEL),
      render: (_, c) => <Badge tone={containerKind(c.direction) === "export" ? "i" : "b"}>{KIND_LABEL[containerKind(c.direction)]}</Badge>,
    },
    {
      key: "status",
      title: "Status",
      width: 110,
      text: (c) => c.status,
      filterOptions: [...CONTAINER_STATUSES],
      render: (_, c) => <Badge tone={CONTAINER_STATUS_TONE[c.status] ?? ""}>{c.status}</Badge>,
    },
    {
      key: "equipment",
      title: "Equipment",
      width: 130,
      text: (c) => c.equipment,
      filterOptions: EQUIPMENT_TYPES,
      // Another type on the Master Job's line now: said here as on the container page.
      render: (_, c) => (
        <>
          {dim(c.equipment)}
          {c.fromMasterJob?.line?.otherType && <div className="text-xs text-amber-700">master job says {c.fromMasterJob.line.otherType}</div>}
        </>
      ),
    },
    {
      key: "houses",
      title: "Houses",
      width: 90,
      align: "right",
      // Without the cancelled ones, as the totals beside it.
      text: (c) => String(countedHouses(c.positions).length),
      sorter: (a, b) => countedHouses(a.positions).length - countedHouses(b.positions).length,
      render: (_, c) => (countedHouses(c.positions).length ? <span className="tabular-nums font-semibold text-slate-900">{countedHouses(c.positions).length}</span> : dim("")),
    },
    {
      key: "housesList",
      title: "Positions",
      width: 220,
      text: positionsOf,
      render: (_, c) => dim(positionsOf(c)),
    },
    {
      key: "pieces",
      title: TERMS.pieces,
      width: 80,
      align: "right",
      text: (c) => String(c.totals.pieces || ""),
      sorter: (a, b) => a.totals.pieces - b.totals.pieces,
      render: (_, c) => dim(c.totals.pieces ? nf(c.totals.pieces) : ""),
    },
    {
      key: "kg",
      title: TERMS.weightKg,
      width: 100,
      align: "right",
      text: (c) => String(c.totals.kg || ""),
      sorter: (a, b) => a.totals.kg - b.totals.kg,
      render: (_, c) => dim(c.totals.kg ? nf(c.totals.kg) : ""),
    },
    {
      key: "cbm",
      title: TERMS.volumeCbm,
      width: 90,
      align: "right",
      text: (c) => String(c.totals.cbm || ""),
      sorter: (a, b) => a.totals.cbm - b.totals.cbm,
      render: (_, c) => dim(c.totals.cbm ? nf(c.totals.cbm, 2) : ""),
    },
    {
      key: "fill",
      title: "Fill",
      width: 130,
      text: (c) => (fillPct(c.totals) == null ? "" : `${fillPct(c.totals)} %`),
      sorter: (a, b) => (fillPct(a.totals) ?? -1) - (fillPct(b.totals) ?? -1),
      render: (_, c) => <FillBar totals={c.totals} compact />,
    },
    // An import box's papers seal is not listed before its customs step: the door seal is read blind there (S5-03).
    { key: "seal", title: "Seal", width: 120, text: (c) => sealShown(c) ?? "", render: (_, c) => dim(sealShown(c) ?? "") },
    {
      key: "gateIn",
      title: TERMS.containerGateIn,
      width: 140,
      text: (c) => c.gateInAt ?? c.gatedIn,
      sorter: (a, b) => (a.gateInAt ?? a.gatedIn ?? "").localeCompare(b.gateInAt ?? b.gatedIn ?? ""),
      render: (_, c) => dim(yardDate(c.gateInAt, c.gatedIn)),
    },
    {
      key: "gateOut",
      title: TERMS.containerGateOut,
      width: 140,
      text: (c) => c.gateOutAt ?? c.gatedOut,
      sorter: (a, b) => (a.gateOutAt ?? a.gatedOut ?? "").localeCompare(b.gateOutAt ?? b.gatedOut ?? ""),
      render: (_, c) => dim(yardDate(c.gateOutAt, c.gatedOut)),
    },
    {
      key: "vessel",
      title: "Vessel / voyage",
      width: 160,
      // As the container page: a box made from a Master Job shows what the Master Job holds now.
      text: vesselOf,
      render: (_, c) => dim(vesselOf(c)),
    },
    {
      key: "booking",
      title: "Booking / MBL",
      width: 160,
      text: bookingOf,
      render: (_, c) => dim(bookingOf(c)),
    },
    { key: "masterJob", title: "Master job", width: 170, text: masterJobOf, render: (_, c) => dim(masterJobOf(c)) },
    {
      key: "updatesWaiting",
      title: "Shipment updates waiting",
      width: 120,
      align: "right",
      defaultVisible: false,
      text: (c) => String(c.shipmentUpdatesWaiting || ""),
      render: (_, c) => (c.shipmentUpdatesWaiting ? <Badge tone="a">{c.shipmentUpdatesWaiting}</Badge> : dim("")),
    },
    { key: "carrier", title: "Carrier", width: 130, defaultVisible: false, text: (c) => c.carrier, render: (_, c) => dim(c.carrier) },
    {
      // The VGM as it was sent from the container's VGM card (Test Council S5-13: the column showed the tare plus a
      // typed cargo weight, another figure than the one sent).
      key: "vgm",
      title: "VGM sent",
      width: 130,
      align: "right",
      defaultVisible: false,
      text: (c) => (c.vgm.sent ? String(c.vgm.sent.kg) : ""),
      // As the VGM card and the record say it, to the tenth of a kg (WHC-1698).
      render: (_, c) => (c.vgm.sent ? c.vgm.sentDiffers ? <Badge tone="r" title="The box weighs another figure now — send the VGM again">{kgWords(c.vgm.sent.kg)} · changed</Badge> : dim(kgWords(c.vgm.sent.kg)) : dim("")),
    },
    { key: "plate", title: TERMS.plate, width: 110, defaultVisible: false, text: (c) => c.plate, render: (_, c) => dim(c.plate) },
    { key: "note", title: "Note", width: 220, defaultVisible: false, text: (c) => c.note, render: (_, c) => dim(c.note) },
  ];

  const bulkDelete = (selected: WarehouseContainer[], clear: () => void) => (
    <BulkDeleteButton
      rows={selected}
      clear={clear}
      nouns={["container", "containers"]}
      label={(c) => c.number}
      warning="A container with stamps, stuffed or tallied houses is not deleted."
      remove={(c) => remove(c.id)}
    />
  );

  return (
    <div className="flex flex-col gap-5">
      <AppGrid<WarehouseContainer>
        searchPlaceholder="Search container, seal, position, vessel, booking, master job…"
        actions={
          <span className="flex flex-wrap gap-2">
            {/* One box, one record (Owl Council 2, L7): made from the Master Job's container line, nothing typed again. */}
            <button type="button" className={BTN} onClick={() => setFromMasterJob(true)}>
              From a master job…
            </button>
            <button type="button" className={BTN_PRIMARY} onClick={() => setCreating("register")}>
              <PlusOutlined /> Container
            </button>
          </span>
        }
        columns={columns}
        rows={items}
        rowKey={(c) => c.id}
        loading={isLoading}
        onRowClick={(c) => router.push(containerHref(c.id))}
        bulkActions={bulkDelete}
        storageKey="warehouse:containers:v2"
        exportFilePrefix="containers"
        emptyText={loadError ? <LoadFailed what="the containers" error={loadError} onRetry={retry} /> : "No containers recorded yet."}
      />

      <FromMasterJobModal open={fromMasterJob} onClose={() => setFromMasterJob(false)} onCreated={(id) => router.push(containerHref(id))} />

      {creating && (
        <ContainerFormModal
          mode={creating}
          saving={isSaving}
          onClose={() => setCreating(null)}
          onSubmit={async (input) => {
            const res = (await create(input)) as { container?: WarehouseContainer } | undefined;
            if (res?.container) router.push(containerHref(res.container.id));
          }}
        />
      )}
    </div>
  );
}
