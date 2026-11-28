"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Alert, Dropdown, Input, Modal, Spin, Tooltip } from "antd";
import { CheckCircleOutlined, DownOutlined, MobileOutlined, RightOutlined } from "@ant-design/icons";
import { useWarehouseContainer, useWarehouseContainers, type ContainerStampKind, type WarehouseContainer } from "@/hooks/useWarehouseRecords";
import { useAuth } from "@/lib/auth/AuthContext";
import { useToast } from "@/lib/toast";
import { formatDateTime } from "@/lib/date";
import { ConfirmModal } from "@/components/ConfirmModal";
import { KPI_TILE_CLASS, KpiTile } from "@/components/KpiTile";
import { HINT, LABEL_TEXT, LINK, PAGE_TITLE, REF } from "@/styles/ui";
import { TERMS } from "@/app/warehouse-concept/_lib/glossary";
import { missingRecordText } from "@/app/warehouse-concept/_lib/loadFailure";
import {
  CONTAINER_STAMP_LABEL,
  CONTAINER_STATUS_TONE,
  KIND_LABEL,
  containerKind,
  closeIssuesOf,
  containerStampBlocked,
  containerStampWrites,
  liveSailingFacts,
  overFill,
} from "@/app/warehouse-concept/_lib/containerPlan";
import { Badge, errorMessage, isManager, nf } from "@/app/warehouse-concept/gate-log/_lib/gate";
import { btnDefault, btnPrimary } from "@/app/warehouse-concept/gate-log/_components/job/fields";
import { ReasonModal } from "@/app/warehouse-concept/gate-log/_components/job/ReleaseGatesPanel";
import { Card } from "../tabs/shared";
import { voidNoticeTitle } from "@/app/warehouse-concept/gate-log/_lib/history";
import { ContainerFormModal, type ContainerFormMode } from "./containerForm";
import { FillBar } from "./FillBar";
import { StuffingPlan } from "./StuffingPlan";
import { StrippingTally } from "./StrippingTally";
import { BackLink } from "@/components/BackLink";
import { CustomsStepCard, GateOutIssues, MasterJobLine, VgmCard } from "./ContainerSeam";

// One container and its houses — the container page. Its stamps in strict order (import:
// gate-in → start stripping → gate-out; export: gate-in → close with the seal → gate-out), the
// houses (export: the stuffing plan; import: the stripping tally), totals against the capacity
// of its type, and its log. A manager voids a wrong stamp with a reason, the last one first.

const CONTAINERS_HREF = "/warehouse-concept?tab=containers";

const SEQUENCE: Record<"import" | "export", ContainerStampKind[]> = {
  import: ["gateIn", "strippingStart", "gateOut"],
  export: ["gateIn", "close", "gateOut"],
};
const COLUMN: Record<ContainerStampKind, "gateInAt" | "strippingStartedAt" | "closedAt" | "gateOutAt"> = {
  gateIn: "gateInAt",
  strippingStart: "strippingStartedAt",
  close: "closedAt",
  gateOut: "gateOutAt",
};

