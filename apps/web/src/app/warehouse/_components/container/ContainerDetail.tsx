"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Alert, Dropdown, Spin, Tooltip } from "antd";
import { CheckCircleOutlined, DownOutlined, MobileOutlined, RightOutlined } from "@ant-design/icons";
import { useWarehouseContainer, useWarehouseContainers, type ContainerStampKind, type WarehouseContainer } from "@/hooks/useWarehouseRecords";
import { useAuth } from "@/lib/auth/AuthContext";
import { useToast } from "@/lib/toast";
import { boxPlanHref } from "@/lib/warehouseHand";
import { formatDateTime } from "@/lib/date";
import { ConfirmModal } from "@/components/ConfirmModal";
import { KPI_TILE_CLASS, KpiTile } from "@/components/KpiTile";
import { HINT, LABEL_TEXT, LINK, PAGE_TITLE, REF } from "@/styles/ui";
import { TERMS } from "@/app/warehouse/_lib/glossary";
import { missingRecordText } from "@/app/warehouse/_lib/loadFailure";
import {
  CONTAINER_STAMP_LABEL,
  CONTAINER_STATUS_TONE,
  KIND_LABEL,
  containerKind,
  containerStampBlocked,
  containerStampWrites,
  countedHouses,
  liveSailingFacts,
  masterJobChanges,
  overFill,
  yardDays,
} from "@/app/warehouse/_lib/containerPlan";
import { Badge, errorMessage, isManager, nf } from "@/app/warehouse/gate-log/_lib/gate";
import { btnDefault, btnPrimary } from "@/app/warehouse/gate-log/_components/job/fields";
import { ReasonModal } from "@/app/warehouse/gate-log/_components/job/ReleaseGatesPanel";
import { Card } from "../tabs/shared";
import { voidNoticeTitle, voidNoticeType } from "@/app/warehouse/gate-log/_lib/history";
import { ContainerFormModal, type ContainerFormMode } from "./containerForm";
import { FillBar } from "./FillBar";
import { StuffingPlan } from "./StuffingPlan";
import { StrippingTally } from "./StrippingTally";
import { BackLink } from "@/components/BackLink";
import { CustomsStepCard, GateOutIssues, MasterJobLine, SealPlateModal, VgmCard } from "./ContainerSeam";
import { eventShown, sealNoticeWords, sealShown } from "@/app/warehouse/_lib/containerSeam";

// One container and its houses — the container page. Its stamps in strict order (import:
// gate-in → start stripping → gate-out; export: gate-in → close with the seal → gate-out), the
// houses (export: the stuffing plan; import: the stripping tally), totals against the capacity
// of its type, and its log. A manager voids a wrong stamp with a reason, the last one first.

