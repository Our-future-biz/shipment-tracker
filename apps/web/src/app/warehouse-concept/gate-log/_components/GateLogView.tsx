"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Switch, Tooltip } from "antd";
import { MobileOutlined, PrinterOutlined } from "@ant-design/icons";
import { AppGrid, type AppGridColumn } from "@/components/AppGrid";
import { ConfirmModal } from "@/components/ConfirmModal";
import { useToast } from "@/lib/toast";
import { followAllText, useFollowAllShipments, useGateLog, type GateMovement, type GateStampKind, useStampMovement } from "@/hooks/useGateLog";
import { getCellConditionalStyle } from "@/lib/columnConfig";
import { reportBulk, runBulk } from "@/app/warehouse-concept/_components/tabs/shared";
import { DIRECTIONS, RELEASE_GATES_VALUES, TERMS, directionOf, releaseGatesText } from "@/app/warehouse-concept/_lib/glossary";
import { formatDateTime } from "@/lib/date";
import { useUrlParam } from "@/hooks/useUrlParam";
import { Badge, CUSTOMS_STATUSES, GATE_STATUSES, OPERATION_TYPES, PACKINGS, isFcl, isLcl, isManager, nf } from "../_lib/gate";
import { useAuth } from "@/lib/auth/AuthContext";
import { PrintLabelsModal } from "./PrintLabelsModal";
import { ExpectedTodayPanel } from "./ExpectedTodayPanel";
import { ScanBox } from "./ScanBox";
import { gateSteps } from "../_lib/steps";
import { skippedText, skippingPaymentStops } from "../_lib/bulkStamps";
import { api } from "@/lib/api";
import { announcedOf, announcedPlatesOf, notedOf } from "../_lib/releaseProof";
import { HandoverModal, type HandoverInput } from "@/app/warehouse-concept/_components/HandoverModal";
import { shipmentOwnerOf } from "../_lib/owner";
import { cleanMrn, mrnMissing } from "../_lib/customsMrn";
import { OwnerCell } from "./OwnerCell";
import { BTN, BTN_PRIMARY, EMPTY, LABEL_TEXT, REF } from "@/styles/ui";

type BubbleId = "attention" | "lcl" | "fcl";

// Cells render like the Shipments grid: plain slate text, a light "—" when empty, the
// reference in bold indigo with even figures (REF), and status colour as a light cell tint (same rules).
const dim = (v: string) => (v ? <span className="text-slate-700">{v}</span> : <span className={EMPTY}>—</span>);
const num = (v: string) => <span className="text-slate-700 tabular-nums">{v}</span>;
const tint = (column: string, value: string) => {
  const bg = getCellConditionalStyle(column, value, {})?.backgroundColor;
  return bg ? { style: { backgroundImage: `linear-gradient(${bg}, ${bg})` } } : {};
};
const shownMrn = (r: GateMovement) => (cleanMrn(r.mrn) ? r.mrn.trim() : cleanMrn(r.departureMrn) ? r.departureMrn.trim() : "");
const RELEASE_TEXT_TONE: Record<string, string> = {
  [TERMS.clear]: "font-medium text-emerald-600",
  [TERMS.released]: "font-medium text-emerald-600",
  [TERMS.blocked]: "font-medium text-red-600",
};

// A stamp whose shipment update has not gone through yet (retrying) or stopped (failed).
function ShipmentUpdateBadge({ m }: { m: GateMovement }) {
  const u = m.shipmentUpdate;
  if (!u) return null;
  const what = u.what.join(", ") || "warehouse dates";
  return u.state === "pending" ? (
    <Badge tone="a" title={`Shipment not updated yet — retrying (${what})`}>
      Retrying
    </Badge>
  ) : (
    <Badge tone="r" title={`Shipment not updated (${what}) — set it in Shipments by hand`}>
      Not updated
    </Badge>
  );
}

