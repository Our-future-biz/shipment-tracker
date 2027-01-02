"use client";

import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { Alert, Button, Checkbox, Dropdown, Input, Modal, Space, Spin, Tooltip, type InputRef } from "antd";
import { useMessages } from "@/lib/toast";
import { DisconnectOutlined, EllipsisOutlined, LockOutlined, PlusOutlined, SearchOutlined } from "@ant-design/icons";
import { apiErrorMessage } from "@/lib/api";
import { useDebounced } from "@/hooks/useDebounced";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import { useReadShipment } from "@/hooks/useShipment";
import { useShipmentPicker } from "@/hooks/useShipmentPicker";
import type { ShipmentItem } from "@/hooks/useShipments";
import { useMasterJobTracking, type MasterJobTrackingHouse } from "@/hooks/useShipmentTracking";
import { useAuth } from "@/lib/auth/AuthContext";
import { useColumnWidths } from "@/hooks/useColumnWidths";
import { ResizableTh } from "@/components/ResizableTh";
import { canChangeShipmentDetails } from "@/lib/shipmentEditRule";
import { shipmentFits, shipmentModeFits } from "@/lib/masterJobKind";
import { confirmedNotChosen, fittingPicks, notLinked, refusedHere, untickedNote, type NotLinked } from "@/lib/masterJobLink";
import { FULL_LOAD, isCancelled, loadTypeLabel } from "@/lib/enums";
import { sameMczNumber } from "@/lib/mcz";
import { useMasterJobHousePapers } from "@/hooks/useHousePapers";
import { billDifference } from "../_lib/againstMasterBill";
import { figure, houseTotal, tableMinWidth, totalLabel, type FigureTotal } from "../_lib/houseFigures";
import { PAPER_KEYS, paperCell, papersReceived } from "../_lib/housePapers";
import { cargoOf, cargoSum, onRoute } from "../_lib/linkPick";
import { kindShipments, masterJobModeOf, masterJobNamesOf } from "../_lib/masterJobWords";
import { kgFromTons } from "../_lib/mblWeight";
import { houseDocsDownload } from "../_lib/shipmentDocsDownload";
import { LINK_REFUSED_HINT, linkedCount } from "@/app/shipments/_components/MasterJobDialog";
import type { LinkShipments, MasterJobItem, MasterJobShipmentItem } from "@/hooks/useMasterJobs";
import { Badge } from "@/components/Badge";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { ConfirmModal } from "@/components/ConfirmModal";
import { LinkCancelledConfirm } from "@/components/LinkCancelledConfirm";
import { LinkShortShippedConfirm } from "@/components/LinkShortShippedConfirm";
import { MoreShipments } from "@/components/MoreShipments";
import { Pill } from "@/components/Pill";
import { PillTabs } from "@/components/SectionCard";
import { formatDate } from "@/lib/date";
import { unlinkDescription } from "@/lib/paymentWarnings";
import { placeCodeOf } from "@/lib/places";
import { NOT_STACKABLE } from "@/lib/cargo";
import { EMPTY_STATE, HINT, LINK, MODAL_TITLE, REF, TD, TD_TOTAL, TH } from "@/styles/ui";

// The picker's head stays put while its rows scroll, as the Master Job dialog's does; z-10 keeps
// it over antd's checkbox inputs, so a row scrolled under it can't be ticked through it.
const PICK_TH = `${TH} sticky top-0 z-10 bg-white`;

/** Why a shipment the user may not change offers no Remove (the server refuses it: lib/shipmentEditRule). */
const UNLINK_REFUSED_HINT = "Only the user in its Handled By or Holiday Cover, or a manager, can remove it from the master job";

// Four views of the same houses: who they are, where each one stands, what each one carries, and which papers it has.
type View = "details" | "status" | "cargo" | "papers";
const VIEWS: readonly { key: View; label: string; title: string }[] = [
  { key: "details", label: "Details", title: "Customer, shipper, consignee, trade direction and container numbers" },
  { key: "status", label: "Status", title: "ATD, ATA, customs status, warehouse received, delivered and the last event" },
  { key: "cargo", label: "Shipment Details", title: "Colli, packages, weight, volume and cargo stackability, against the Master B/L" },
  { key: "papers", label: "Papers", title: "House B/L, commercial invoice, packing list and customs document: received or missing" },
];

// On paper the table has the page's width: a value too long for its column goes on to the next line instead of being cut.
const ON_PAPER = "print:whitespace-normal print:break-words print:!px-1 print:!text-[11px]";
const CELL = `${TD} truncate ${ON_PAPER}`;

const fmtAmount = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
/** A typed figure in the look of the totals; a text that is no number as it is. */
const shownFigure = (typed: string) => (/^\s*[\d., ]+\s*$/.test(typed) && figure(typed) !== null ? fmtAmount(figure(typed)!) : typed.trim());