export function ContainerDetail({ id }: { id: string }) {
  const router = useRouter();
  const toast = useToast();
  const { user } = useAuth();
  const manager = isManager(user);
  const api = useWarehouseContainer(id);
  const { update: updateRecord, remove, isSaving } = useWarehouseContainers();
  const c = api.container;
  const [form, setForm] = useState<ContainerFormMode | null>(null);
  const [stamping, setStamping] = useState<ContainerStampKind | null>(null);
  const [voiding, setVoiding] = useState<ContainerStampKind | null>(null);
  const [deleting, setDeleting] = useState(false);

  if (api.isLoading) {
    return (
      <div className="flex justify-center p-20">
        <Spin size="large" />
      </div>
    );
  }
  if (!c) {
    return (
      <div className="p-10 text-center text-slate-500">
        {missingRecordText(api.error, "container", "Container not found.")}{" "}
        <Link href={CONTAINERS_HREF} className={LINK}>
          Back to Containers
        </Link>
      </div>
    );
  }

  const kind = containerKind(c.direction);
  const live = liveSailingFacts(c);
  const steps = SEQUENCE[kind].map((k) => ({ kind: k, label: CONTAINER_STAMP_LABEL[k], at: c[COLUMN[k]], blocked: containerStampBlocked(c, k) }));
  const lastDone = [...steps].reverse().find((s) => s.at);
  const by = (k: ContainerStampKind) => [...c.events].reverse().find((e) => e.kind === k)?.by ?? "";

  const doStamp = async (k: ContainerStampKind, extra: { seal?: string; plate?: string; overrideReason?: string } = {}) => {
    try {
      const res = await api.stamp.mutateAsync({ kind: k, ...extra });
      if (res.outcome === "done") toast.success(`${CONTAINER_STAMP_LABEL[k]} stamped — logged on the container${k === "gateOut" && kind === "export" ? " and its houses" : ""}`);
      else toast.info(res.notice || `${CONTAINER_STAMP_LABEL[k]} was already stamped`);
      // The seal could not go back to the Master Job at the close: said, and offered again in the header.
      if (res.outcome === "done" && res.notice) toast.notify({ type: "warning", title: "Seal not sent to the master job", description: res.notice });
      setStamping(null);
    } catch (e) {
      toast.error(errorMessage(e, `Failed to stamp ${CONTAINER_STAMP_LABEL[k]}`));
    }
  };

  return (
    <div className="bg-slate-50 min-h-full">
      <div className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="flex flex-wrap items-start gap-4">
          <div className="flex items-start gap-2 flex-1 min-w-[260px]">
            <div className="min-w-0">
<BackLink href={CONTAINERS_HREF} className="mb-1">Containers</BackLink>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className={`${PAGE_TITLE} ${REF}`}>{c.number}</h1>
                {/* A wrong check digit is usually a typing mistake: shown, never refused (Owl Council 2, T14). */}
                {c.numberCheck === "check_digit" && (
                  <Badge tone="a" title="The last digit is not the check digit of this number (ISO 6346) — it is usually a typing mistake. Compare it with the door of the container.">
                    Check the number
                  </Badge>
                )}
                <Badge tone={kind === "export" ? "i" : "b"}>{KIND_LABEL[kind]}</Badge>
                <Badge tone={CONTAINER_STATUS_TONE[c.status] ?? ""}>{c.status}</Badge>
              </div>
              <div className={`flex flex-wrap items-baseline gap-x-4 gap-y-0.5 ${HINT} mt-1`}>
                <span>
                  Type <span className="font-semibold text-slate-900">{c.equipment || "—"}</span>
                </span>
                {/* An import box's seal is the one on the papers (Test Council S5-03): named so, never taken for the door's. */}
                <span>
                  {kind === "import" ? "Seal on the papers" : "Seal"} <span className={`${REF} font-semibold text-slate-900`}>{c.seal || "—"}</span>
                </span>
                {/* The Master Job the box is (Owl Council 2, L7 / W9), and whether its seal went back. */}
                <MasterJobLine c={c} api={api} />
                {/* The Co-Loading sailing its houses are booked on (read-only, through the shipment). */}
                {c.sailings.length > 0 && (
                  <span>
                    Sailing{" "}
                    {c.sailings.map((s, i) => (
                      <span key={s.sailingId}>
                        {i > 0 && ", "}
                        <Link href={`/co-loading/${s.serviceId}/sailings/${s.sailingId}`} className={`${LINK} font-semibold`}>
                          {s.name || "(no vessel yet)"}
                        </Link>
                      </span>
                    ))}
                  </span>
                )}
                {/* A box made from a Master Job shows the vessel, voyage and booking as the Master Job holds them now
                    (Test Council S5-10: it kept them as they were on the day it was made), and says what it was made with. */}
                {(live.vessel || live.voyage) && (
                  <span>
                    Vessel <span className="font-semibold text-slate-900">{[live.vessel, live.voyage].filter(Boolean).join(" / ")}</span>
                    {live.changed.vessel && <span className="ml-1 text-amber-700">(made with {[c.vessel, c.voyage].filter(Boolean).join(" / ") || "none"})</span>}
                  </span>
                )}
                {(live.bookingNumber || c.mblNumber) && (
                  <span>
                    Booking / MBL <span className={`${REF} font-semibold text-slate-900`}>{[live.bookingNumber, c.mblNumber].filter(Boolean).join(" / ")}</span>
                    {live.changed.booking && <span className="ml-1 text-amber-700">(booking was {c.bookingNumber || "none"})</span>}
                  </span>
                )}
                {c.plate && (
                  <span>
                    {TERMS.plate} <span className={`${REF} font-semibold text-slate-900`}>{c.plate}</span>
                  </span>
                )}
                {c.daysOnYard != null && <span>{c.daysOnYard} days on the yard</span>}
              </div>
            </div>
          </div>

          <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
            {/* Container stamps in strict order; only the next one is primary. */}
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Container stamps">
              {steps.map((s, i) => {
                const first = steps.findIndex((x) => !x.at);
                const next = i === first && !s.blocked;
                return (
                  <Fragment key={s.kind}>
                    {i > 0 && <RightOutlined className="text-[10px] text-slate-300" aria-hidden />}
                    {s.at ? (
                      <StampTag
                        label={s.label}
                        at={s.at}
                        by={by(s.kind)}
                        onVoid={manager ? () => setVoiding(s.kind) : undefined}
                        voidReason={lastDone?.kind === s.kind ? null : "Void the later stamps first"}
                      />
                    ) : (
                      <Tooltip title={s.blocked ?? (next ? undefined : `${steps[first]?.label} first`)}>
                        <span className="inline-flex">
                          <button type="button" className={next ? btnPrimary : btnDefault} disabled={!!s.blocked || (i !== first && s.kind !== "gateOut")} onClick={() => setStamping(s.kind)}>
                            {s.label}
                          </button>
                        </span>
                      </Tooltip>
                    )}
                  </Fragment>
                );
              })}
            </div>
            <Link href={`/warehouse-concept/floor/container/${c.id}`} className={btnDefault} title="The tally / stuffing list on a phone">
              <MobileOutlined /> Floor mode
            </Link>
            <Dropdown
              trigger={["click"]}
              menu={{
                items: [
                  { key: "register", label: "Edit details…", onClick: () => setForm("register") },
                  { key: "schedule", label: "Schedule…", onClick: () => setForm("schedule") },
                  { type: "divider" },
                  { key: "delete", danger: true, label: "Delete…", onClick: () => setDeleting(true) },
                ],
              }}
            >
              <button type="button" className={btnDefault}>
                Actions <DownOutlined className="text-[10px]" />
              </button>
            </Dropdown>
          </div>
        </div>

        {c.shipmentUpdatesWaiting > 0 && (
          <Alert
            className="mt-3"
            type="warning"
            showIcon
            message={`${c.shipmentUpdatesWaiting} shipment update${c.shipmentUpdatesWaiting === 1 ? "" : "s"} from this container not delivered yet`}
            description="They keep retrying. Each house's gate job shows its own update and lets you retry or set it by hand."
          />
        )}
      </div>

      <div className="p-6 space-y-5">
        <Totals c={c} />
        {/* Import: the customs step before stripping (C7). Export: the VGM from the houses (C13 / W7) and what the box may not leave without (C5). */}
        {kind === "import" && <CustomsStepCard c={c} api={api} manager={manager} />}
        {/* A house rolled or taken off in Co-Loading after it was planned or stuffed here (Test Council S5-05). */}
        {kind === "export" && !c.gateOutAt && (c.sailingIssues ?? []).length > 0 && (
          <Alert
            type="warning"
            showIcon
            message={`${c.sailingIssues!.length === 1 ? "A house is" : `${c.sailingIssues!.length} houses are`} no longer on this box's sailing`}
            description={
              <>
                <ul className="m-0 pl-4">
                  {c.sailingIssues!.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
                <p className="m-0 mt-1">Take a planned house off the plan. A stuffed one holds the close and the gate-out: take it out of the box, or a manager says why it goes anyway.</p>
              </>
            }
          />
        )}
        {kind === "export" ? <StuffingPlan c={c} api={api} /> : <StrippingTally c={c} api={api} manager={manager} />}
        {kind === "export" && <VgmCard c={c} api={api} />}
        {kind === "export" && c.closedAt && !c.gateOutAt && <GateOutIssues issues={c.gateOutIssues} manager={manager} />}
        <ContainerHistory c={c} />
      </div>

      {stamping === "gateIn" || stamping === "strippingStart" ? (
        <ConfirmModal
          open
          onClose={() => setStamping(null)}
          onConfirm={() => doStamp(stamping)}
          title={CONTAINER_STAMP_LABEL[stamping]}
          description={`Stamp the ${CONTAINER_STAMP_LABEL[stamping].toLowerCase()} on ${c.number}? The stamp is logged with the time and who; only a manager can void it. ${containerStampWrites(c, stamping)}`}
          confirmLabel={CONTAINER_STAMP_LABEL[stamping]}
          loading={api.stamp.isPending}
        />
      ) : null}
      {(stamping === "close" || stamping === "gateOut") && (
        <SealPlateModal c={c} kind={stamping} manager={manager} saving={api.stamp.isPending} onClose={() => setStamping(null)} onSubmit={(v) => doStamp(stamping, v)} />
      )}

      <ReasonModal
        open={!!voiding}
        title={`Void ${voiding ? CONTAINER_STAMP_LABEL[voiding] : "stamp"}`}
        hint={`Clears the ${voiding ? CONTAINER_STAMP_LABEL[voiding].toLowerCase() : ""} stamp on ${c.number}. Who, when, the old stamp and the reason are logged.`}
        okText="Void stamp"
        danger
        onClose={() => setVoiding(null)}
        onSubmit={async (reason) => {
          try {
            const res = await api.voidStamp.mutateAsync({ kind: voiding!, reason });
            toast.success(`${CONTAINER_STAMP_LABEL[voiding!]} voided — logged on the container`);
            if (res.notice) toast.notify({ type: "warning", title: voidNoticeTitle(res.notice, true), description: res.notice });
          } catch (e) {
            toast.error(errorMessage(e, "Failed to void the stamp"));
            throw e;
          }
        }}
      >
        {voiding === "gateOut" && kind === "export" && (
          <p className="text-xs text-amber-700 mt-0">The houses that left with it come back into the warehouse. The released date this gate-out set on their shipments is taken back by the gate (when the company works in Warehouse Concept).</p>
        )}
      </ReasonModal>

      {form && (
        <ContainerFormModal
          mode={form}
          container={c}
          saving={isSaving}
          onClose={() => setForm(null)}
          onSubmit={async (input) => {
            const res = (await updateRecord(c.id, input)) as { container?: WarehouseContainer } | undefined;
            if (res?.container) api.onContainer(res.container);
          }}
        />
      )}
      <ConfirmModal
        open={deleting}
        onClose={() => setDeleting(false)}
        onConfirm={async () => {
          try {
            await remove(c.id);
            toast.success(`Container ${c.number} deleted`);
            router.push(CONTAINERS_HREF);
          } catch (e) {
            toast.error(errorMessage(e, "Failed to delete the container"));
            setDeleting(false);
          }
        }}
        title="Delete container"
        description={`Delete container ${c.number}? Only a container without stamps and without stuffed or tallied houses can be deleted; its planned houses are taken out of it.`}
        confirmLabel="Delete"
        danger
      />
    </div>
  );
}

function StampTag({ label, at, by, onVoid, voidReason }: { label: string; at: string; by: string; onVoid?: () => void; voidReason: string | null }) {
  const tag = (
    <Badge tone="g" className={onVoid ? "cursor-pointer" : ""}>
      <CheckCircleOutlined />
      <span>
        <span className="font-semibold">{label}</span> <span className="tabular-nums">{formatDateTime(at)}</span>
        {by ? ` · ${by}` : ""}
      </span>
      {onVoid && <DownOutlined className="text-[10px]" />}
    </Badge>
  );
  if (!onVoid) return tag;
  return (
    <Dropdown
      trigger={["click"]}
      menu={{
        items: [
          {
            key: "void",
            danger: true,
            disabled: !!voidReason,
            label: voidReason ? <Tooltip title={voidReason}>Void this stamp…</Tooltip> : "Void this stamp…",
            onClick: onVoid,
          },
        ],
      }}
    >
      <span className="inline-flex">{tag}</span>
    </Dropdown>
  );
}

// The close takes the seal number; the gate-out the truck that takes the container away (its plate
// goes to the shipments of an export container's stuffed houses).
function SealPlateModal({
  c,
  kind,
  manager,
  saving,
  onClose,
  onSubmit,
}: {
  c: WarehouseContainer;
  kind: "close" | "gateOut";
  manager: boolean;
  saving: boolean;
  onClose: () => void;
  onSubmit: (v: { seal?: string; plate?: string; overrideReason?: string }) => void;
}) {
  const [value, setValue] = useState(kind === "close" ? c.seal : c.plate);
  const [reason, setReason] = useState("");
  const close = kind === "close";
  const exportOut = kind === "gateOut" && containerKind(c.direction) === "export";
  // What the export box may not leave without (Owl Council 2, C5 / C13): a manager lets it go with a reason.
  // The close is held the same way by a stuffed house that is no longer on the box's sailing (Test Council S5-05).
  const issues = exportOut ? c.gateOutIssues : close ? closeIssuesOf(c) : [];
  const held = issues.length > 0 && (!manager || reason.trim().length < 5);
  return (
    <Modal
      open
      title={`${CONTAINER_STAMP_LABEL[kind]} — ${c.number}`}
      okText={issues.length && manager ? (close ? "Close it anyway" : "Let it leave anyway") : CONTAINER_STAMP_LABEL[kind]}
      okButtonProps={{ disabled: (close && !value.trim()) || held, danger: exportOut }}
      confirmLoading={saving}
      onCancel={onClose}
      onOk={() => onSubmit(close ? { seal: value.trim(), ...(issues.length ? { overrideReason: reason.trim() } : {}) } : { plate: value.trim(), ...(issues.length ? { overrideReason: reason.trim() } : {}) })}
      destroyOnHidden
    >
      {issues.length > 0 && (
        <div className="mb-3">
          <GateOutIssues issues={issues} manager={manager} what={close ? "close" : "leave"} />
          {manager && (
            <label className="mt-2 flex flex-col gap-1">
              <span className={LABEL_TEXT}>{close ? "Why it is closed anyway (required)" : "Why it leaves anyway (required)"}</span>
              <Input.TextArea aria-label={close ? "Why the container is closed anyway" : "Why the container leaves anyway"} autoSize={{ minRows: 2, maxRows: 4 }} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
          )}
        </div>
      )}
      <p className={`${HINT} mt-0`}>{containerStampWrites(c, kind, close ? "" : value.trim())} The stamp needs a connection and is logged; only a manager can void it.</p>
      <label className="flex flex-col gap-1">
        <span className={LABEL_TEXT}>{close ? "Seal number (required)" : `Truck ${TERMS.plate.toLowerCase()} (optional)`}</span>
        <Input autoFocus value={value} maxLength={close ? 50 : 30} className="tabular-nums" onChange={(e) => setValue(e.target.value)} />
      </label>
    </Modal>
  );
}

function Totals({ c }: { c: WarehouseContainer }) {
  const t = c.totals;
  const over = overFill(t, t, c.equipment);
  const tile =(label: string, value: string, sub?: string) => <KpiTile label={label} value={value} hint={sub} />;
  return (
    <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
      {tile("Houses", String(c.positions.length))}
      {tile(TERMS.pieces, nf(t.pieces))}
      {tile(TERMS.weightKg, nf(t.kg), t.capacityKg ? `of ${nf(t.capacityKg)} kg` : undefined)}
      {/* The volume a box is planned to, as the Co-Loading box meter plans it: a share of the inside volume. */}
      {tile(TERMS.volumeCbm, nf(t.cbm, 2), t.capacityCbm ? `of ${nf(t.capacityCbm, 1)} cbm${t.insideCbm ? ` (${t.planningPct} % of ${nf(t.insideCbm, 1)})` : ""}` : undefined)}
      <div className={`${KPI_TILE_CLASS} col-span-2 md:col-span-1`}>
        <div className={`${LABEL_TEXT} mb-2`}>{TERMS.capacity}</div>
        <FillBar totals={t} />
        {/* Red only past the weight or the inside volume; past the planned fill it is amber and says what still fits (Test Council S5-08). */}
        {over && <div className={`mt-1 text-[11px] font-semibold ${over.level === "over" ? "text-red-600" : "text-amber-700"}`}>{over.text}</div>}
      </div>
    </div>
  );
}

function ContainerHistory({ c }: { c: WarehouseContainer }) {
  const events = [...c.events].reverse();
  return (
    <Card title="History" extra={`${c.events.length} event${c.events.length === 1 ? "" : "s"}`}>
      {events.length === 0 ? (
        <div className="text-xs text-slate-400">Nothing logged yet.</div>
      ) : (
        <ul className="list-none m-0 p-0">
          {events.map((e, i) => (
            <li key={`${e.at}-${i}`} className="py-1.5 border-b border-slate-100 last:border-b-0 text-xs flex flex-wrap gap-x-3">
              <span className="tabular-nums text-slate-500 w-[120px] shrink-0">{formatDateTime(e.at)}</span>
              <span className="font-semibold text-slate-900">{e.label}</span>
              {e.by && <span className="text-slate-500">{e.by}</span>}
              {e.detail && <span className="basis-full pl-[132px] text-[11px] text-slate-500 break-words">{e.detail}</span>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