// Archived records (Show archived): when, who and why first.
const ARCHIVED_COLUMNS: AppGridColumn<GateMovement>[] = [
  { key: "archivedAt", title: "Archived", width: 150, text: (r) => (r.archivedAt ? formatDateTime(r.archivedAt) : ""), render: (_, r) => dim(r.archivedAt ? formatDateTime(r.archivedAt) : "") },
  { key: "archivedBy", title: "Archived by", width: 140, text: (r) => r.archivedBy, render: (_, r) => dim(r.archivedBy) },
  {
    key: "archiveReason",
    title: "Reason",
    width: 240,
    text: (r) => r.archiveReason || "Deleted before archiving existed",
    render: (_, r) => (r.archiveReason ? dim(r.archiveReason) : <span className="text-slate-400 italic">Deleted before archiving existed</span>),
  },
];

// Default columns in the order of the gate desk sketch; the rest are behind Columns.
// Widths follow the Shipments column config for comparable fields. Column keys stay as they
// were (e.g. "handling" for Direction), so saved column choices keep working.
const COLUMNS: AppGridColumn<GateMovement>[] = [
  {
    key: "gateRef",
    title: TERMS.warehouseRef,
    width: 160,
    text: (r) => r.gateRef,
    render: (_, r) => (
      <span className="inline-flex items-center gap-1.5">
        <span className={`${REF} font-bold text-indigo-600`}>{r.gateRef}</span>
        <ShipmentUpdateBadge m={r} />
      </span>
    ),
  },
  // Direction follows the visit (příjem / výdej), which the stamps and release rules use.
  {
    key: "handling",
    title: TERMS.direction,
    width: 120,
    text: (r) => directionOf(r),
    filterOptions: [...DIRECTIONS],
    render: (_, r) => dim(directionOf(r)),
  },
  { key: "operationType", title: "Operation", width: 180, text: (r) => r.operationType, filterOptions: OPERATION_TYPES, render: (_, r) => dim(r.operationType) },
  { key: "packing", title: "Packing", width: 150, text: (r) => r.packing, filterOptions: PACKINGS, render: (_, r) => dim(r.packing) },
  { key: "weightKg", title: "Weight kg", width: 110, align: "right", text: (r) => String(r.weightKg), render: (_, r) => num(nf(r.weightKg)) },
  { key: "measureCbm", title: TERMS.volumeCbm, width: 120, align: "right", text: (r) => String(r.measureCbm), render: (_, r) => num(nf(r.measureCbm, 1)) },
  { key: "customer", title: "Customer", width: 180, text: (r) => r.customer, render: (_, r) => dim(r.customer) },
  { key: "customerContact", title: "Customer contact", width: 170, text: (r) => r.customerContact, render: (_, r) => dim(r.customerContact) },
  { key: "shipmentOwner", title: "Shipment owner", width: 160, text: (r) => shipmentOwnerOf(r.shipmentOwner), render: (_, r) => <OwnerCell value={r.shipmentOwner} /> },
  { key: "customsDocs", title: "Customs docs", width: 180, text: (r) => r.customsDocs, render: (_, r) => dim(r.customsDocs) },
  {
    key: "mrn",
    title: "MRN",
    width: 170,
   
    // With no MRN here, the release / departure MRN the cargo leaves under (or the export's copied one).
    text: (r) => shownMrn(r),
    render: (_, r) =>
      shownMrn(r) ? (
        <span className={`${REF} text-slate-700`}>{shownMrn(r)}</span>
      ) : mrnMissing(r) ? (
        <span className="text-red-600 font-medium">missing</span>
      ) : (
        dim("")
      ),
  },
  {
    key: "customsStatus",
    title: "Customs status",
    width: 210,
   
    text: (r) => r.customsStatus,
    filterOptions: [...CUSTOMS_STATUSES],
    onCell: (r) => tint("customsStatus", r.customsStatus),
    render: (_, r) => dim(r.customsStatus),
  },
  {
    key: "armed",
    title: TERMS.releaseGates,
    width: 140,
    text: releaseGatesText,
    filterOptions: RELEASE_GATES_VALUES,
    render: (_, r) => <span className={RELEASE_TEXT_TONE[releaseGatesText(r)] ?? EMPTY}>{releaseGatesText(r)}</span>,
  },
  // Linked outbound rows show the pick-up PIN from Shipments; the PIN itself never reaches the list.
  {
    key: "pin",
    title: "PIN",
    width: 90,
    text: (r) => (r.pinLocked ? "locked" : r.hasPin ? "set" : ""),
    render: (_, r) =>
      r.pinLocked ? (
        <Badge tone="r">locked</Badge>
      ) : r.hasPin ? (
        <span className="tabular-nums tracking-[2px] text-slate-400">••••</span>
      ) : (
        dim("")
      ),
  },
  { key: "colli", title: TERMS.pieces, width: 90, defaultVisible: false, align: "right", text: (r) => String(r.colli), render: (_, r) => num(String(r.colli)) },
  { key: "status", title: TERMS.warehouseStatus, width: 150, defaultVisible: false, text: (r) => r.status, filterOptions: GATE_STATUSES, render: (_, r) => dim(r.status) },
  { key: "slot", title: "Slot", width: 150, defaultVisible: false, text: (r) => r.slot, render: (_, r) => dim(r.slot) },
  { key: "carrier", title: "Carrier", width: 180, defaultVisible: false, text: (r) => r.carrier, render: (_, r) => dim(r.carrier) },
  { key: "driver", title: TERMS.driver, width: 150, defaultVisible: false, text: (r) => r.driver, render: (_, r) => dim(r.driver) },
  { key: "plate", title: "Plate", width: 120, defaultVisible: false, text: (r) => r.plate, render: (_, r) => dim(r.plate) },
];
const ARCHIVED_COLUMNS_ALL = [...ARCHIVED_COLUMNS, ...COLUMNS];