// Each view's table: the least it takes with its columns at their own widths, which are here too, so that a column
// dragged wider widens the table (tableMinWidth). A column with no width of its own stands at what is left for it.
const TABLE: Record<View, { base: number; columns: Record<string, number> }> = {
  details: { base: 900, columns: { jobNumber: 172, customer: 190, shipper: 103, consignee: 103, tradeDirection: 136, containerNumber: 160 } },
  status: { base: 1080, columns: { jobNumber: 172, customer: 190, departed: 96, arrived: 96, customs: 132, gateIn: 156, delivered: 96, lastEvent: 106 } },
  cargo: { base: 1000, columns: { jobNumber: 172, customer: 190, pieces: 80, packages: 87, weightKg: 110, volumeM3: 110, cargoStackability: 215 } },
  papers: { base: 860, columns: { jobNumber: 172, customer: 190, bill: 130, invoice: 150, packingList: 130 } },
};

// A total of the houses' figures, "—" when none has one; when only some have one, it says how many. Cut short in a
// column dragged narrow, whole on hover.
function CargoTotal({ sum }: { sum: FigureTotal }) {
  const total = fmtAmount(sum.total);
  const partly = sum.have > 0 && sum.have < sum.of;
  return (
    <td
      className={`${TD_TOTAL} truncate text-right tabular-nums ${ON_PAPER}`}
      title={partly ? `${total} - only ${sum.have} of the ${sum.of} shipments have it${sum.unread ? " as a number" : ""}` : sum.have > 0 ? total : undefined}
    >
      {sum.have === 0 ? EMPTY_CELL : total}
      {partly && <span className={`${HINT} font-normal`}> · {sum.have} of {sum.of}</span>}
    </td>
  );
}

// The Master B/L's own figure under the shipments' total, and the difference under that: amber when there is one, never a stop (D16).
const BILL_ROW = `${TD} truncate text-right tabular-nums ${ON_PAPER}`;
function BillRows({ masterJob, shipments, bill }: { masterJob: MasterJobItem; shipments: MasterJobShipmentItem[]; bill: string }) {
  const own = { pieces: masterJob.pcs, weightKg: kgFromTons(masterJob.totalWeightTons), volumeM3: masterJob.totalVolumeCbm };
  const figureCell = (key: keyof typeof own) => <td className={BILL_ROW} title={own[key] || `Not filled in on ${bill} Details`}>{shownFigure(own[key]) || EMPTY_CELL}</td>;
  const gapCell = (key: keyof typeof own) => {
    const gap = billDifference(houseTotal(shipments, key), own[key], bill);
    return <td className={BILL_ROW} title={gap.why}>{!gap.text ? EMPTY_CELL : gap.differs ? <Pill tone="amber">{gap.text}</Pill> : gap.text}</td>;
  };
  return (
    <>
      <tr>
        <td className={TD} colSpan={2}>{bill}</td>
        {figureCell("pieces")}
        <td className={TD} />
        {figureCell("weightKg")}
        {figureCell("volumeM3")}
        <td className={TD} />
        <td className={`${TD} print:hidden`} />
      </tr>
      <tr>
        <td className={TD} colSpan={2}>Difference</td>
        {gapCell("pieces")}
        <td className={TD} />
        {gapCell("weightKg")}
        {gapCell("volumeM3")}
        <td className={TD} />
        <td className={`${TD} print:hidden`} />
      </tr>
    </>
  );
}

// Not stackable is the one to notice: amber, as on the shipment's own page.
const Stackability = ({ value }: { value: string }) =>
  !value ? EMPTY_CELL : value === NOT_STACKABLE ? <Pill tone="amber">{value}</Pill> : <span>{value}</span>;

// A header cell that clips its title once its column is dragged narrower than it (ResizableTh). Its share of the page's
// width on paper is the column's own (print:!w-…).
const RTH = `${TH} overflow-hidden text-ellipsis print:overflow-visible print:text-clip print:whitespace-normal print:!px-1 print:!text-[10px] print:!tracking-normal`;

const DayCell = ({ day }: { day: string | null | undefined }) => (
  <td className={`${CELL} tabular-nums`} title={day ? formatDate(day) : undefined}>{day ? formatDate(day) : EMPTY_CELL}</td>
);

// A house's customs: Cleared as a green pill, else its status as a hint.
const Customs = ({ house }: { house: MasterJobTrackingHouse | undefined }) =>
  house?.customsCleared ? <Pill tone="green">Cleared</Pill> : house?.customsStatus ? <span className={HINT}>{house.customsStatus}</span> : EMPTY_CELL;

interface MasterJobShipmentsProps {
  masterJob: MasterJobItem;
  shipments: MasterJobShipmentItem[];
  /** What it calls its master document: "MBL", by air "MAWB". */
  bolWord: string;
  onLink: (link: LinkShipments) => Promise<unknown>;
  onUnlink: (shipmentId: string) => Promise<unknown>;
}