const CONTAINERS_HREF = "/warehouse?tab=containers";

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
  // Why the server refused the close or the gate-out: shown in its dialog, with the manager's reason field.
  const [refused, setRefused] = useState("");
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
  const seal = sealShown(c);
  const live = liveSailingFacts(c);
  const changes = masterJobChanges(c);
  const steps = SEQUENCE[kind].map((k) => ({ kind: k, label: CONTAINER_STAMP_LABEL[k], at: c[COLUMN[k]], blocked: containerStampBlocked(c, k) }));
  const lastDone = [...steps].reverse().find((s) => s.at);
  const by = (k: ContainerStampKind) => [...c.events].reverse().find((e) => e.kind === k)?.by ?? "";

  const doStamp = async (k: ContainerStampKind, extra: { seal?: string; plate?: string; overrideReason?: string; issuesSeen?: string[] } = {}) => {
    try {
      const res = await api.stamp.mutateAsync({ kind: k, ...extra });
      if (res.outcome === "done") toast.success(`${CONTAINER_STAMP_LABEL[k]} stamped — logged on the container${k === "gateOut" && kind === "export" ? " and its houses" : ""}`);
      else toast.info(res.notice || `${CONTAINER_STAMP_LABEL[k]} was already stamped`);
      // The seal could not go back to the Master Job at the close: the server's sentence says why and what to do; it is offered again in the header.
      if (res.outcome === "done" && res.notice) toast.warning(sealNoticeWords(res.notice, false));
      setStamping(null);
      setRefused("");
    } catch (e) {
      const said = errorMessage(e, `Failed to stamp ${CONTAINER_STAMP_LABEL[k]}`);
      setRefused(said);
      toast.error(said);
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
                  {c.fromMasterJob?.line?.otherType && <span className="ml-1 text-amber-700">(master job says {c.fromMasterJob.line.otherType})</span>}
                </span>
                {/* An import box's seal is the one on the papers (Test Council S5-03): named so, never taken for the door's -
                    and not named at all before the customs step, whose door seal is read blind. */}
                <span>
                  {kind === "import" ? "Seal on the papers" : "Seal"}{" "}
                  {seal === null ? <span>— compared with the door at the customs step</span> : <span className={`${REF} font-semibold text-slate-900`}>{seal || "—"}</span>}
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
                    {/* How the box is to be stuffed (Council Outlay 19, W7): the plan saved last for that sailing. */}
                    {kind === "export" && (
                      <>
                        {" "}
                        ·{" "}
                        <Link href={boxPlanHref(c.id)} className={`${LINK} font-semibold`}>
                          Loading plan
                        </Link>
                      </>
                    )}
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
                {(live.bookingNumber || live.mblNumber || live.changed.booking || live.changed.mbl) && (
                  <span>
                    Booking / MBL <span className={`${REF} font-semibold text-slate-900`}>{[live.bookingNumber, live.mblNumber].filter(Boolean).join(" / ") || "—"}</span>
                    {live.changed.booking && <span className="ml-1 text-amber-700">(booking was {c.bookingNumber || "none"})</span>}
                    {live.changed.mbl && <span className="ml-1 text-amber-700">(MBL was {c.mblNumber || "none"})</span>}
                  </span>
                )}
                {c.plate && (
                  <span>
                    {TERMS.plate} <span className={`${REF} font-semibold text-slate-900`}>{c.plate}</span>
                  </span>
                )}
                {c.daysOnYard != null && <span>{yardDays(c.daysOnYard)}</span>}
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
            <Link href={`/warehouse/floor/container/${c.id}`} className={btnDefault} title="The tally / stuffing list on a phone">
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
        {/* Changed on the master job after the container was made from it: the container keeps what it was made with. */}
        {changes.length > 0 && (
          <Alert
            type="warning"
            showIcon
            message={`Master job ${c.fromMasterJob?.mczNumber || c.masterJob} has changed since this container was made`}
            description={
              <>
                <ul className="m-0 pl-4">
                  {changes.map((ch) => (
                    <li key={ch.key}>
                      {ch.label}: <span className="font-semibold">{ch.masterJob}</span> on the master job, <span className="font-semibold">{ch.here || "none"}</span> here
                    </li>
                  ))}
                </ul>
                <p className="m-0 mt-1">
                  Nothing is changed here by itself.
                  {changes.some((ch) => ch.key !== "direction") && " Correct the port and the carrier in Actions, Schedule…"}
                  {changes.some((ch) => ch.key === "direction") &&
                    (c.gateInAt
                      ? " The container is gated in, so its direction no longer changes: a manager can void the gate-in first."
                      : " Correct the direction in Actions, Edit details…, once no houses are in the container.")}
                </p>
              </>
            }
          />
        )}
        {/* A house rolled or taken off in Co-Loading after it was planned or stuffed here (Test Council S5-05). */}
        {!c.gateOutAt && (c.sailingIssues ?? []).length > 0 && (
          <Alert
            type="warning"
            showIcon
            message={`Check the houses against this container's ${kind === "import" ? "master job" : c.fromMasterJob ? "sailing and master job" : "sailing"}`}
            description={
              <>
                <ul className="m-0 pl-4">
                  {c.sailingIssues!.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
                <p className="m-0 mt-1">
                  {kind === "import"
                    ? "Taken off the master job, or its line changed, since they were added here. Take a house that is not in the box out of the container; one that is belongs on the master job's line."
                    : "Take a planned house off the plan. A stuffed one holds the close and the gate-out: take it out of the box, or a manager says why it goes anyway."}
                </p>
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
          // A failed stamp's refusal is this dialog's: it is not shown in the next one.
          onClose={() => { setStamping(null); setRefused(""); }}
          onConfirm={() => doStamp(stamping)}
          title={CONTAINER_STAMP_LABEL[stamping]}
          description={`Stamp the ${CONTAINER_STAMP_LABEL[stamping].toLowerCase()} on ${c.number}? The stamp is logged with the time and who; only a manager can void it. ${containerStampWrites(c, stamping)}`}
          confirmLabel={CONTAINER_STAMP_LABEL[stamping]}
          loading={api.stamp.isPending}
        />
      ) : null}
      {(stamping === "close" || stamping === "gateOut") && (
        <SealPlateModal c={c} kind={stamping} manager={manager} saving={api.stamp.isPending} refused={refused} onClose={() => { setStamping(null); setRefused(""); }} onSubmit={(v) => doStamp(stamping, v)} />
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
            if (res.notice) toast.notify({ type: voidNoticeType(res.notice), title: voidNoticeTitle(res.notice, true), description: res.notice });
          } catch (e) {
            toast.error(errorMessage(e, "Failed to void the stamp"));
            throw e;
          }
        }}
      >
        {voiding === "gateOut" && kind === "export" && (
          <p className="text-xs text-amber-700 mt-0">The houses that left with it come back into the warehouse. The released date this gate-out set on their shipments is taken back by the gate.</p>
        )}
      </ReasonModal>

      {form && (
        <ContainerFormModal
          mode={form}
          container={c}
          saving={isSaving}
          onClose={() => setForm(null)}
          onSubmit={async (input) => {
            const res = (await updateRecord(c.id, input).catch(async (e: unknown) => {
              // Closed or changed by a colleague since the form was opened: read again, so the form asks the reason it needs now.
              await api.reload();
              throw e;
            })) as { container?: WarehouseContainer; notice?: string } | undefined;
            if (res?.container) api.onContainer(res.container);
            // A closed box's new seal is sent to its Master Job by the save: the server says why it could not be, and what to do.
            if (res?.notice) toast.warning(sealNoticeWords(res.notice, false));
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
    <Badge tone="g" className={`max-sm:max-w-full max-sm:!whitespace-normal ${onVoid ? "cursor-pointer" : ""}`}>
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

function Totals({ c }: { c: WarehouseContainer }) {
  const t = c.totals;
  const over = overFill(t, t, c.equipment);
  const counted = countedHouses(c.positions).length;
  const tile =(label: string, value: string, sub?: string) => <KpiTile label={label} value={value} hint={sub} />;
  return (
    <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
      {tile("Houses", String(counted), counted < c.positions.length ? `without ${c.positions.length - counted} cancelled` : undefined)}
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
  // The papers seal is not named here either before the customs step (S5-03).
  const events = [...c.events].reverse().map((e) => eventShown(e, sealShown(c) === null));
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