// Overview bubbles in the title row, in the same format as the Shipments overview tiles.
const BUBBLES: { id: BubbleId; label: string; hint: string; danger?: boolean; match: (m: GateMovement) => boolean }[] = [
  { id: "attention", label: "Need attention", hint: "Outbound: release gates blocked · MRN missing while customs not cleared · Domestic cargo in with its release blocked", danger: true, match: (m) => m.needsAttention },
  { id: "lcl", label: "Consol shipments", hint: "LCL consolidation movements", match: (m) => isLcl(m.operationType) },
  { id: "fcl", label: "FCL shipments", hint: "FCL stuffing · stripping · transload", match: (m) => isFcl(m.operationType) },
];
const BUBBLE_IDS = BUBBLES.map((b) => b.id);

// Bulk stamps follow the same step order as the gate job (see _lib/steps): a movement is
// stamped only when this stamp is its next step — inbound: Gate-in, Draft receipt, Receipt,
// Gate-out; outbound: Pick-up truck in (loose cargo once it is received), WH release (once the
// release gates are clear), Gate-out; Domestic: Gate-in (the receipt), WH release, Gate-out
// (gateSteps).
// Everything else is skipped, with the reason. `shipment` says what the stamp writes to the
// linked shipment.
type StampAction = { kind: GateStampKind; label: string; primary?: boolean; skipHint: string; shipment?: string };

const STAMP_ACTIONS: StampAction[] = [
  // One button stamps both: the arriving truck of inbound cargo, the pick-up truck of outbound cargo (mock council S11-5).
  {
    kind: "gateIn",
    label: `${TERMS.gateIn} / ${TERMS.gateInTruck}`,
    skipHint: "already gated in, or loose import cargo not received yet",
    shipment: "received date (inbound cargo only)",
  },
  { kind: "expDraft", label: TERMS.draftReceipt, skipHint: "outbound or Domestic, already stamped, or not gated in yet" },
  { kind: "expReceipt", label: TERMS.receipt, skipHint: "outbound or Domestic, already stamped, or without a draft receipt" },
  {
    kind: "impRelease",
    label: TERMS.whRelease,
    primary: true,
    skipHint: "inbound (not Domestic), already released, not gated in yet, release gates blocked, or loose import cargo not received yet",
    shipment: "released date and plate",
  },
  { kind: "gateOut", label: TERMS.gateOut, skipHint: "already gated out, or an earlier step is not stamped yet" },
];