// The house shipments under the master job, with linking and unlinking right here. A switch shows
// who they are (Details), where each one stands (Status, what the Tracking tab listed), what each
// one carries (Shipment Details: pieces, packages, weight, volume and stackability, with totals against
// the Master B/L) or which papers it has (Papers).
export function MasterJobShipments({ masterJob, shipments, bolWord, onLink, onUnlink }: MasterJobShipmentsProps) {
  const message = useMessages();
  const [picking, setPicking] = useState(false);
  const [view, setView] = useState<View>("details");
  // Where each house stands, read only while Status is shown. The rows stay the linked list's, in its
  // order; a house is matched by its id, and one linked a moment ago shows "—" until it is read.
  const tracking = useMasterJobTracking(masterJob.id, view === "status");
  const standing = new Map((tracking.data ?? []).map((h) => [h.shipmentId, h]));
  const status = view === "status";
  const cargo = view === "cargo";
  const inPapers = view === "papers";
  const papers = useMasterJobHousePapers(masterJob.id, inPapers);
  const papersOf = new Map((papers.data?.houses ?? []).map((h) => [h.shipmentId, h]));
  // One that was not in the box is out of the count, as it is out of the figures against the Master B/L.
  const listedPapers = shipments.flatMap((s) => (s.leftBehind ? [] : (papersOf.get(s.id) ?? [])));
  const names = masterJobNamesOf(masterJob);
  const billName = houseDocsDownload(names.freightMode, names.tradeDirection).paper;
  const read = inPapers ? papers : status ? tracking : null;
  // A shipment the user may not change cannot be taken off by them either (the server refuses it).
  const { user } = useAuth();
  const sizing = useColumnWidths(user?.id, "master-job-shipments");

  const handleUnlink = async (s: MasterJobShipmentItem) => {
    try {
      await onUnlink(s.id);
      message.success(`${s.jobNumber} removed from ${masterJob.mczNumber}`);
      // Its row goes, and its "⋯" with it.
      menuButton.current = null;
    } catch (e) {
      // Refused, e.g., for a shipment the user may not change (lib/shipmentEditRule): the server says why.
      message.error(`Removing the shipment failed: ${apiErrorMessage(e)}`);
    }
  };

  // The row whose Remove waits for a yes (asked in a dialog, as the "⋯" menu closes on the click).
  const [confirmUnlinkId, setConfirmUnlinkId] = useState<string | null>(null);
  const [unlinking, setUnlinking] = useState(false);
  // Where the keyboard goes on once the question is closed: the row's "⋯", or "+" when the row is gone.
  const menuButton = useRef<HTMLElement | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const toUnlink = shipments.find((s) => s.id === confirmUnlinkId);

  const table = TABLE[view];
  const minWidth = tableMinWidth(table.base, table.columns, sizing.widthOf);

  return (
    <>
      <div className="mb-3 flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
          <PillTabs tabs={VIEWS} active={view} onChange={setView} />
          {read?.isFetching && <Spin size="small" />}
        </div>
        {/* Link shipments: above the rows' "⋯", and above the table, where it lies over no column's title (MJ30 N13). */}
        <Tooltip title="Link shipments">
          <Button
            ref={addButton}
            size="small"
            type="primary"
            icon={<PlusOutlined className="text-[11px]" />}
            aria-label="Link shipments"
            onClick={() => setPicking(true)}
            className="mr-[7px] shrink-0 !w-[22px] !h-[22px] !min-w-0 !p-0 print:!hidden"
          />
        </Tooltip>
      </div>
      {read?.isError && (
        <Alert
          type="error"
          showIcon
          className="!mb-3"
          message={`Could not load ${inPapers ? "the shipments' papers" : "where the shipments stand"}: ${apiErrorMessage(read.error)}`}
          action={
            <Button size="small" loading={read.isFetching} onClick={() => void read.refetch()}>
              Retry
            </Button>
          }
        />
      )}
      <div className="relative">
        <div className="overflow-x-auto print:overflow-visible">
          {/* Fixed columns, as the shipment's tables have them: Internal Reference and Customer keep their
              width when the view changes, and the "⋯" column is last in both. Each column can be dragged
              to a width of its own (ResizableTh); a table wider than the card scrolls. A long value is cut
              short (whole on hover); in Status a long customs status or last event wraps. */}
          <table className="w-full table-fixed border-separate border-spacing-0 print:!min-w-0" style={{ minWidth }}>
            <thead>
              <tr>
                <ResizableTh sizing={sizing} k="jobNumber" className={`${RTH} w-[172px] print:!w-[17%]`}>Internal Reference</ResizableTh>
                <ResizableTh sizing={sizing} k="customer" className={`${RTH} w-[190px] print:!w-[15%]`}>Customer</ResizableTh>
                {status ? (
                  <>
                    <ResizableTh sizing={sizing} k="departed" className={`${RTH} w-[96px] print:!w-[10%]`}>ATD Actual</ResizableTh>
                    <ResizableTh sizing={sizing} k="arrived" className={`${RTH} w-[96px] print:!w-[10%]`}>ATA Actual</ResizableTh>
                    <ResizableTh sizing={sizing} k="customs" className={`${RTH} w-[132px] print:!w-[13%]`}>Customs Status</ResizableTh>
                    <ResizableTh sizing={sizing} k="gateIn" className={`${RTH} w-[156px] print:!w-[13%]`}>Warehouse Received</ResizableTh>
                    <ResizableTh sizing={sizing} k="delivered" className={`${RTH} w-[96px] print:!w-[10%]`}>Delivered</ResizableTh>
                    <ResizableTh sizing={sizing} k="lastEvent" className={`${RTH} print:!w-auto`}>Last event</ResizableTh>
                  </>
                ) : cargo ? (
                  <>
                    <ResizableTh sizing={sizing} k="pieces" className={`${RTH} w-[80px] print:!w-[9%] !text-right`}>Colli</ResizableTh>
                    <ResizableTh sizing={sizing} k="packages" className={`${RTH} print:!w-auto`}>Packages</ResizableTh>
                    <ResizableTh sizing={sizing} k="weightKg" className={`${RTH} w-[110px] print:!w-[12%] !text-right`}>Weight (kg)</ResizableTh>
                    <ResizableTh sizing={sizing} k="volumeM3" className={`${RTH} w-[110px] print:!w-[12%] !text-right`}>Volume (m³)</ResizableTh>
                    <ResizableTh sizing={sizing} k="cargoStackability" className={`${RTH} w-[215px] print:!w-[17%]`}>Cargo Stackability</ResizableTh>
                  </>
                ) : inPapers ? (
                  <>
                    <ResizableTh sizing={sizing} k="bill" className={`${RTH} w-[130px] print:!w-[15%]`}>{billName}</ResizableTh>
                    <ResizableTh sizing={sizing} k="invoice" className={`${RTH} w-[150px] print:!w-[17%]`}>Commercial Invoice</ResizableTh>
                    <ResizableTh sizing={sizing} k="packingList" className={`${RTH} w-[130px] print:!w-[15%]`}>Packing list</ResizableTh>
                    <ResizableTh sizing={sizing} k="customs" className={`${RTH} print:!w-auto`}>Customs document</ResizableTh>
                  </>
                ) : (
                  <>
                    <ResizableTh sizing={sizing} k="shipper" className={`${RTH} print:!w-auto`}>Shipper</ResizableTh>
                    <ResizableTh sizing={sizing} k="consignee" className={`${RTH} print:!w-auto`}>Consignee</ResizableTh>
                    <ResizableTh sizing={sizing} k="tradeDirection" className={`${RTH} w-[136px] print:!w-[12%]`}>Trade Direction</ResizableTh>
                    <ResizableTh sizing={sizing} k="containerNumber" className={`${RTH} w-[160px] print:!w-[18%]`}>Container Number</ResizableTh>
                  </>
                )}
                {/* The actions column scrolls with the others: held at the right edge, it hid the end of a title. */}
                <th className={`${TH} w-9 print:hidden`} />
              </tr>
            </thead>
            <tbody className="[&>tr:last-child>td]:border-b-0">
              {shipments.map((s) => {
                const house = standing.get(s.id);
                return (
                  <tr key={s.id} className="hover:bg-slate-50 transition-colors">
                    <td className={CELL} title={s.jobNumber}>
                      {/* From Status the shipment opens on its own Tracking, from Shipment Details on its Cargo Details, from Papers on its Documents. */}
                      <Link
                        href={status ? `/shipments/${s.id}?tab=tracking` : cargo ? `/shipments/${s.id}?tab=cargo` : inPapers ? `/shipments/${s.id}?tab=documents` : `/shipments/${s.id}`}
                        className={`${REF} font-semibold ${LINK}`}
                      >
                        {s.jobNumber}
                      </Link>
                      {isCancelled(s.status) && (
                        <span className="block">
                          <Pill tone="slate">Cancelled</Pill>
                        </span>
                      )}
                      {s.leftBehind && !isCancelled(s.status) && (
                        <span className="block">
                          <Pill tone="slate">Short-shipped</Pill>
                        </span>
                      )}
                    </td>
                    <td className={CELL} title={s.customer || undefined}>{s.customer || EMPTY_CELL}</td>
                    {status ? (
                      <>
                        <DayCell day={house?.departed} />
                        <DayCell day={house?.arrived} />
                        <td className={`${TD} overflow-hidden ${ON_PAPER}`}><Customs house={house} /></td>
                        <DayCell day={house?.gateIn} />
                        <DayCell day={house?.delivered} />
                        <td className={`${TD} overflow-hidden break-words ${ON_PAPER}`}>{house?.lastEvent || EMPTY_CELL}</td>
                      </>
                    ) : cargo ? (
                      <>
                        <td className={`${CELL} text-right tabular-nums`} title={s.pieces || undefined}>{s.pieces || EMPTY_CELL}</td>
                        <td className={CELL} title={s.packages || undefined}>{s.packages || EMPTY_CELL}</td>
                        <td className={`${CELL} text-right tabular-nums`} title={s.weightKg || undefined}>{s.weightKg || EMPTY_CELL}</td>
                        <td className={`${CELL} text-right tabular-nums`} title={s.volumeM3 || undefined}>{s.volumeM3 || EMPTY_CELL}</td>
                        <td className={CELL} title={s.cargoStackability || undefined}><Stackability value={s.cargoStackability} /></td>
                      </>
                    ) : inPapers ? (
                      PAPER_KEYS.map((key) => {
                        const { text, tone, title } = paperCell(papersOf.get(s.id)?.[key], bolWord, bolWord === "MAWB" ? "HAWB" : "House B/L");
                        return <td key={key} className={CELL} title={title}>{text ? <Pill tone={tone}>{text}</Pill> : EMPTY_CELL}</td>;
                      })
                    ) : (
                      <>
                        <td className={CELL} title={s.shipper || undefined}>{s.shipper || EMPTY_CELL}</td>
                        <td className={CELL} title={s.consignee || undefined}>{s.consignee || EMPTY_CELL}</td>
                        <td className={CELL} title={s.tradeDirection || undefined}>{s.tradeDirection || EMPTY_CELL}</td>
                        <td className={CELL} title={s.containerNumber || undefined}>
                          {/* As in the Shipments grid: the numbers open the shipment's Container Details. */}
                          {s.containerNumber ? (
                            <Link href={`/shipments/${s.id}?tab=container`} className={`${REF} ${LINK} font-medium`}>
                              {s.containerNumber}
                            </Link>
                          ) : (
                            EMPTY_CELL
                          )}
                        </td>
                      </>
                    )}
                    <td className={`${TD} text-center print:hidden`}>
                      <Dropdown
                        trigger={["click"]}
                        placement="bottomRight"
                        menu={{
                          items: [
                            canChangeShipmentDetails(user, s)
                              ? { key: "remove", label: "Remove from master job", icon: <DisconnectOutlined />, danger: true }
                              : {
                                  key: "remove",
                                  disabled: true,
                                  icon: <DisconnectOutlined />,
                                  label: <span title={UNLINK_REFUSED_HINT}>Remove from master job</span>,
                                },
                          ],
                          onClick: () => setConfirmUnlinkId(s.id),
                        }}
                      >
                        <Button
                          type="text"
                          size="small"
                          onClick={(e) => (menuButton.current = e.currentTarget)}
                          icon={<EllipsisOutlined className="text-[22px] [&_svg]:stroke-current [&_svg]:stroke-[40]" />}
                          aria-label={`Actions for ${s.jobNumber}`}
                        />
                      </Dropdown>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {cargo && shipments.length > 0 && (
              <tfoot>
                <tr>
                  <td className={TD_TOTAL} colSpan={2}>{totalLabel(shipments)}</td>
                  <CargoTotal sum={houseTotal(shipments, "pieces")} />
                  <td className={TD_TOTAL} />
                  <CargoTotal sum={houseTotal(shipments, "weightKg")} />
                  <CargoTotal sum={houseTotal(shipments, "volumeM3")} />
                  <td className={TD_TOTAL} />
                  <td className={`${TD_TOTAL} print:hidden`} />
                </tr>
                <BillRows masterJob={masterJob} shipments={shipments} bill={bolWord} />
              </tfoot>
            )}
            {inPapers && listedPapers.length > 0 && (
              <tfoot>
                <tr>
                  <td className={TD_TOTAL} colSpan={2}>Received</td>
                  {PAPER_KEYS.map((key) => {
                    const { text, complete } = papersReceived(listedPapers, key);
                    return <td key={key} className={`${TD_TOTAL} tabular-nums ${complete ? "" : "!text-amber-700"}`}>{text || EMPTY_CELL}</td>;
                  })}
                  <td className={`${TD_TOTAL} print:hidden`} />
                </tr>
              </tfoot>
            )}
          </table>
          {shipments.length === 0 && <div className={EMPTY_STATE}>No shipments linked yet.</div>}
        </div>
      </div>
      <ConfirmModal
        open={!!toUnlink}
        title={toUnlink ? `Remove ${toUnlink.jobNumber} from ${masterJob.mczNumber}?` : ""}
        description={unlinkDescription(toUnlink?.loadType === FULL_LOAD || masterJob.loadType === FULL_LOAD)}
        confirmLabel="Remove"
        danger
        loading={unlinking}
        // Under way it can't be called off, so the question stays until the server answered.
        cancelDisabled={unlinking}
        onClose={() => {
          if (!unlinking) setConfirmUnlinkId(null);
        }}
        afterClose={() => {
          (menuButton.current?.isConnected ? menuButton.current : addButton.current)?.focus({ preventScroll: true });
        }}
        // Remove waits for the server, as the old confirmation did; the dialog closes once it answered.
        onConfirm={async () => {
          if (!toUnlink) return;
          setUnlinking(true);
          try {
            await handleUnlink(toUnlink);
          } finally {
            setUnlinking(false);
            setConfirmUnlinkId(null);
          }
        }}
      />
      <LinkShipmentsModal
        open={picking}
        masterJob={masterJob}
        linked={shipments}
        onClose={() => setPicking(false)}
        onLink={onLink}
      />
    </>
  );
}

interface LinkShipmentsModalProps {
  open: boolean;
  masterJob: MasterJobItem;
  /** The shipments on it already: a plain master job (no Load Type) takes their filling. */
  linked: MasterJobShipmentItem[];
  onClose: () => void;
  onLink: (link: LinkShipments) => Promise<unknown>;
}

// The shipments to link, in the Master Job dialog's table (Shipments › Link to Master Job).
function LinkShipmentsModal({ open, masterJob, linked, onClose, onLink }: LinkShipmentsModalProps) {
  const message = useMessages();
  const [query, setQuery] = useState("");
  // The ticked ones in the order they were ticked, each as it was then: a tick stays through a new search, so
  // shipments found by different searches link together.
  const [ticked, setTicked] = useState<ShipmentItem[]>([]);
  const [linking, setLinking] = useState(false);
  const [askCancelled, setAskCancelled] = useState<NotLinked["shipments"] | null>(null);
  // Those that did not sail in the master job's container, as the server names them; `cancelled`: what was said yes to before.
  const [askShortShipped, setAskShortShipped] = useState<{ shipments: NotLinked["shipments"]; cancelled: NotLinked["shipments"] } | null>(null);
  const readShipment = useReadShipment();
  const search = useDebounced(query.trim(), 300);
  const focusSearch = useFocusOnOpen<InputRef>();

  // Not those on it already, also one a colleague put on it since this page was read.
  const offered = useCallback(
    (s: ShipmentItem) => !linked.some((h) => h.id === s.id) && !sameMczNumber(s.masterJobMczNumber || null, masterJob.mczNumber),
    [linked, masterJob.mczNumber],
  );
  const results = useShipmentPicker(search, { enabled: open, notOnMasterJob: masterJob.id, likelyFirst: true, offered });
  const candidates = results.rows;

  // The server links all of them or none, and refuses a shipment whose details the user may not change: such a one
  // is shown, not offered, and one that a colleague took over since it was ticked goes no more.
  const { user } = useAuth();
  const current = ticked.map((t) => candidates.find((s) => s.id === t.id) ?? t).filter((s) => offered(s) && canChangeShipmentDetails(user, s));
  // Only shipments of the master job's filling and freight mode go on it (lib/masterJobKind): its own, else - a
  // plain MCZ - those of the shipments on it (a cancelled one says no mode), else the first ticked one's.
  const { kind, mode: modeKind, chosen } = fittingPicks(masterJob, { kind: linked, mode: linked.filter((h) => !isCancelled(h.status)) }, current);
  // As the screen names it: an air Full Load is a Single Shipment (lib/enums).
  const kindLabel = kind && kind !== "mixed" ? loadTypeLabel(kind, masterJobModeOf(masterJob) || (modeKind === "mixed" ? "" : modeKind)) : "";
  // What the ticked ones carry, and the master job with them on it: does it still fit the box, and the Master B/L?
  const chosenCargo = chosen.map(cargoOf);
  const picked = cargoSum(chosenCargo);
  const together = chosen.length > 0 && linked.length > 0 ? cargoSum([...linked, ...chosenCargo]) : "";
  const isChosen = (s: ShipmentItem) => chosen.some((c) => c.id === s.id);
  const modeFits = (s: ShipmentItem) => shipmentModeFits(modeKind, s);
  const fits = (s: ShipmentItem) => isChosen(s) || (shipmentFits(kind, s) && modeFits(s));
  const mayLink = (s: ShipmentItem) => canChangeShipmentDetails(user, s) && fits(s);

  const toggle = (s: ShipmentItem) => {
    if (linking || !mayLink(s)) return;
    setTicked((prev) => (isChosen(s) ? prev.filter((t) => t.id !== s.id) : [...prev.filter((t) => t.id !== s.id), s]));
  };

  const close = () => {
    setQuery("");
    setTicked([]);
    setAskCancelled(null);
    setAskShortShipped(null);
    onClose();
  };
  // Under way it can't be called off, so the window stays until the server answered.
  const handleClose = () => {
    if (!linking) close();
  };

  // `confirmed`: the cancelled ones the user said yes to; `shortShipped`: those that did not sail in the container.
  const handleLink = async (confirmed: NotLinked["shipments"] = [], shortShipped: NotLinked["shipments"] = []) => {
    if (linking) return;
    setAskShortShipped(null);
    const chosenIds = chosen.map((s) => s.id);
    const dropped = confirmedNotChosen(confirmed, chosenIds) ?? confirmedNotChosen(shortShipped, chosenIds);
    if (dropped) {
      setAskCancelled(null);
      return message.error(dropped);
    }
    if (chosen.length === 0) return;
    const cancelledConfirmed = confirmed.length > 0;
    const cancelled = chosen.filter((s) => isCancelled(s.status));
    if (cancelled.some((s) => !confirmed.some((c) => c.id === s.id))) return setAskCancelled(cancelled);
    setAskCancelled(null);
    setLinking(true);
    try {
      await onLink({
        shipmentIds: chosenIds,
        // The master job each is shown on: one a colleague moved meanwhile is not taken off that one unseen.
        expected: chosen.map((s) => ({ shipmentId: s.id, masterJobId: s.masterJobId })),
        ...(cancelledConfirmed ? { cancelledConfirmed } : {}),
        ...(shortShipped.length > 0 ? { confirmShortShipped: true } : {}),
      });
      message.success(`Linked ${linkedCount(chosen.length)} to ${masterJob.mczNumber}`);
      close();
    } catch (e) {
      // One cancelled since it was listed is asked about as well.
      const refusal = notLinked(e);
      if (refusal?.reason === "cancelled") return setAskCancelled(refusal.shipments);
      if (refusal?.reason === "short_shipped") return setAskShortShipped({ shipments: refusal.shipments, cancelled: confirmed });
      // One ticked under an earlier search is in no list that is read again: kept as it was then, it was refused each time.
      const gone = refusedHere(e);
      setTicked((prev) => prev.filter((t) => !gone.includes(t.id)));
      message.error(`Linking the shipments failed: ${apiErrorMessage(e)}${untickedNote(gone.length)}`);
      // They only don't fit each other: as they are now, those that don't go with the first are out by themselves.
      if (refusal?.reason === "does_not_fit" && gone.length === 0) {
        for (const id of chosenIds) void readShipment(id).then((now) => now && now !== "gone" && setTicked((prev) => prev.map((t) => (t.id === id ? now : t))));
      }
    } finally {
      setLinking(false);
    }
  };

  return (
    <>
    <Modal
      open={open}
      title={<span className={`${MODAL_TITLE} block pr-6`}>Link shipments to {masterJob.mczNumber}</span>}
      onCancel={handleClose}
      // A click beside it would throw the ticks away.
      maskClosable={false}
      afterOpenChange={focusSearch.afterOpenChange}
      width={1080}
      destroyOnHidden
      footer={
        <div className="flex flex-wrap justify-between items-center gap-3">
          <span className={`${HINT} text-left tabular-nums`}>
            {linkedCount(chosen.length)} selected{picked && `: ${picked}`}
            {together && <span className="block">With those on it already: {together}</span>}
          </span>
          <Space>
            <Button onClick={handleClose} disabled={linking}>Cancel</Button>
            <Button type="primary" disabled={chosen.length === 0} loading={linking} onClick={() => void handleLink()}>
              {chosen.length ? `Link ${chosen.length}` : "Link"}
            </Button>
          </Space>
        </div>
      }
    >
      <div className="flex flex-col gap-3 pt-1">
        <p className={`m-0 ${HINT}`}>
          Linked shipments take over the master job&apos;s synced MBL details.
          {kind === "mixed"
            ? " It already holds shipments of different Load Types: only shipments without a Load Type can go on it."
            : kind
              ? ` Only ${kindShipments(kindLabel)} can go on it.`
              : ""}
          {modeKind === "mixed"
            ? " Its shipments go by different freight modes: only shipments without a Freight Mode can go on it."
            : modeKind
              ? ` Only ${modeKind} shipments can go on it.`
              : ""}
        </p>
        <Input
          ref={focusSearch.ref}
          allowClear
          prefix={<SearchOutlined className="text-slate-400" />}
          placeholder="Search job number, customer, shipper, consignee, Port of Loading, Port of Discharge…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search shipments"
        />
        {/* The Master Job dialog's table: a click anywhere on a row ticks it. scroll-pt-9: a box reached
            from the keyboard stops below the sticky head. */}
        <div className="relative max-h-[420px] overflow-auto scroll-pt-9 rounded-lg border border-slate-200">
          <table className="w-full min-w-[980px] table-fixed border-separate border-spacing-0">
            <thead>
              <tr>
                <th className={`${PICK_TH} w-10 !pl-3`}>
                  <span className="sr-only">Selected</span>
                </th>
                <th className={`${PICK_TH} w-[172px]`}>Internal Reference</th>
                <th className={PICK_TH}>Customer</th>
                <th className={`${PICK_TH} w-[150px]`}>Route</th>
                <th className={`${PICK_TH} w-[96px]`}>ETD</th>
                <th className={`${PICK_TH} w-[62px] !text-right`}>Colli</th>
                <th className={`${PICK_TH} w-[84px] !text-right`}>kg</th>
                <th className={`${PICK_TH} w-[70px] !text-right`}>m³</th>
                <th className={`${PICK_TH} w-[184px] !pr-3`}>Master Job</th>
              </tr>
            </thead>
            <tbody className="[&>tr:last-child>td]:border-b-0">
              {candidates.map((s) => {
                const locked = !mayLink(s);
                const misfit = !fits(s);
                const lockReason = !misfit
                  ? LINK_REFUSED_HINT
                  : !modeFits(s)
                    ? modeKind === "mixed"
                      ? `${masterJob.mczNumber} already holds shipments of different freight modes: it takes no more until those that don't belong are taken off`
                      : `${s.jobNumber} is ${s.freightMode}: ${masterJob.mczNumber} takes ${modeKind} shipments only`
                  : kind === "mixed"
                    ? `${masterJob.mczNumber} already holds shipments of different Load Types: it takes no more until those that don't belong are taken off`
                    : `${s.jobNumber} is ${loadTypeLabel(s.loadType, s.freightMode)}: ${masterJob.mczNumber} takes ${kindShipments(kindLabel)} only`;
                const isChecked = !locked && isChosen(s);
                const itsCargo = cargoOf(s);
                // The ports by their codes ("CNSGH → DEHAM"), in full on hover.
                const route = [s.pol, s.pod].filter(Boolean).map((p) => placeCodeOf(p) ?? p).join(" → ");
                const routeInFull = [s.pol, s.pod].filter(Boolean).join(" → ");
                // A shipment with no customer yet is named by its shipper, else its consignee, muted; the
                // hover says which it is.
                const party = s.customer || s.shipper || s.consignee;
                const partyTitle = s.customer || (s.shipper ? `Shipper: ${s.shipper}` : s.consignee ? `Consignee: ${s.consignee}` : undefined);
                // On a locked row the hover ends with why it is locked, wherever you point.
                const lockedTitle = (own?: string) => [own, lockReason].filter(Boolean).join("\n");
                return (
                  <tr
                    key={s.id}
                    onClick={() => toggle(s)}
                    title={locked ? lockReason : undefined}
                    aria-disabled={locked || undefined}
                    className={`transition-colors ${locked ? "cursor-not-allowed text-slate-400" : isChecked ? "cursor-pointer bg-indigo-50/70" : "cursor-pointer hover:bg-slate-50"}`}
                  >
                    {/* The box ticks it by itself (and from the keyboard), so its clicks don't also reach the row. */}
                    <td
                      className={`${TD} !pl-3`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!(e.target as Element).closest(".ant-checkbox-wrapper")) toggle(s);
                      }}
                    >
                      {locked ? (
                        <span className="flex h-4 w-4 items-center justify-center text-[13px] text-slate-400">
                          <LockOutlined aria-label={!misfit ? "Not yours to link" : modeFits(s) ? "Another Load Type" : "Another Freight Mode"} />
                        </span>
                      ) : (
                        <Checkbox checked={isChecked} onChange={() => toggle(s)} aria-label={`Link ${s.jobNumber}`} />
                      )}
                    </td>
                    <td className={`${TD} truncate`} title={locked ? undefined : s.jobNumber}>
                      <span className={`${REF} font-semibold ${locked ? "text-slate-400" : "text-slate-900"}`}>{s.jobNumber}</span>
                      {isCancelled(s.status) && (
                        <span className="block">
                          <Pill tone="slate">Cancelled</Pill>
                        </span>
                      )}
                    </td>
                    <td className={`${TD} truncate ${locked || (!s.customer && party) ? "!text-slate-400" : ""}`} title={locked ? lockedTitle(partyTitle) : partyTitle}>
                      {party || EMPTY_CELL}
                    </td>
                    <td className={`${TD} truncate tabular-nums ${locked ? "!text-slate-400" : ""}`} title={locked ? lockedTitle(routeInFull) : routeInFull || undefined}>
                      {route || EMPTY_CELL}
                      {!locked && !s.masterJobMczNumber && !isCancelled(s.status) && onRoute(masterJob, s) && (
                        <span className="block">
                          <Pill tone="green">Same route</Pill>
                        </span>
                      )}
                    </td>
                    <td className={`${TD} whitespace-nowrap tabular-nums ${locked ? "!text-slate-400" : ""}`}>{formatDate(s.estimatedDeparture) || EMPTY_CELL}</td>
                    {[itsCargo.pieces, itsCargo.weightKg, itsCargo.volumeM3].map((amount, i) => (
                      <td key={i} className={`${TD} truncate text-right tabular-nums ${locked ? "!text-slate-400" : ""}`} title={locked ? lockedTitle(amount) : amount || undefined}>{amount || EMPTY_CELL}</td>
                    ))}
                    <td className={`${TD} whitespace-nowrap !pr-3`}>
                      {/* On another master job: linking moves it here. */}
                      {s.masterJobMczNumber ? (
                        <Badge
                          tone={locked ? "" : "a"}
                          className={`${REF} ${locked ? "!text-slate-400" : ""}`}
                          title={locked ? undefined : `Linking takes it off ${s.masterJobMczNumber}`}
                        >
                          {s.masterJobMczNumber}
                        </Badge>
                      ) : (
                        EMPTY_CELL
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {results.isLoading ? (
            <div className="flex justify-center py-8">
              <Spin />
            </div>
          ) : results.isError && candidates.length === 0 ? (
            // A search that failed says so: it found nothing only because it was not answered.
            <div className={EMPTY_STATE}>
              Could not search the shipments - {apiErrorMessage(results.error)}.{" "}
              <Button size="small" onClick={() => results.retry()}>
                Retry
              </Button>
            </div>
          ) : (
            candidates.length === 0 && <div className={EMPTY_STATE}>{search ? "No other shipments match the search." : "There are no other shipments."}</div>
          )}
          {candidates.length > 0 && <MoreShipments picker={results} listed="The likely ones are listed first." />}
        </div>
      </div>
    </Modal>
    <LinkCancelledConfirm
      jobNumbers={askCancelled?.map((s) => s.jobNumber) ?? null}
      target={masterJob.mczNumber}
      onClose={() => setAskCancelled(null)}
      onConfirm={() => void handleLink(askCancelled ?? [])}
    />
    <LinkShortShippedConfirm
      jobNumbers={askShortShipped?.shipments.map((s) => s.jobNumber) ?? null}
      target={masterJob.mczNumber}
      onClose={() => setAskShortShipped(null)}
      onConfirm={() => void handleLink(askShortShipped?.cancelled, askShortShipped?.shipments)}
    />
    </>
  );
}