// True when `kind` is the movement's next step in the job's step bar.
const isNextStep = (m: GateMovement, kind: GateStampKind) => gateSteps(m).some((s) => s.kind === kind && s.state === "next");

// The gate clerk's workstation: one row per expected movement, on the app's standard grid.
// `embedded` shows it as the Warehouse page's Gate Log tab, under the module tabs (`header`).
export function GateLogView({ embedded, header }: { embedded?: boolean; header?: ReactNode } = {}) {
  const router = useRouter();
  const toast = useToast();
  const { user } = useAuth();
  const { stamp: stampMovement, refresh: refreshAfterStamps } = useStampMovement();
  const followAll = useFollowAllShipments();
  // Show archived (?archived=1): archived records only, read-only here; managers restore them on the job.
  const [archivedParam, setArchivedParam] = useUrlParam("archived", ["0", "1"] as const, "0");
  const archived = archivedParam === "1";
  // Older records (?older=1): every record ever made. Without it the list holds the cargo that has not
  // left and the records changed in the last 30 days (Owl Council 2, T4).
  const [olderParam, setOlderParam] = useUrlParam("older", ["0", "1"] as const, "0");
  const older = olderParam === "1" && !archived;
  const { movements, isLoading, isError } = useGateLog({ archived, all: older });
  const [selection, setSelection] = useState<{ rows: GateMovement[]; clear: (ids?: readonly string[]) => void }>({ rows: [], clear: () => {} });
  const [stampAction, setStampAction] = useState<StampAction | null>(null);
  const [stamping, setStamping] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);

  // The bubble filter is kept in the address (?bubble=), so it survives Back and refresh.
  const [bubbleParam, setBubbleParam] = useUrlParam<BubbleId | "">("bubble", BUBBLE_IDS, "");
  const bubble = bubbleParam || null;
  const setBubble = (id: BubbleId | null) => setBubbleParam(id ?? "");

  const rows = useMemo(() => {
    const b = archived ? undefined : BUBBLES.find((x) => x.id === bubble);
    return b ? movements.filter(b.match) : movements;
  }, [movements, bubble, archived]);

  const onSelectionChange = useCallback((rows: GateMovement[], clear: (ids?: readonly string[]) => void) => setSelection({ rows, clear }), []);

  // Each action stamps the selected movements, the same stamp as the button in the job header.
  const eligible = (a: StampAction) => selection.rows.filter((m) => isNextStep(m, a.kind));
  // Stamps row by row: one rejected movement does not stop the others, and the toast reports
  // how many were stamped and why the rest were not. Only the failed rows stay ticked, to retry.
  // A WH release the prepayment stop holds is skipped, not failed: the bulk bar takes no reason (_lib/bulkStamps).
  const runStamp = async (a: StampAction, handover?: HandoverInput) => {
    setStamping(true);
    try {
      // A WH release of several records hands them all to one driver (Owl Council 2, C12).
      // A linked record follows its shipment first (Test Council S3-Q6): one Shipments cannot answer for is left out.
      const bulk = skippingPaymentStops(
        a.kind,
        (m: GateMovement) => stampMovement(m.id, { kind: a.kind, ...(handover ? { handover } : {}) }),
        async (m: GateMovement) => !m.shipmentId || (await api.warehouseConcept.gateMovementFollow({ id: m.id, force: true })).read !== false,
      );
      const { skipped, ...result } = bulk.split(await runBulk(eligible(a), bulk.run));
      await refreshAfterStamps();
      setStampAction(null);
      const label = (m: GateMovement) => m.gateRef;
      if (result.done.length + result.failed.length > 0) reportBulk(toast, result, { verb: `${a.label} stamped on`, nouns: ["movement", "movements"], label });
      if (skipped.length > 0) toast.notify({ type: "warning", title: `${a.label}: ${skipped.length} skipped`, description: skippedText(skipped, label, bulk.whyOf, isManager(user)) });
      // The stamped (and skipped) rows are unticked; the failed ones stay ticked to retry (WC-0217).
      if (result.failed.length === 0) selection.clear();
      else selection.clear([...result.done, ...skipped].map((m) => m.id));
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "Failed to stamp the movements");
    } finally {
      setStamping(false);
    }
  };

  const pick = (a: StampAction) => {
    if (selection.rows.length === 0) {
      toast.info("Tick the movements in the grid first, then pick the stamp.");
      return;
    }
    if (eligible(a).length === 0) {
      toast.info(`Nothing to stamp — every selected movement is ${a.skipHint}.`);
      return;
    }
    setStampAction(a);
  };

  // One button per stamp, in the same order and style as the gate job header.
  const archivedSwitch = (
    <label className="flex items-center gap-1.5 shrink-0 text-[13px] text-slate-700 cursor-pointer">
      <Switch size="small" checked={archived} onChange={(on) => setArchivedParam(on ? "1" : "0")} />
      Show archived
    </label>
  );
  const olderSwitch = (
    <label
      className="flex items-center gap-1.5 shrink-0 text-[13px] text-slate-700 cursor-pointer"
      title="The list shows the cargo that has not left and the records changed in the last 30 days. A refused truck not touched for 30 days, and cargo that never came (no stamp, nothing still to come) for 60, leave it too. Switch on for every record ever made; the top search finds an old record by its warehouse reference."
    >
      <Switch size="small" checked={older} onChange={(on) => setOlderParam(on ? "1" : "0")} />
      Show older
    </label>
  );
  const actions = archived ? (
    archivedSwitch
  ) : (
    <div className="flex items-center gap-2 flex-wrap">
      {archivedSwitch}
      {olderSwitch}
      {STAMP_ACTIONS.map((a) => (
        <button
          key={a.kind}
          type="button"
          onClick={() => pick(a)}
          className={a.primary ? BTN_PRIMARY : BTN}
        >
          {a.label}
        </button>
      ))}
      <button
        type="button"
        onClick={() => (selection.rows.length ? setPrintOpen(true) : toast.info("Tick the movements in the grid first, then print their labels."))}
        className={BTN}
      >
        <PrinterOutlined /> Print labels
      </button>
      {/* The catch-up after a deploy (Test Council S3-Q4): a manager's, every linked open record at once. */}
      {isManager(user) && (
        <button
          type="button"
          disabled={followAll.isPending}
          title="Every open record linked to a shipment reads its customs status, release MRN and B/L days from Shipments now (they follow by themselves every 5 minutes, 25 records at a time). Tells which records Customs or the B/L line still holds."
          onClick={() =>
            followAll
              .mutateAsync()
              .then((r) => toast.notify({ type: r.heldCount || r.notRead ? "warning" : "success", title: "Read from Shipments", description: followAllText(r) }))
              .catch((e) => toast.error(e instanceof Error && e.message ? e.message : "Failed to read the shipments"))
          }
          className={BTN}
        >
          {followAll.isPending ? "Reading…" : "Read all shipments"}
        </button>
      )}
      {/* In the Warehouse page the module tabs carry the Floor mode button. */}
      {!embedded && (
        <Link
          href="/warehouse-concept/floor"
          className={BTN}
        >
          <MobileOutlined /> Floor mode
        </Link>
      )}
    </div>
  );

  // Filter tiles across the page width, in the card style of the warehouse job: the label in
  // small bold caps with its count beside it as a KPI figure ("NEED ATTENTION: 1").
  const bubbles = (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-4">
      {BUBBLES.map((b) => {
        const on = bubble === b.id;
        const count = movements.filter(b.match).length;
        return (
          <Tooltip key={b.id} title={b.hint} mouseEnterDelay={0.4}>
            <button
              type="button"
              aria-pressed={on}
              onClick={() => setBubble(on ? null : b.id)}
              className={[
                "w-full text-left rounded-xl border shadow-sm px-4 py-3 min-w-0 transition-colors cursor-pointer",
                on ? "border-indigo-500 bg-indigo-50" : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50",
              ].join(" ")}
            >
              <div className="flex items-baseline gap-2">
                <span className={LABEL_TEXT}>{b.label}:</span>
                <span
                  className={`text-[20px] leading-7 font-bold tabular-nums ${
                    b.danger && count > 0 ? "text-red-600" : on ? "text-indigo-700" : "text-slate-900"
                  }`}
                >
                  {count}
                </span>
              </div>
            </button>
          </Tooltip>
        );
      })}
    </div>
  );

  // The gate desk: scan or type to open a job, and what is expected today.
  const gateDesk = (
    <>
      <ScanBox movements={movements} />
      <ExpectedTodayPanel movements={movements} />
    </>
  );

  const content = (
    <>
      <AppGrid<GateMovement>
        title={embedded ? "Warehouse Concept" : "Gate Log"}
        subHeader={
          embedded ? (
            <>
              {header}
              {!archived && bubbles}
              {!archived && gateDesk}
            </>
          ) : archived ? undefined : (
            <>
              {bubbles}
              {gateDesk}
            </>
          )
        }
        actions={actions}
        searchPlaceholder={archived ? "Search archived records…" : "Search warehouse ref, customer, MRN…"}
        columns={archived ? ARCHIVED_COLUMNS_ALL : COLUMNS}
        rows={rows}
        rowKey={(r) => r.id}
        loading={isLoading}
        onRowClick={(r) => router.push(`/warehouse-concept/gate-log/${r.id}`)}
        storageKey={archived ? "warehouse:gate-log-archived" : "warehouse:gate-log"}
        exportFilePrefix="gate-log"
        hideExport
        emptyText={
          isError
            ? "Could not load the Gate Log — reload the page."
            : archived
              ? "No archived records."
              : movements.length
                ? "No movements match this filter."
                : "No gate movements yet."
        }
        resetKey={`${archived ? "archived" : ""}|${bubble ?? ""}`}
        onSelectionChange={archived ? undefined : onSelectionChange}
        // Column filters stay while a record is opened and left (this browser tab; owner decision D10).
        rememberFilters
      />

      {/* A WH release asks who takes the cargo (Owl Council 2, C12): one driver takes the selected records. */}
      {stampAction && stampAction.kind === "impRelease" && (
        <HandoverModal
          open
          title={stampAction.label}
          description={`Release ${eligible(stampAction).length} selected movement${eligible(stampAction).length === 1 ? "" : "s"} to one driver.${
            selection.rows.length - eligible(stampAction).length > 0
              ? ` ${selection.rows.length - eligible(stampAction).length} selected movement(s) are skipped (${stampAction.skipHint}).`
              : ""
          } The stamp cannot be taken back and sets the linked shipment's ${stampAction.shipment} (if any).`}
          announced={announcedPlatesOf(eligible(stampAction))}
          // Record by record (Test Council S5-17): a truck announced for one of them is not announced for the others.
          announcedEach={eligible(stampAction).map(announcedOf)}
          notedEach={eligible(stampAction).map(notedOf)}
          releasing={stamping}
          onClose={() => setStampAction(null)}
          onRelease={(handover) => runStamp(stampAction, handover)}
        />
      )}
      {stampAction && stampAction.kind !== "impRelease" && (
        <ConfirmModal
          open
          onClose={() => setStampAction(null)}
          onConfirm={() => runStamp(stampAction)}
          title={stampAction.label}
          description={`Stamp the ${stampAction.label} on ${eligible(stampAction).length} selected movement${
            eligible(stampAction).length === 1 ? "" : "s"
          }?${
            selection.rows.length - eligible(stampAction).length > 0
              ? ` ${selection.rows.length - eligible(stampAction).length} selected movement(s) are skipped (${stampAction.skipHint}).`
              : ""
          } The stamp cannot be taken back${stampAction.shipment ? ` and sets the linked shipment's ${stampAction.shipment} (if any)` : ""}.`}
          confirmLabel={stampAction.label}
          loading={stamping}
        />
      )}

      <PrintLabelsModal open={printOpen} movements={selection.rows} onClose={() => setPrintOpen(false)} />
    </>
  );
  if (embedded) return content;
  return (
    <div className="bg-slate-50 min-h-full px-8 py-6">
      <div className="max-w-[1400px] mx-auto">{content}</div>
    </div>
  );
}
