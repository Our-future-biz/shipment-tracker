"use client";

import React, { useEffect, useRef, useState } from "react";
import { contactUpdate, partyUpdate, type ContactLinks } from "@/app/shipments/_lib/parties";
import { linkHeldTo, type ContactField, type LinkSeen, type PartyField } from "@/lib/partyLinks";
import { useQueryClient } from "@tanstack/react-query";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { Alert, Badge, ConfigProvider, Spin, Dropdown, Select, Tabs, TimePicker, Button } from "antd";
import { replaceSearchParams } from "@/lib/urlParams";
import { useToast } from "@/lib/toast";
import dayjs from "dayjs";
import { api, apiErrorMessage } from "@/lib/api";
import {
  DownOutlined,
  EllipsisOutlined,
  InfoCircleOutlined,
  CheckSquareOutlined,
  ClockCircleOutlined,
  CalendarOutlined,
  ContainerOutlined,
  CarOutlined,
  SplitCellsOutlined,
  WarningOutlined,
  ProfileOutlined,
  ShopOutlined,
  FileProtectOutlined,
  TeamOutlined,
  NodeIndexOutlined,
  InboxOutlined,
  CalculatorOutlined,
  SafetyCertificateOutlined,
  HomeOutlined,
} from "@ant-design/icons";
import { useShipment } from "@/hooks/useShipment";
import { NOT_STACKABLE, STACKABLE_OPTIONS, jobInvoiceValue, shipmentStackability, withShipmentStackability } from "@/lib/cargo";
import { useInvoicing } from "@/hooks/useInvoicing";
import { useAuth, useCanDeleteShipments } from "@/lib/auth/AuthContext";
import { canChangeShipmentDetails, isDetailsManager, isApprovedByLocked, isCreditCheckLocked, INVOICED_STATUS_KEPT, SALES_REFERENCE_LOCKED_HINT, salesReferenceLocked } from "@/lib/shipmentEditRule";
import { useInvoiceDocList } from "@/hooks/useInvoiceDocs";
import { isOpenInvoice } from "@/app/invoicing/_lib/openInvoices";
import { invoicedLineCount, notInvoicedReason } from "@/lib/invoicedLines";
import { useShipmentMutations, getFieldValue, buildRowData, type ShipmentItem } from "@/hooks/useShipments";
import { changedMeanwhile, saveProblem } from "@/lib/changedMeanwhile";
import { COLUMN_MAP, getCellConditionalStyle, getRowConditionalStyle, waitsForOriginalBl } from "@/lib/columnConfig";
import { businessToday, formatDate } from "@/lib/date";
import { useCardFields } from "./useCardFields";
import { carrierReleaseText, withReleasesApart } from "./carrierRelease";
import { CardFieldTools } from "./_components/CardFieldTools";
import { UserPicker } from "@/components/UserPicker";
import { UnlinkedPersonMark } from "@/app/shipments/_components/UnlinkedPersonMark";
import { isPersonField, personChange, splitPersonStamp } from "@/lib/personFields";
import { nameOf, emailBehind, personShown } from "@/lib/personNames";
import { usePeopleNames } from "@/hooks/usePeopleNames";
import { useUsers } from "@/hooks/useUsers";
import { quoteOwnerShown } from "@/lib/people";
import { isSalesQuoteRef } from "@/app/sales/_lib/salesQuote";
import { quoteHref } from "@/app/sales/_lib/quoteHref";
import Link from "next/link";
import { ClaimsTab } from "./tabs/ClaimsTab";
import { CostsTab } from "./tabs/CostsTab";
import { InvoicePanel } from "@/app/invoicing/_components/InvoicePanel";
import { AppModal } from "@/components/AppModal";
import { BackLink } from "@/components/BackLink";
import { useShipmentCameFrom } from "../_lib/shipmentCameFrom";
import { useCostsData } from "./tabs/useCostsData";
import { money } from "./tabs/costsCalc";
import { ContainerDetailsTab } from "./tabs/ContainerDetailsTab";
import { CargoDetailsTab } from "./tabs/CargoDetailsTab";
import { DocumentsTab } from "./tabs/DocumentsTab";
import { TrackingTab } from "./tabs/TrackingTab";
import { TaxDateLockNote } from "./tabs/tracking/TaxDateLockNote";
import { NotificationsTab } from "./tabs/NotificationsTab";
import { useShipmentAlerts } from "@/hooks/useShipmentAlerts";
import { ShipmentWarehouseTab } from "@/components/warehouse/ShipmentWarehouseTab";
import { CustomsProcedureRow } from "./_components/CustomsProcedureRow";
import { CustomsTab } from "./tabs/CustomsTab";
import { APPROVED_BY_LOCKED_HINT, ApprovedByLockedContext, CancelOfferedContext, CreditCheckLockedContext, EditableCell, fillOnly, ShipmentDetailsEditableContext, FreightModeContext, ShipmentCustomerContext, ShipmentCustomerPicContext, ShipmentEmailSubjectContext, TradeDirectionContext } from "./_components/EditableCell";
import { shipmentEmailSubject } from "../_lib/shipmentEmail";
import { noRateText } from "../_lib/listMoney";
import { FROM_LINES_HINT, FROM_LINES_TITLE, lockedByLines } from "../_lib/cargoFromLines";
import { airChargeableWeight, carrierCardTitle, equipmentCardTitle, fieldsForMode, houseReleaseWords, showsChargeableWeight, showsContainerTab, workflowHeading } from "./freightModeFields";
import { MasterJobHoverCard } from "@/components/MasterJobHoverCard";
import { ShipmentSailingChip } from "@/components/coLoading/ShipmentSailingChip";
import { ConfirmModal } from "@/components/ConfirmModal";
import { LOCKED_BOX } from "@/components/LockedBox";
import { ReleasedMark } from "./_components/ReleasedMark";
import { PAIRED_FIELD, PairedColumns } from "./_components/PairedColumns";
import { FadeText } from "@/components/FadeText";
import type { PartySeen } from "../_components/partyCommit";
import { CustomerLinkField } from "./_components/CustomerLinkField";
import { PartyContactField } from "./_components/PartyContactField";
import { StopPlaceRow } from "./_components/StopPlaceRow";
import { SalesQuoteLink } from "./_components/SalesQuoteLink";
import type { controllers } from "@/lib/api/client";
import { TasksPanel } from "./_components/TasksPanel";
import { ShipmentFacts, ShipmentProgress } from "./_components/ShipmentSummary";
import { CARD, CARD_BODY, COLS1, COLS2, EMPTY, HEADER_BTN, LABEL, LABEL_TOP, LABEL_W, REF_KEYS, REF_VALUE, ROW, ROW_SOURCE, ROW_TOP, VALUE, WRAP_NARROW } from "./_components/detailStyles";
import {
  BTN_PRIMARY,
  BTN_SM,
  CARD as APP_CARD,
  CARD_BAR,
  CARD_ICON,
  CARD_TITLE,
  HINT,
  LABEL_TEXT,
  LINK,
  REF,
} from "@/styles/ui";
import { MasterJobDialog } from "../_components/MasterJobDialog";
import { CancelReasonDialog } from "../_components/CancelReasonDialog";
import { EmptyHandledByDialog } from "@/components/EmptyHandledByDialog";
import { emptiesHandledBy } from "@/lib/handledBy";
import { DeletePositionNote } from "@/components/warehouse/DeletePositionNote";
import { OpenInvoicesNotice } from "../_components/OpenInvoicesNotice";
import { ShipmentSendAgain } from "../_components/ShipmentSendAgain";
import { CancelledNotice } from "@/components/CancelledNotice";
import { asksCancelReason, cancelOffered, cancelUpdate, isCancelled } from "../_components/cancelReason";
import { asksBillingRelease, customsReleaseWarning } from "../_components/billingRelease";
import { BillingReleaseDialog } from "../_components/BillingReleaseDialog";
import { CANCELLED_STATUS, FULL_LOAD } from "@/lib/enums";
import { HistoryTab } from "./tabs/HistoryTab";
import { CONTAINER_PARAM, containerToShow } from "../_lib/containerLink";
import { NotesTab } from "./tabs/NotesTab";
import { useHandOverSeen, useShipmentNotes } from "@/hooks/useShipmentNotes";
import { CommercialInvoicesModal } from "../_components/CommercialInvoicesModal";
import {
  AskManagerToRelease,
  OverrideReasonField,
  ReleaseCheckBody,
  ReleaseStopAlert,
  useCanOverrideReleaseStop,
  useReleaseCheckState,
  WarningConfirm,
} from "@/components/finance/ReleasePaymentWarning";
import { CreditWarningLines, useCreditWarningView } from "@/components/finance/CreditWarning";
import { GreenCreditCheck } from "@/components/finance/GreenCreditConfirm";
import { JobDismissedCutoffs } from "@/app/shipments/managers/_components/JobDismissedCutoffs";
import {
  checksCreditOnGreen,
  overrideReasonOk,
  RELEASE_ON_APPROVAL_LABEL,
  RELEASE_ON_APPROVAL_NOTE,
  releasedOnApproval,
  releaseStopLikely,
  releaseStopNote,
  releaseStopOf,
  type ReleaseStop,
  unlinkDescription,
} from "@/lib/paymentWarnings";
import { warehouseReleaseHref } from "@/lib/warehouseLinks";
import { confirmLeave } from "@/lib/confirmLeave";
import { invalidateReleaseRequests, readReleaseRequests, useReleasePass } from "@/hooks/useReleaseRequests";

/** `links` go with a value that names a record: a picked contact's id. `saw`: the value the edit was opened on. */
export type CommitFn = (fieldKey: string, value: string, links?: ContactLinks, saw?: string) => void;
// A row's name in the words of the job's freight mode, for the Customs section's header.
export { modeLabel } from "./freightModeFields";

/* ── Tabs ── */
// `managers`: shown to a manager, an admin and a superadmin only.
const TABS: { key: string; label: string; managers?: boolean }[] = [
  { key: "details", label: "Shipment Details" },
  { key: "container", label: "Container Details" },
  { key: "cargo", label: "Cargo Details" },
  { key: "costs", label: "Costs Breakdown" },
  { key: "customs", label: "Customs" },
  { key: "documents", label: "Documents" },
  { key: "warehouse", label: "Warehouse" },
  { key: "tracking", label: "Tracking" },
  { key: "claim", label: "Claim" },
  { key: "alerts", label: "Alerts" },
  { key: "notes", label: "Notes To-Do" },
  // The job's history, change by change (Council Outlay 11, step 6): managers only, as the server holds to.
  { key: "history", label: "History", managers: true },
];

/* ── Shared UI pieces ── */

interface SectionHeaderProps {
  icon: React.ReactNode;
  title: string;
  /** Kdyz je zadano, hlavicka dostane "Show all" a tuzku pro vyber poli. */
  cardId?: string;
  allFields?: FieldDef[];
  shipment?: ShipmentItem;
  onCommit?: CommitFn;
  styleFor?: StyleFor;
  /** Vlastni vykresleni pro pole, ktera nejsou obycejny FieldRow
   *  (Master Job s odkazem, Incoterms, propojeni zakazniku). */
  renderField?: Record<string, React.ReactNode>;
}

function SectionHeader({
  icon, title, cardId, allFields, shipment, onCommit, styleFor, renderField,
}: SectionHeaderProps) {
  const hasTools = !!(cardId && allFields?.length && shipment);

  /**
   * One field row, used by both "Show all" and the field picker so the two
   * modals always render the same thing — custom fields (Master Job's link,
   * the party pickers) and editable cells included.
   */
  const fieldRow = (f: FieldDef): React.ReactNode =>
    renderField?.[f.key] ? (
      renderField[f.key]
    ) : INVOICE_FIELDS.has(f.key) ? (
      <InvoiceRow label={f.label} fieldKey={f.key} shipment={shipment!} styleFor={styleFor} />
    ) : f.ro ? (
      <RoRow label={f.label} value={getFieldValue(shipment!, f.key)} />
    ) : (
      <FieldRow
        label={f.label}
        fieldKey={f.key}
        value={getFieldValue(shipment!, f.key)}
        onCommit={onCommit ?? (() => {})}
        styleFor={styleFor}
        customsOffice={shipment!.customsOffice}
        shipmentId={shipment!.id}
      />
    );

  return (
    // The app's card header (Master Jobs, Warehouse, Claims): a light indigo bar with the
    // icon, the title in caps and the card's tools.
    <div className={CARD_BAR}>
      <span className={`${CARD_ICON} shrink-0`}>{icon}</span>
      <h3 className={`${CARD_TITLE} min-w-0`}>
        {title}
      </h3>

      {hasTools && <CardFieldTools cardId={cardId!} icon={icon} title={title} fields={allFields!} renderRow={fieldRow} />}
    </div>
  );
}

// The Shipment Details, Cargo and Container tabs for someone who may not change them: every cell and
// picker read-only. Plain buttons are left alone: the ones that change something are not shown
// (the Cargo and Container tabs take `readOnly`), and the rest (a container's tab, a link, Per piece
// / All pieces) must keep working. What the departments keep up is enabled again inside
// (CustomsProcedureRow, InvoiceRow, the Tasks card).
function DetailsGuard({ editable, children }: { editable: boolean; children: React.ReactNode }) {
  if (editable) return <>{children}</>;
  return (
    <ShipmentDetailsEditableContext.Provider value={false}>
      <ConfigProvider componentDisabled>{children}</ConfigProvider>
    </ShipmentDetailsEditableContext.Provider>
  );
}

interface FieldRowProps {
  label: string;
  value?: string | null;
  fieldKey: string;
  onCommit: CommitFn;
  styleFor?: StyleFor;
  labelW?: string;
  /** For Customs Procedure: its row also holds the shipment's Customs Office. */
  customsOffice?: string | null;
  shipmentId?: string;
}

function FieldRow({
  label,
  value,
  fieldKey,
  onCommit,
  styleFor,
  labelW = LABEL_W,
  customsOffice,
  shipmentId = "",
}: FieldRowProps) {
  if (fieldKey === "customsProcedure") {
    return (
      <CustomsProcedureRow
        label={label}
        value={value}
        shipmentId={shipmentId}
        customsOffice={customsOffice}
        onCommit={onCommit}
        displayStyle={styleFor?.(fieldKey, value)}
        labelW={labelW}
      />
    );
  }
  // A person is never typed in: every card and modal row of one is the user picker.
  if (isPersonField(fieldKey)) {
    return <MemberRow label={label} fieldKey={fieldKey} value={value} onCommit={onCommit} labelW={labelW} />;
  }
  return (
    <div className={ROW}>
      <span className={LABEL.replace(LABEL_W, labelW)}>{label}</span>
      <EditableCell
        className="flex-1 min-w-0"
        fieldKey={fieldKey}
        value={value}
        onCommit={onCommit}
        placeholder="—"
        displayClassName={REF_KEYS.has(fieldKey) ? REF_VALUE : "text-slate-900"}
        emptyClassName={EMPTY}
        // Customer's PIC is a link like the Customer row's, which takes no rule colour here either.
        displayStyle={fieldKey === "customerPic" ? undefined : styleFor?.(fieldKey, value)}
      />
    </div>
  );
}

interface SalesReferenceRowProps {
  shipment: ShipmentItem;
  /** The quote the shipment's costs were copied from (Costs tab > Copy from quote). */
  costsQuoteRef: string;
  onCommit: CommitFn;
  styleFor?: StyleFor;
}

// The Sales Reference on the Quote card, edited as in the grid: the same field, the same request and the
// server's same rules (the details rule; the quote's owner becomes the Sales Person). An invoiced shipment
// keeps the offer it was invoiced from - marked Invoiced, or with an issued invoice not credited - until the
// invoice is credited: read-only, as the server refuses a change. Until the shipment names a quote, the one
// its costs were copied from shows in its place, in grey.
function SalesReferenceRow({ shipment, costsQuoteRef, onCommit, styleFor }: SalesReferenceRowProps) {
  const { data: docs } = useInvoiceDocList(shipment.id);
  const salesNumber = (shipment.salesNumber ?? "").trim();
  const invoiced = salesReferenceLocked(shipment.invoicingStatus) || (docs?.invoices ?? []).some(isOpenInvoice);
  if (invoiced) {
    const shown = salesNumber || costsQuoteRef;
    return (
      <div className={ROW} title={SALES_REFERENCE_LOCKED_HINT}>
        <span className={LABEL}>Sales Reference</span>
        {shown ? <FadeText className="flex-1 text-slate-900 tabular-nums">{shown}</FadeText> : <span className={`flex-1 min-w-0 ${EMPTY}`}>—</span>}
      </div>
    );
  }
  return (
    <div className={ROW}>
      <span className={LABEL}>Sales Reference</span>
      <EditableCell
        className="flex-1 min-w-0"
        fieldKey="salesNumber"
        value={salesNumber}
        onCommit={onCommit}
        placeholder={costsQuoteRef || "—"}
        displayClassName="text-slate-900"
        emptyClassName={costsQuoteRef ? "text-slate-500" : EMPTY}
        // The colour says whether the number's quote is still valid: with no number there is nothing to colour.
        displayStyle={salesNumber ? styleFor?.("salesNumber", salesNumber) : undefined}
      />
    </div>
  );
}

interface MemberRowProps {
  label: string;
  value?: string | null;
  fieldKey: string;
  onCommit: CommitFn;
  labelW?: string;
}

interface StackabilityRowProps {
  value: string;
  onPick: (value: string) => void;
}

// The shipment's stackability, read from its dimension rows. A double-click picks it for the
// whole shipment (every row takes it); the long value wraps instead of being cut off.
function StackabilityRow({ value, onPick }: StackabilityRowProps) {
  const editable = React.useContext(ShipmentDetailsEditableContext);
  const [editing, setEditing] = useState(false);
  return (
    <div className={ROW_TOP}>
      <span className={LABEL_TOP}>Cargo Stackability</span>
      {editing ? (
        <Select
          size="small"
          autoFocus
          defaultOpen
          allowClear
          placeholder="—"
          className="flex-1 min-w-0"
          popupMatchSelectWidth={false}
          value={value || undefined}
          options={STACKABLE_OPTIONS.map((s) => ({ value: s }))}
          onChange={(v) => {
            onPick(v ?? "");
            setEditing(false);
          }}
          onBlur={() => setEditing(false)}
        />
      ) : (
        <span
          // Cargo that needs special handling stands out, like a Yes for Dangerous.
          className={`flex-1 min-w-0 rounded px-1 -mx-1 transition-colors text-slate-900 break-words ${
            value === NOT_STACKABLE ? "bg-amber-500/15" : editable ? "hover:bg-slate-100" : ""
          } ${editable ? "cursor-pointer" : ""}`}
          title={editable ? "Double-click to edit" : undefined}
          onDoubleClick={editable ? () => setEditing(true) : undefined}
        >
          {value || <span className={EMPTY}>—</span>}
        </span>
      )}
    </div>
  );
}

// Row whose value is one of the company's users: found by name or e-mail, kept and shown by
// e-mail. Approved By may hold the server's stamp "<e-mail> — <date>": the picker shows who and
// the date stands beside it; picking someone else replaces the stamp.
function MemberRow({
  label,
  value,
  fieldKey,
  onCommit,
  labelW = LABEL_W,
}: MemberRowProps) {
  const { person, when } = splitPersonStamp(value);
  // Shown by name, the stored e-mail on hover (user council x4); picked and kept by e-mail as before.
  const names = usePeopleNames();
  const name = nameOf(person, names);
  const email = emailBehind(person, names);
  const approvedByLocked = React.useContext(ApprovedByLockedContext);
  const editable = React.useContext(ShipmentDetailsEditableContext);
  // Like every field of the page: read as text, picked after a double click, closed by a click elsewhere.
  const [editing, setEditing] = useState(false);
  // The person the picker was opened on, which the save is held to (useShipments heldTo).
  const openedOn = useRef("");
  const startEdit = () => {
    openedOn.current = value ?? "";
    setEditing(true);
  };
  return (
    <div className={ROW}>
      <span className={LABEL.replace(LABEL_W, labelW)}>{label}</span>
      {fieldKey === "approvedBy" && approvedByLocked ? (
        <span
          className={`flex-1 min-w-0 truncate ${WRAP_NARROW} text-[13px] text-slate-900`}
          title={[email, APPROVED_BY_LOCKED_HINT].filter(Boolean).join(" · ")}
        >
          {name || "—"}
        </span>
      ) : editing ? (
        <div
          className="flex-1 min-w-0"
          onKeyDownCapture={(e) => {
            if (e.key === "Escape") setEditing(false);
          }}
        >
          <UserPicker
            size="small"
            autoFocus
            defaultOpen
            placeholder="—"
            className="w-full text-[13px]"
            popupMatchSelectWidth={false}
            aria-label={label}
            value={person}
            onChange={(email) => {
              setEditing(false);
              const next = personChange(openedOn.current, email);
              if (next !== null) onCommit(fieldKey, next, undefined, openedOn.current);
            }}
            // Closed by its arrow with nobody picked, the list keeps the focus: back to the plain value, as Esc.
            onOpenChange={(open) => {
              if (!open) setEditing(false);
            }}
            onBlur={() => setEditing(false)}
          />
        </div>
      ) : (
        <span
          className={`flex-1 min-w-0 flex items-center rounded px-1 -mx-1 transition-colors text-[13px] ${
            editable ? "cursor-pointer hover:bg-slate-100" : ""
          }`}
          title={[email, editable ? "Double-click to edit" : ""].filter(Boolean).join(" · ") || undefined}
          onDoubleClick={editable ? startEdit : undefined}
          // Reached with the keyboard too, as the Invoice rows are: Enter opens the picker.
          {...(editable
            ? {
                role: "button",
                tabIndex: 0,
                onKeyDown: (e: React.KeyboardEvent) => {
                  if (e.key === "Enter") startEdit();
                },
              }
            : {})}
        >
          {name ? <FadeText className="text-slate-900">{name}</FadeText> : <span className={EMPTY}>—</span>}
          <UnlinkedPersonMark value={person} hint={editable ? "double-click to pick one" : "only a user can be picked"} />
        </span>
      )}
      {when && <span className="shrink-0 text-[11px] text-slate-500 whitespace-nowrap">{when}</span>}
    </div>
  );
}

// Invoice Number(s) / Invoice Value: shown from the shipment's commercial invoices and edited in
// the Invoices dialog (the same one the Shipments table opens).
const INVOICE_FIELDS = new Set(["commercialInvoice", "commercialInvoiceValue"]);

interface InvoiceRowProps {
  label: string;
  fieldKey: string;
  shipment: ShipmentItem;
  styleFor?: StyleFor;
  labelW?: string;
}

function InvoiceRow({
  label,
  fieldKey,
  shipment,
  styleFor,
  labelW = LABEL_W,
}: InvoiceRowProps) {
  const toast = useToast();
  const { updateShipment } = useShipmentMutations();
  const [open, setOpen] = useState(false);
  // Invoice Value says which figure it is: the commercial invoices', or - with none - the Cargo
  // Details lines' total (user council c4). The lines' own column is a figure of its own.
  const civ = fieldKey === "commercialInvoiceValue" ? jobInvoiceValue({ ...shipment, commercialInvoiceValue: getFieldValue(shipment, "commercialInvoiceValue") }) : null;
  const value = civ ? civ.value : getFieldValue(shipment, fieldKey);
  const source = civ?.from === "invoices" ? "commercial invoices" : civ?.from === "lines" ? "Cargo Details lines" : "";
  return (
    // Customs' own field (the server leaves it open to everyone): its dialog is not disabled with a
    // read-only card around it.
    <ConfigProvider componentDisabled={false}>
    <div className={ROW}>
      <span className={LABEL.replace(LABEL_W, labelW)}>{label}</span>
      {/* Opened by a double click, like every other field of the page. */}
      <span
        role="button"
        tabIndex={0}
        title="Double-click to edit"
        onDoubleClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter") setOpen(true);
        }}
        className={`flex-1 min-w-0 truncate ${WRAP_NARROW} rounded px-1 -mx-1 cursor-pointer hover:bg-slate-100 transition-colors ${
          value ? "text-slate-900" : EMPTY
        }`}
        style={value ? styleFor?.(fieldKey, value) : fillOnly(styleFor?.(fieldKey, ""))}
      >
        {value || "—"}
      </span>
      {source && (
        <span
          className={ROW_SOURCE}
          title={
            civ?.from === "lines"
              ? "No commercial invoice is entered: this is the total of the lines' values in Cargo Details. A double-click enters the invoices."
              : "The total of the job's commercial invoices. The lines in Cargo Details carry values of their own."
          }
        >
          {source}
        </span>
      )}
      <CommercialInvoicesModal
        shipment={open ? shipment : null}
        onClose={() => setOpen(false)}
        onSave={(s, commercialInvoices, expectedCommercialInvoices) =>
          updateShipment({ id: s.id, data: { commercialInvoices, expectedCommercialInvoices } }).catch((e) => {
            toast.error(`Could not save the invoices: ${apiErrorMessage(e)}`);
            throw e;
          })
        }
      />
    </div>
    </ConfigProvider>
  );
}

interface RoRowProps {
  label: string;
  value?: string | null;
  labelW?: string;
  /** Wrap a long value onto more lines instead of fading it out. */
  wrap?: boolean;
  /** Shown after the value, e.g. the mark of a person who is no user. */
  mark?: React.ReactNode;
  /** The value's hover, e.g. the e-mail of a person shown by name. */
  title?: string;
  /** The value's conditional format, as the list shows it. */
  style?: React.CSSProperties;
}

// Read-only horizontal row (label | value), matching FieldRow's look.
export function RoRow({ label, value, labelW = LABEL_W, wrap = false, mark, title, style }: RoRowProps) {
  const lbl = LABEL.replace(LABEL_W, labelW);
  return (
    <div className={wrap ? ROW_TOP : ROW}>
      <span className={wrap ? `${lbl} pt-[3px]` : lbl}>{label}</span>
      {value && wrap ? (
        <span className={`${VALUE} break-words`} title={title}>{value}</span>
      ) : value ? (
        <FadeText className="flex-1 text-slate-900 tabular-nums" title={title} style={style}>{value}</FadeText>
      ) : (
        <span className={`flex-1 min-w-0 ${EMPTY}`}>—</span>
      )}
      {value && mark}
    </div>
  );
}

// A read-only person (Sales Person, Created By): by name, with the stored e-mail on hover (user council x4).
function PersonRoRow({ value, ...row }: Omit<RoRowProps, "value" | "title"> & { value?: string | null }) {
  const shown = personShown(value, usePeopleNames());
  return <RoRow {...row} value={shown.text} title={shown.email || undefined} />;
}

// Invoicing Status: read-only while the job is Invoiced and every charge is on an open invoice, as the server then
// refuses a change to everybody.
function InvoicingStatusRow({ shipment, value, onCommit, styleFor }: { shipment: ShipmentItem; value: string; onCommit: CommitFn; styleFor?: StyleFor }) {
  const { data: costs } = useInvoicing(shipment.id);
  const { data: docs } = useInvoiceDocList(shipment.id);
  const lines = costs && docs && salesReferenceLocked(shipment.invoicingStatus) ? invoicedLineCount(costs.sellingCosts, docs.invoices) : null;
  if (lines && lines.total > 0 && lines.invoiced >= lines.total) {
    return <RoRow label="Invoicing Status" value={value} title={INVOICED_STATUS_KEPT} style={styleFor?.("invoicingStatus", value)} />;
  }
  return <FieldRow label="Invoicing Status" fieldKey="invoicingStatus" value={value} shipmentId={shipment.id} onCommit={onCommit} styleFor={styleFor} />;
}

// Under Invoicing Status: how many of the selling lines are on an invoice, and that an unticked one counts too - what
// keeps the job Not Invoiced when nothing else is to be billed (fault 22). No row when there is nothing to explain.
function LinesInvoicedRow({ shipment }: { shipment: ShipmentItem }) {
  const { data: costs } = useInvoicing(shipment.id);
  const { data: docs } = useInvoiceDocList(shipment.id);
  const why = costs && docs && !salesReferenceLocked(shipment.invoicingStatus) ? notInvoicedReason(costs.sellingCosts, docs.invoices) : null;
  return why && <RoRow label="Lines Invoiced" value={why.text} title={why.title} wrap />;
}

// Container Number as a link: a click opens the job's Container Details tab, where each
// container is listed with its seal, type, packages, weight and volume.
function ContainerNumberLinkRow({ value, onOpen }: { value: string; onOpen: () => void }) {
  return (
    <div className={ROW}>
      <span className={LABEL}>Container Number</span>
      {value ? (
        <div className={`flex-1 min-w-0 truncate ${WRAP_NARROW}`}>
          <button
            type="button"
            onClick={onOpen}
            title="Open Container Details"
            className={`${LINK} ${REF} font-medium cursor-pointer bg-transparent border-none p-0 text-left`}
          >
            {value}
          </button>
        </div>
      ) : (
        <span className={`flex-1 min-w-0 ${EMPTY}`}>—</span>
      )}
    </div>
  );
}

type FieldDef = { key: string; label: string; ro?: boolean };

interface DetailCardProps {
  icon: React.ReactNode;
  title: string;
  /** Kdyz je zadano, karta dostane "Show all" a tuzku pro vyber poli. */
  cardId?: string;
  columns: FieldDef[][];
  shipment: ShipmentItem;
  onCommit: CommitFn;
  styleFor?: StyleFor;
  // Extra rows to place directly above / below a given field, keyed by its field key.
  renderBefore?: Record<string, React.ReactNode>;
  renderAfter?: Record<string, React.ReactNode>;
  children?: React.ReactNode;
  /** Extra classes for the card, e.g. h-full for one of a pair side by side. */
  className?: string;
  /** Rows drawn in place of the plain field row, by field key. */
  renderField?: Record<string, React.ReactNode>;
  /** "stack": all columns one under another in a single column (same field order). */
  layout?: "stack";
  /** Two columns whose rows line up across (PairedColumns); a field and its extra rows are one cell. */
  paired?: boolean;
}

// A card of horizontal rows, optionally split into two columns.
export function DetailCard({
  icon,
  title,
  cardId,
  columns,
  shipment,
  onCommit,
  styleFor,
  renderBefore,
  renderAfter,
  renderField,
  children,
  className,
  layout,
  paired = false,
}: DetailCardProps) {
  const { visibleKeys } = useCardFields();
  // In the words of the job's freight mode (user council O17): air names, the empty sea-only rows left
  // out - in the card and in its "Show all" / field picker alike; a road job's empty sea rows too (T9).
  const modeColumns = columns.map((col) => fieldsForMode(col, shipment, (k) => getFieldValue(shipment, k)));
  const allFields = modeColumns.flat();
  // A card whose every row the job's freight mode leaves out is left out too (mock test S21-044).
  const allLeftOut = columns.some((col) => col.length > 0) && allFields.length === 0 && !children;
  const shown = cardId
    ? new Set(visibleKeys(cardId, allFields.map((f) => f.key)))
    : null;

  const shownColumns = layout === "stack" ? [allFields] : modeColumns;
  const fieldsOf = (col: FieldDef[]) => col.filter((f) => !shown || shown.has(f.key));
  const fieldRow = (f: FieldDef) =>
    renderField?.[f.key] ? (
      renderField[f.key]
    ) : INVOICE_FIELDS.has(f.key) ? (
      <InvoiceRow label={f.label} fieldKey={f.key} shipment={shipment} styleFor={styleFor} />
    ) : f.ro ? (
      <RoRow label={f.label} value={getFieldValue(shipment, f.key)} />
    ) : (
      <FieldRow label={f.label} fieldKey={f.key} value={getFieldValue(shipment, f.key)} onCommit={onCommit} styleFor={styleFor} customsOffice={shipment.customsOffice} shipmentId={shipment.id} />
    );
  const [pairedLeft, pairedRight] = shownColumns;
  const pairedCell = (f: FieldDef) => (
    <div key={f.key} className={PAIRED_FIELD}>
      {renderBefore?.[f.key]}
      {fieldRow(f)}
      {renderAfter?.[f.key]}
    </div>
  );

  if (allLeftOut) return null;
  return (
    <div className={`${CARD} ${className ?? ""}`}>
      <SectionHeader
        icon={icon}
        title={title}
        cardId={cardId}
        allFields={cardId ? allFields : undefined}
        shipment={shipment}
        onCommit={onCommit}
        styleFor={styleFor}
        renderField={renderField}
      />
      <div className={CARD_BODY}>
      {paired && pairedLeft && pairedRight && shownColumns.length === 2 ? (
        <PairedColumns className="" left={fieldsOf(pairedLeft).map(pairedCell)} right={fieldsOf(pairedRight).map(pairedCell)} />
      ) : (
        <div className={shownColumns.length > 1 ? COLS2 : COLS1}>
          {shownColumns.map((col, i) => (
            <div key={i} className="min-w-0">
              {fieldsOf(col).map((f) => (
                <React.Fragment key={f.key}>
                  {renderBefore?.[f.key]}
                  {fieldRow(f)}
                  {renderAfter?.[f.key]}
                </React.Fragment>
              ))}
            </div>
          ))}
        </div>
      )}
      {children}
      </div>
    </div>
  );
}

// Conditional-format style for a field, replicating the shipment list colors
// (per-cell background/color rules + whole-row OBL text color).
export type StyleFor = (fieldKey: string, value?: string | null) => React.CSSProperties | undefined;

export function makeStyleFor(shipment: ShipmentItem): StyleFor {
  const rowData = buildRowData(shipment);
  const rowStyle = getRowConditionalStyle(rowData);
  return (fieldKey, value) => {
    const cell = getCellConditionalStyle(fieldKey, (value ?? "").toString(), rowData);
    const merged: React.CSSProperties = { ...(rowStyle ?? {}), ...(cell ?? {}) };
    return Object.keys(merged).length ? merged : undefined;
  };
}

interface HouseBolReleaseRowProps {
  /** The row's name and its button's, in the words of the job's freight mode (houseReleaseWords). */
  words: { label: string; button: string };
  shipmentId: string;
  releasedAt: string;
  /** Warehouse Released as the job holds it ("" while the cargo is not released from the warehouse). */
  warehouseReleased: string;
  onRelease: () => void;
}

// House BoL release: a one-off action rather than an editable field. Until it is
// released it shows the button; afterwards it shows who released it and when.
// Under it, where a request to a manager for this release stands (Council Outlay 11, D16): waiting, approved
// ("release it now", while the approval can be used), rejected with the manager's reason, or - once released on
// it - on whose approval. The request itself is made in the release dialog, where the prepayment stop refuses
// the release.
// The same line for a request to release the cargo from the warehouse, named "Warehouse Released": the job's
// page shows that field nowhere (it is set from Warehouse → Stock), and this is where an answer under the bell
// and a row of the Approvals tab lead. While its approval can be used, the way to Stock is beside it.
// Why a cancelled job was cancelled (Council Outlay 11, D22), asked when its status was set; whoever may change
// the details changes it here. A job that is not cancelled shows no row (the reason of an earlier cancel is kept).
function CancelReasonRow({ status, reason, onChange }: { status?: string | null; reason?: string | null; onChange?: () => void }) {
  if (!isCancelled(status)) return null;
  const said = (reason ?? "").trim();
  return (
    <div className={ROW_TOP}>
      <span className={LABEL_TOP}>Cancel Reason</span>
      <div className="flex-1 min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className={`min-w-0 whitespace-pre-line break-words ${said ? "text-slate-900" : EMPTY}`}>{said || "—"}</span>
        {onChange && (
          <button type="button" onClick={onChange} className="text-[12px] text-slate-500 hover:text-indigo-600 cursor-pointer bg-transparent border-none p-0">
            {said ? "change" : "add"}
          </button>
        )}
      </div>
    </div>
  );
}

function HouseBolReleaseRow({ words, shipmentId, releasedAt, warehouseReleased, onRelease }: HouseBolReleaseRowProps) {
  return (
    <div className={ROW}>
      <span className={LABEL}>
        {words.label}
      </span>
      <div className="flex-1 min-w-0">
        {releasedAt ? (
          // A green Released mark; who released it and when show on hover.
          <ReleasedMark stamp={releasedAt} />
        ) : (
          // Red, as its confirmation: a release cannot be undone.
          <Button size="small" type="primary" danger onClick={onRelease}>
            {words.button}
          </Button>
        )}
        <AskManagerToRelease shipmentId={shipmentId} what="house_bol" released={!!releasedAt} className="mt-1" />
        <AskManagerToRelease shipmentId={shipmentId} what="warehouse" released={!!warehouseReleased} label="Warehouse Released" releaseHref={warehouseReleaseHref(shipmentId)} className="mt-1" />
      </div>
    </div>
  );
}


interface OpeningHoursRowProps {
  from?: string | null;
  to?: string | null;
  /** `saw`: the hours as they were when the picker was opened, which the save is held to. */
  onChange: (from: string, to: string, saw: { from: string; to: string }) => void;
}

// Opening hours as a plain time range (from–to), no date, rendered as a card row. It reads as text,
// as every other row; a double-click opens the picker, and picking (or closing it) locks it again.
function OpeningHoursRow({
  from,
  to,
  onChange,
}: OpeningHoursRowProps) {
  const editable = React.useContext(ShipmentDetailsEditableContext);
  const [editing, setEditing] = useState(false);
  const openedOn = useRef({ from: "", to: "" });
  const startEdit = () => {
    openedOn.current = { from: from ?? "", to: to ?? "" };
    setEditing(true);
  };
  const parse = (v?: string | null) => {
    if (!v) return null;
    const d = dayjs(`1970-01-01T${v}`);
    return d.isValid() ? d : null;
  };
  if (!editing) {
    // The range picker's frame stays drawn, locked: start → end, grey where a time is missing.
    return (
      <div className={ROW}>
        <span className={LABEL}>Opening Hours</span>
        <span
          className={`flex-1 min-w-0 ${editable ? "cursor-pointer" : ""}`}
          title={editable ? "Double-click to edit" : undefined}
          onDoubleClick={editable ? startEdit : undefined}
        >
          <span className={`${LOCKED_BOX} w-full`}>
            <span className="flex items-center gap-3 min-w-0 whitespace-nowrap">
              <span className={from ? "" : "text-slate-400"}>{from || "Start"}</span>
              <span className="text-slate-300">→</span>
              <span className={to ? "" : "text-slate-400"}>{to || "End"}</span>
            </span>
            <ClockCircleOutlined className="text-slate-300 text-[12px]" />
          </span>
        </span>
      </div>
    );
  }
  return (
    <div className={ROW}>
      <span className={LABEL}>Opening Hours</span>
      <div className="flex-1 min-w-0">
        <TimePicker.RangePicker
          size="small"
          className="w-full"
          format="HH:mm"
          minuteStep={15}
          autoFocus
          defaultOpen
          value={[parse(from), parse(to)]}
          onChange={(_, strs) => {
            onChange(strs[0] || "", strs[1] || "", openedOn.current);
            setEditing(false);
          }}
          // Closed without a new range (click-away, Escape): back to the text - after the tick, so a
          // range confirmed with OK is passed on first.
          onOpenChange={(open) => {
            if (!open) setTimeout(() => setEditing(false), 0);
          }}
        />
      </div>
    </div>
  );
}

/* ── Field arrangement for the redesigned details tab ── */
const CARRIER_BOL: FieldDef[] = [
  { key: "bookingNumber", label: "Booking Number" },
  { key: "vessel", label: "Vessel" },
  { key: "voyage", label: "Voyage" },
  { key: "containerNumber", label: "Container Number", ro: true },
  { key: "carrierCode", label: "Carrier code", ro: true },
  { key: "houseBolNumber", label: "House BoL Number" },
  { key: "houseBolType", label: "House BoL Type" },
  { key: "masterBolNumber", label: "Master BoL Number" },
  { key: "masterBolType", label: "Master BoL Type" },
  // The import's B/L in hand (Council Outlay 11, D31).
  { key: "originalsReceivedDate", label: "Originals Received" },
  { key: "telexReleaseReceivedDate", label: "Telex Release Received" },
  { key: "deliveryOrderDate", label: "Delivery Order" },
];
const KEY_DATES_L: FieldDef[] = [
  { key: "estimatedDeparture", label: "ETD Estimated" },
  { key: "actualDeparture", label: "ATD Actual" },
  { key: "estimatedArrival", label: "ETA Estimated" },
  { key: "actualArrival", label: "ATA Actual" },
  { key: "cargoReadinessDate", label: "Cargo Readiness" },
  { key: "etaWarehouse", label: "ETA Warehouse/HUB" },
  { key: "pickupDate", label: "Pick-Up Date" },
  { key: "amsDeadline", label: "AMS Deadline" },
  { key: "isfDeadline", label: "ISF Deadline" },
];
const KEY_DATES_R: FieldDef[] = [
  { key: "estimatedDepartureWeek", label: "Est. Departure Week", ro: true },
  { key: "actualDepartureWeek", label: "Actual Departure Week", ro: true },
  { key: "estimatedArrivalWeek", label: "Est. Arrival Week", ro: true },
  { key: "actualArrivalWeek", label: "Actual Arrival Week", ro: true },
  { key: "closingDate", label: "Closing Date (Cargo Closing)" },
  { key: "vgmClosing", label: "VGM Closing" },
  { key: "siClosing", label: "SI Closing" },
  { key: "plannedDeliveryDate", label: "Planned Delivery" },
];
/** Equipment & Depot dle mockupu (id "equip") */
const EQUIP_DEPOT_L: FieldDef[] = [
  { key: "releaseReference", label: "Release Reference" },
  { key: "releaseDepot", label: "Release Depot" },
  { key: "plateNumber", label: "Plate Number" },
];
const EQUIP_DEPOT_R: FieldDef[] = [
  { key: "redeliveryReference", label: "Redelivery Reference" },
  { key: "redeliveryDepot", label: "Redelivery Depot" },
  // The card's title says Equipment; the lists keep "Equipment Delivery/Pick-Up …" (columnConfig).
  { key: "equipmentDelivery", label: "Delivery/Pick-Up Address" },
  { key: "equipmentDeliveryDate", label: "Delivery/Pick-Up Date" },
];

const REFS_ROUTING: FieldDef[] = [
  { key: "personalReference", label: "Personal Reference" },
  { key: "pol", label: "Port of Loading" },
  { key: "pod", label: "Port of Discharge" },
  { key: "origin", label: "Origin" },
  { key: "destination", label: "Destination" },
];
const PARTIES_AGENTS: FieldDef[] = [
  { key: "customerPic", label: "Customer's Contact" },
  { key: "customerReference", label: "Customer Reference" },
  { key: "agent", label: "Agent" },
  { key: "agentPic", label: "Agent's Contact" },
  { key: "supplierPic", label: "Supplier's Contact" },
  { key: "customsProcedure", label: "Customs Procedure" },
];
// The Quote card shows the quote uploaded in the Costs Breakdown tab, and its selling, buying and
// profit are that tab's totals. Only the Sales Reference is edited here.
// The quote itself on the left, its money on the right.
const QUOTE_L: FieldDef[] = [
  // Edited here as in the grid (SalesReferenceRow); the rest of the card is read-only.
  { key: "salesNumber", label: "Sales Reference" },
  { key: "quoteValidity", label: "Quote Validity", ro: true },
  { key: "validityStatus", label: "Validity Status", ro: true },
  { key: "salesPerson", label: "Sales Person", ro: true },
];
const QUOTE_R: FieldDef[] = [
  { key: "selling", label: "Selling total", ro: true },
  { key: "buying", label: "Total Buying Costs", ro: true },
  { key: "profit", label: "Profit", ro: true },
];
const COMPLIANCE_FIELDS: FieldDef[] = [
  { key: "bookingConfirmation", label: "Booking Confirmation" },
  { key: "vgm", label: "VGM" },
  { key: "shippingInstructions", label: "Shipping Instructions" },
  { key: "insurance", label: "Insurance" },
  { key: "ams", label: "AMS (if any)" },
  { key: "isf", label: "ISF (if any)" },
  { key: "bolDraft", label: "BoL Draft" },
  { key: "claim", label: "Claim", ro: true },
];
// Stackability is not a field of its own: it is read from the Cargo Details dimension rows
// and shown above these (see the Cargo Handling card).
const CARGO_HANDLING_FIELDS: FieldDef[] = [
  { key: "dangerous", label: "Dangerous" },
  { key: "outOfGauge", label: "Out Of Gauge" },
  { key: "temperatureControlled", label: "Temperature Controlled" },
];
const DESTINATION_ROUTING_FIELDS: FieldDef[] = [
  { key: "hub", label: "HUB" },
  { key: "cfs", label: "CFS" },
];

/* ── Cargo & Commercial card (mirrors the standalone cargo-details design) ── */
// `ro` fields are read-only projections computed from the Container/Cargo
// Details rows (the value falls back to the stored legacy field for shipments
// that predate the detail tables, or whose rows give none).
// `fromLines`: one of the four fields the job's lines work out, read-only while they give it a value.
type CargoField = { key: string; label: string; highlight?: boolean; ro?: boolean; fromLines?: boolean };

// Load type / freight mode / trade direction / service type / invoicing status
// moved to the Shipment Overview card (agreed overview mockup).
// Split so both columns hold about the same number of rows.
// Pieces, packages, HS code and description are filled in here when the shipment has no
// cargo or container lines yet; once it has, the lines compute them and win, field by field. A
// field the lines give a value for is read-only here with a "From Cargo Details" hint, so nothing
// is typed that is then never shown; one they give none for stays typed here, showing the value
// typed on the job (user council O2 / E7, owner's answer Q2, locked per field; _lib/cargoFromLines).
const CARGO_COMMERCIAL_L: CargoField[] = [
  { key: "pcs", label: "COLLI" },
  { key: "typeOfPackages", label: "Type of packages" },
  { key: "hsCode", label: "HS code", highlight: true },
  { key: "cargoDescription", label: "Cargo description", highlight: true },
  { key: "cargoOrigin", label: "Cargo origin" },
  { key: "commercialInvoice", label: "Invoice Number(s)" },
];
const CARGO_COMMERCIAL_R: CargoField[] = [
  { key: "containerTypeSummary", label: "Container type", ro: true },
  { key: "totalTeu", label: "Total TEU", ro: true },
  { key: "dimensionsSummary", label: "Dimensions", ro: true },
  { key: "creditCheck", label: "Credit check" },
  { key: "approvedBy", label: "Approved by" },
  { key: "commercialInvoiceValue", label: "Invoice Value" },
];

// An air job's chargeable weight, worked out from its kg and m³ (mock council R17): read only, on air jobs only.
const CHARGEABLE_WEIGHT: CargoField = { key: "chargeableWeight", label: "Chargeable Weight", ro: true };

interface CargoRowProps {
  field: CargoField;
  shipment: ShipmentItem;
  onCommit: CommitFn;
  styleFor?: StyleFor;
}

function CargoRow({
  field,
  shipment,
  onCommit,
  styleFor,
}: CargoRowProps) {
  if (INVOICE_FIELDS.has(field.key)) {
    return <InvoiceRow label={field.label} fieldKey={field.key} shipment={shipment} styleFor={styleFor} />;
  }
  if (field.key === "creditCheck") {
    return <CreditCheckRow label={field.label} shipment={shipment} onCommit={onCommit} styleFor={styleFor} />;
  }
  const value =
    field.key === CHARGEABLE_WEIGHT.key
      ? airChargeableWeight(shipment, getFieldValue(shipment, "totalWeightTons"), getFieldValue(shipment, "totalVolumeCbm"))
      : getFieldValue(shipment, field.key);
  // Approved by is a person, picked from the company's users.
  if (isPersonField(field.key)) {
    return <MemberRow label={field.label} fieldKey={field.key} value={value} onCommit={onCommit} />;
  }
  if (field.ro) {
    return (
      <div className={ROW}>
        <span className={LABEL}>{field.label}</span>
        <span
          className={`flex-1 min-w-0 ${
            value
              ? field.highlight
                ? "text-slate-900 bg-emerald-50 px-1.5 py-px rounded"
                : "text-slate-900"
              : EMPTY
          }`}
          style={styleFor?.(field.key, value) ?? undefined}
        >
          {value || "—"}
        </span>
        {field.fromLines && (
          <span className={ROW_SOURCE} title={FROM_LINES_TITLE}>
            {FROM_LINES_HINT}
          </span>
        )}
      </div>
    );
  }
  return (
    <div className={ROW}>
      <span className={LABEL}>{field.label}</span>
      <EditableCell
        className="flex-1 min-w-0"
        fieldKey={field.key}
        value={value}
        onCommit={onCommit}
        placeholder="—"
        displayClassName={
          field.highlight
            ? "text-slate-900 bg-emerald-50 px-1.5 py-px rounded"
            : "text-slate-900"
        }
        emptyClassName={EMPTY}
        displayStyle={styleFor?.(field.key, value)}
      />
    </div>
  );
}

// Credit Check is set by hand (Green / Yellow / Red). Beside it, the customer's credit warning (Council Outlay 10,
// D21): over the credit limit or overdue invoices. Setting Green while there is one shows the warning in that edit,
// with "Set Green anyway" - a warning, never a stop.
function CreditCheckRow({ label, shipment, onCommit, styleFor }: { label: string; shipment: ShipmentItem; onCommit: CommitFn; styleFor?: StyleFor }) {
  const value = getFieldValue(shipment, "creditCheck");
  const credit = useCreditWarningView(shipment.customerId);
  const [green, setGreen] = useState<{ value: string; saw?: string } | null>(null);
  const commit: CommitFn = (fieldKey, next, links, saw) => {
    // The credit is asked before Green is saved, also while it is still being read (fault 276).
    if (checksCreditOnGreen(fieldKey, next, shipment.customerId)) setGreen({ value: next, saw });
    else onCommit(fieldKey, next, links, saw);
  };
  return (
    <>
      <div className={ROW}>
        <span className={LABEL}>{label}</span>
        <div className="flex-1 min-w-0">
          <EditableCell
            className="w-full"
            fieldKey="creditCheck"
            value={value}
            onCommit={commit}
            placeholder="—"
            displayClassName="text-slate-900"
            emptyClassName={EMPTY}
            displayStyle={styleFor?.("creditCheck", value)}
          />
          <CreditWarningLines lines={credit.lines} variant="inline" className="mt-0.5" />
          {credit.isError && <div className={HINT}>Credit could not be checked.</div>}
          {/* Information only (step 7): never part of "over the limit". */}
          {credit.unbilled && <div className={HINT}>{credit.unbilled}</div>}
        </div>
      </div>
      {green !== null && shipment.customerId && (
        <GreenCreditCheck
          customerId={shipment.customerId}
          onConfirm={() => {
            onCommit("creditCheck", green.value, undefined, green.saw);
            setGreen(null);
          }}
          onClose={() => setGreen(null)}
        />
      )}
    </>
  );
}

interface CargoCommercialCardProps {
  shipment: ShipmentItem;
  onCommit: CommitFn;
  styleFor?: StyleFor;
}

function CargoCommercialCard({
  shipment,
  onCommit,
  styleFor,
}: CargoCommercialCardProps) {
  const { visibleKeys } = useCardFields();
  // An air or road job leaves out its empty container type and TEU (user council O17, T9), here and in "Show all".
  const forMode = (col: CargoField[]) => fieldsForMode(col, shipment, (k) => getFieldValue(shipment, k));
  const right = [...forMode(CARGO_COMMERCIAL_R), ...(showsChargeableWeight(shipment) ? [CHARGEABLE_WEIGHT] : [])];
  const cargoShown = new Set(
    visibleKeys("cargo", [...CARGO_COMMERCIAL_L, ...right].map((f) => f.key)),
  );
  // A field the job's lines give a value for is read-only, here and in "Show all".
  const lock = (f: CargoField): CargoField => (lockedByLines(shipment, f.key) ? { ...f, ro: true, fromLines: true } : f);
  const left = forMode(CARGO_COMMERCIAL_L).map(lock);
  const cargoRow = (f: CargoField) => <CargoRow key={f.key} field={f} shipment={shipment} onCommit={onCommit} styleFor={styleFor} />;
  const rows = (col: CargoField[]) => col.filter((f) => cargoShown.has(f.key)).map(cargoRow);
  const lockedRows = Object.fromEntries(left.filter((f) => f.fromLines).map((f) => [f.key, cargoRow(f)]));

  return (
    <div className={CARD}>
      <SectionHeader
        icon={<InboxOutlined />}
        title="Cargo & Commercial"
        cardId="cargo"
        allFields={[...left, ...right]}
        shipment={shipment}
        onCommit={onCommit}
        styleFor={styleFor}
        // "Show all" shows Credit Check with its credit warning too.
        renderField={{ ...lockedRows, creditCheck: <CreditCheckRow label="Credit check" shipment={shipment} onCommit={onCommit} styleFor={styleFor} /> }}
      />
      <PairedColumns left={rows(left)} right={rows(right)} />
    </div>
  );
}

/* ── Main component ── */

export function ShipmentDetailContent() {
  const toast = useToast();
  const { jobNumber } = useParams<{ jobNumber: string }>();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { updateField, updateShipment, deleteShipment, unlinkMasterJob } = useShipmentMutations();
  const [assignOpen, setAssignOpen] = useState(false);
  const [unlinkOpen, setUnlinkOpen] = useState(false);
  // The master job the remove question names, as the card showed it when it was asked.
  const [unlinkFrom, setUnlinkFrom] = useState<Pick<ShipmentItem, "masterJobId" | "masterJobMczNumber">>({ masterJobId: null, masterJobMczNumber: null });
  const [unlinking, setUnlinking] = useState(false);
  const canDelete = useCanDeleteShipments();
  const { user } = useAuth();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [releasing, setReleasing] = useState(false);
  // The prepayment stop (Accounts Receivable step 7): the server's refusal of the release, and a manager's reason.
  const [releaseStop, setReleaseStop] = useState<ReleaseStop | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const canOverrideStop = useCanOverrideReleaseStop();
  // The cancel reason's dialog (D22): asked when the status is set to Cancelled Shipment, or opened to change the reason.
  // `saw`: the status, or the reason, as it stood when it was asked.
  const [cancelAsk, setCancelAsk] = useState<{ mode: "cancel" | "change"; saw?: string; reason: string } | null>(null);
  // Handled By about to be emptied: asked first.
  const [emptyHandledBy, setEmptyHandledBy] = useState<{ saw?: string } | null>(null);
  // Setting the status to Billing warns of what the job still lacks first (O11 / Q9 b): the Billing status picked.
  const [billingAsk, setBillingAsk] = useState<{ status: string; saw?: string } | null>(null);
  const queryClient = useQueryClient();
  // vyber poli zobrazenych v kartach (tuzka v hlavicce karty)
  const { visibleKeys: visibleCardKeys } = useCardFields();
  // Container panel to open/highlight when jumping to Cargo Details from a
  // container-number link.
  const [cargoFocusId, setCargoFocusId] = useState<string | null>(null);

  // Read on its own: the page loads no list (a shipment opened by link need not be one of the newest).
  const { shipment, isLoading, notFound, error, reload } = useShipment(jobNumber);
  // The payment warning at the House BoL release (Council Outlay 10, D20): read when the release dialog opens.
  const releaseCheck = useReleaseCheckState(shipment?.id, releaseOpen && !shipment?.houseBolRelease);
  // A manager approved a request for this release (Council Outlay 11, D16) and the approval can still be used:
  // the release goes through on it, for whoever makes it - nothing is stopped, and no reason is asked for.
  // Read when the dialog opens and every 30 seconds while it is open.
  const { pass: releasePass, read: passRead } = useReleasePass(shipment?.id, "house_bol", releaseOpen && !shipment?.houseBolRelease);
  // The check says the job is held for prepayment (not paid, or not invoiced yet): the server stops the release -
  // unless an approval stands. Asked of the check itself (mock test council n6), not only of a warning it shows: a
  // job held with nothing invoiced has no unpaid invoice to warn of, and the manager's reason box shows up front
  // rather than after a refused click. Only an answer read since the dialog opened counts (useReleaseCheckState).
  const releaseHeld = releaseStopLikely(releaseCheck.check);
  // Whether an approval stands is not read yet (for a short while only): "stopped" and the manager's reason
  // field wait for it, so neither shows for a moment over an approval. Not read at all, the stop is said as it is.
  const passChecking = releaseHeld && passRead === "checking";
  // Said up front - the server decides.
  const releaseStopAhead = releaseHeld && !releasePass && !passChecking;
  const releaseOnApproval = releaseHeld && !!releasePass && releaseStop === null;
  const reasonShown = canOverrideStop && (releaseStop !== null || releaseStopAhead);
  const reasonOk = overrideReasonOk(overrideReason);
  const releaseLabel =
    reasonShown && (reasonOk || releaseStop)
      ? "Release with a reason"
      : releaseStop
        ? "Try again"
        : releaseOnApproval
          ? RELEASE_ON_APPROVAL_LABEL
          : releaseCheck.state === "warn"
            ? "Release anyway"
            : "Release";
  // Said, never held against the release: the document goes by the payment, not by customs (owner's decision, 29 Dec 2026).
  const customsWarning = shipment ? customsReleaseWarning(shipment) : null;
  // Where the page was opened from, by the id in its address: the way back beside Shipments.
  const cameFrom = useShipmentCameFrom(jobNumber);

  // The invoicing data loads with the shipment, so the Costs Breakdown tab has it at once.
  const { data: invoicingData } = useInvoicing(shipment?.id ?? null);
  // The quote the costs were copied from, as the billing settings remember it.
  const costsQuoteRef = (invoicingData?.billingSettings?.quoteRef ?? "").trim();

  // Totals of the Costs Breakdown tab, shown on the Quote card.
  const costs = useCostsData(shipment);
  // The quote uploaded there, whose details the Quote card shows: the invoicing data brings it.
  const costsQuote = invoicingData?.costsQuote ?? null;
  // Its owner, in step with the Shipment Overview's Sales Person: the quote keeps the e-mail of one who has left the company.
  const { users, loaded: usersLoaded } = useUsers();
  const quoteOwner = usersLoaded ? quoteOwnerShown(costsQuote?.ownerName, shipment?.salesPerson, users) : costsQuote?.ownerName;


  const isManager = isDetailsManager(user?.role ?? "");
  // An air job has no Container Details tab unless a container was entered (user council O17).
  const visibleTabs = TABS.filter(
    (t) => (!t.managers || isManager) && (t.key !== "container" || showsContainerTab(shipment?.freightMode, shipment?.containers?.length ?? 0, shipment?.containerNumber)),
  );
  const TAB_KEYS = visibleTabs.map((t) => t.key);
  const rawTab = searchParams.get("tab");
  const activeTab = rawTab && TAB_KEYS.includes(rawTab) ? rawTab : "details";

  // New alerts are counted on the Alerts tab; they are seen once the tab is open - also those
  // that come while it is.
  const { newCount: newAlerts, markRead: markAlertsRead } = useShipmentAlerts(shipment?.id ?? "");
  // The notepad's open to-dos: their count shows on the Notes tab.
  const { openCount: openNotes } = useShipmentNotes(shipment?.id ?? "");
  useHandOverSeen(shipment?.id ?? "");
  useEffect(() => {
    if (activeTab === "alerts" && newAlerts > 0) markAlertsRead();
  }, [activeTab, newAlerts, markAlertsRead]);

  // history.replaceState changes the URL at once (Next keeps useSearchParams in step), as on
  // Invoicing: the tab opens on the click, with no server round trip first - a router.replace left
  // the old tab underlined and its content shown for as long as the server took (user council O24, x2).
  // The container marked on Container Details belongs to the opening from the main search.
  const setActiveTab = (key: string) => replaceSearchParams(pathname, { tab: key === "details" ? null : key, [CONTAINER_PARAM]: null });

  // From a Container Number link: the Container Details tab, seen from the top of the page.
  // The page glides up first (easing in and out) and the tab then fades in, so the shorter
  // tab does not make the page jump. With reduced motion asked for, it is all at once.
  const [containerFade, setContainerFade] = useState(false);
  // Issue invoice, opened from Costs Breakdown; it stays open while an invoice is being issued.
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueBusy, setIssueBusy] = useState(false);
  const closeIssue = () => {
    if (!issueBusy) setIssueOpen(false);
  };
  // The glide under way (its frame request and the listeners that stop it), so it can be stopped:
  // by another tab click, by the user's own scrolling, or by leaving the page.
  const glide = useRef<{ frame: number; stop: () => void } | null>(null);
  const stopGlide = () => glide.current?.stop();
  useEffect(() => () => glide.current?.stop(), []);
  // The fade belongs only to the opening from the link.
  useEffect(() => {
    if (activeTab !== "container") setContainerFade(false);
  }, [activeTab]);
  const openContainerTab = () => {
    if (glide.current) return; // already on its way
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const open = () => {
      // with reduced motion asked for, no fade either
      if (!reduced) setContainerFade(true);
      setActiveTab("container");
    };
    const from = window.scrollY;
    if (from < 2 || reduced) {
      window.scrollTo({ top: 0 });
      open();
      return;
    }
    const duration = Math.min(700, Math.max(380, from * 0.6));
    const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const t0 = performance.now();
    // The user scrolling meanwhile takes over: the glide stops and the tab opens where they are.
    const takeOver = () => {
      stop();
      open();
    };
    const stop = () => {
      if (glide.current) cancelAnimationFrame(glide.current.frame);
      glide.current = null;
      window.removeEventListener("wheel", takeOver);
      window.removeEventListener("touchstart", takeOver);
      window.removeEventListener("keydown", takeOver);
    };
    window.addEventListener("wheel", takeOver, { passive: true });
    window.addEventListener("touchstart", takeOver, { passive: true });
    window.addEventListener("keydown", takeOver);
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / duration);
      window.scrollTo({ top: Math.round(from * (1 - ease(t))) });
      if (t < 1) {
        if (glide.current) glide.current.frame = requestAnimationFrame(step);
      } else {
        stop();
        open();
      }
    };
    glide.current = { frame: requestAnimationFrame(step), stop };
  };

  if (isLoading) {
    return (
      <div className="flex justify-center p-20">
        <Spin size="large" />
      </div>
    );
  }

  if (!shipment) {
    return (
      <div className="p-10 text-center text-slate-500">
        {/* "Not found" is said only when the server said so; a request that failed is tried again. */}
        {notFound ? (
          "Shipment not found."
        ) : (
          <>
            Could not load the shipment - {error}.{" "}
            <Button size="small" onClick={() => reload()}>
              Retry
            </Button>
          </>
        )}{" "}
        <Link href="/shipments" className={LINK}>
          Back to list
        </Link>
      </div>
    );
  }

  // The shipment goes along: it need not be among the rows the list hook knows.
  // At user level only the Person in Charge and the Holiday Cover change the details (the server holds to the same).
  const detailsEditable = canChangeShipmentDetails(user, shipment);
  const commitField: CommitFn = (fieldKey, value, links, saw) => updateField(shipment.id, fieldKey, value, shipment, links, saw);
  // Setting the status to Cancelled Shipment asks why first (D22): the status and the reason then go in one write.
  // Setting it to Billing warns first of what the job still lacks (O11 / Q9 b); the user may set it all the same.
  const handleCommit: CommitFn = (fieldKey, value, links, saw) =>
    emptiesHandledBy(fieldKey, value, shipment.personInCharge)
      ? setEmptyHandledBy({ saw })
      : asksCancelReason(fieldKey, value, shipment.status)
      ? setCancelAsk({ mode: "cancel", saw, reason: shipment.cancelReason ?? "" })
      : asksBillingRelease(fieldKey, value, shipment.status)
        ? setBillingAsk({ status: value, saw })
        : commitField(fieldKey, value, links, saw);
  const confirmCancelReason = (reason: string) => {
    if (cancelAsk?.mode === "cancel") updateField(shipment.id, "status", CANCELLED_STATUS, { ...shipment, cancelReason: cancelAsk.reason }, cancelUpdate(reason), cancelAsk.saw);
    else if (cancelAsk) void saveShipment({ cancelReason: reason }, { label: "Cancel Reason", typed: reason, expected: { cancelReason: cancelAsk.reason } });
    setCancelAsk(null);
  };

  // A write of a field of its own (a party, a contact, opening hours): one that is refused is rolled
  // back and says why, instead of the value just snapping back.
  // `held`: the values it was opened on, and how the refusal of a colleague's newer one names the field.
  const saveShipment = (data: controllers.ShipmentUpdateRequest, held: { label: string; typed: string; expected: Record<string, string> }) =>
    updateShipment({ id: shipment.id, data: { ...data, expected: held.expected } }).catch((err) =>
      toast.error(changedMeanwhile(err).length > 0 ? saveProblem(err, held.label, held.typed) : apiErrorMessage(err)),
    );

  // Update a party's name + its CRM customer link together.
  const linkParty = (party: PartyField, name: string, customerId: string | null, saw: PartySeen) => {
    void saveShipment(partyUpdate(party, name, customerId), { label: COLUMN_MAP.get(party)?.title ?? party, typed: name, expected: linkHeldTo(party, { name: saw.name, id: saw.customerId }) });
  };

  // A shipper's or consignee's Contact: its name with the contact's id (null for one typed by hand).
  const commitContact = (field: ContactField, label: string, name: string, contactId: string | null, saw: LinkSeen) =>
    saveShipment(contactUpdate(field, name, contactId), { label, typed: name, expected: linkHeldTo(field, saw) });

  const styleFor = makeStyleFor(shipment);
  // Equipment & Depot on an air job with its container rows empty: the truck's Plate Number, named after the truck (mock test S21-044).
  const equipTitle = equipmentCardTitle(shipment, (k) => getFieldValue(shipment, k));
  // The list's red row text, which colours every value on the cards too: an original B/L not in hand.
  const oblWaiting = waitsForOriginalBl(buildRowData(shipment));
  // The quote the shipment was sold from is the one its Sales Number names, when that is the
  // reference of a sales quote.
  const salesNumber = (shipment.salesNumber ?? "").trim();
  const salesQuoteRef = isSalesQuoteRef(salesNumber) ? salesNumber : null;

  const confirmUnlinkMasterJob = async () => {
    setUnlinking(true);
    try {
      await unlinkMasterJob({ shipmentId: shipment.id, masterJobId: unlinkFrom.masterJobId });
      toast.success("Removed from master job");
    } catch (e) {
      toast.error(`Failed to remove from master job: ${apiErrorMessage(e)}`);
    } finally {
      setUnlinking(false);
      // Refused too: the card shows by now where the shipment is, and what was asked may no longer stand.
      setUnlinkOpen(false);
    }
  };

  // Releasing stamps the acting user server-side, so the browser only triggers
  // it and refreshes. A job on prepayment that is not paid is stopped by the server (step 7): its sentence stays in
  // the dialog - the release did not happen - and a manager sends it again with a reason.
  const openRelease = () => {
    setReleaseStop(null);
    setOverrideReason("");
    setReleaseOpen(true);
  };
  const confirmReleaseHouseBol = async () => {
    setReleasing(true);
    try {
      const reason = reasonShown && reasonOk ? overrideReason.trim() : "";
      await api.shipments.shipmentReleaseHouseBol(shipment.id, reason ? { paymentOverrideReason: reason } : {});
      // Whether it went through on a manager's approval is the server's to say: the job's request is read again
      // after the release and the toast worded from it - not from what the dialog had read before.
      const after = reason ? null : await readReleaseRequests(queryClient, shipment.id);
      const onApproval = releasedOnApproval(after?.find((r) => r.what === "house_bol"));
      // The approval is used now: the managers' queue and the asker's answers say so too.
      invalidateReleaseRequests(queryClient);
      await queryClient.invalidateQueries({ queryKey: ["shipments"] });
      const released = `${houseReleaseWords(shipment).short} released`;
      toast.success(reason ? `${released} with your reason` : onApproval ? `${released} on the manager's approval` : released);
      setReleaseOpen(false);
    } catch (e) {
      const stop = releaseStopOf(e);
      // Stopped although an approval seemed to stand (used or run out meanwhile): read again, so it is not promised twice.
      if (stop) invalidateReleaseRequests(queryClient);
      if (stop) setReleaseStop(stop);
      else toast.error(`Failed to release the ${houseReleaseWords(shipment).short}: ${apiErrorMessage(e)}`);
    } finally {
      setReleasing(false);
    }
  };

  const confirmDelete = async () => {
    setDeleting(true);
    try {
      await deleteShipment(shipment.id);
      toast.success("Shipment deleted");
      setDeleteOpen(false);
      router.push("/shipments");
    } catch (e) {
      toast.error(`Failed to delete shipment: ${apiErrorMessage(e)}`);
    } finally {
      setDeleting(false);
    }
  };

  const actionsMenu = {
    items: [
      {
        key: "delete",
        label: "Delete shipment",
        danger: true,
      },
    ],
    onClick: ({ key }: { key: string }) => {
      if (key === "delete") setDeleteOpen(true);
    },
  };

  // Shipment Status cells on this page offer only the shipment's Trade Direction statuses.
  const page = (
    <div className="bg-slate-50 min-h-full">
      {/* ── Header ── */}
      <div className="bg-white border-b border-slate-200 px-4 md:px-6 pt-3.5 pb-0">
        {/* Top row: the way back to the grid on the left, the actions, all one height and look, on the right. */}
        <div className="flex items-center justify-between gap-x-6 gap-y-2 flex-wrap">
          {/* The page it was opened from (a master job, the Cockpit...), then the Shipments list, as on a customer's page. */}
          <div className="flex flex-wrap items-center gap-x-2">
            {cameFrom && (
              <>
                <BackLink href={cameFrom.href}>{cameFrom.label}</BackLink>
                <span aria-hidden className="text-[13px] text-slate-300">·</span>
              </>
            )}
            <BackLink href="/shipments" arrow={!cameFrom}>Shipments</BackLink>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {/* Its Co-Loading sailing, or "Put on a sailing" where Co-Loading is for it (Council Outlay 14, A1). */}
            <ShipmentSailingChip shipment={shipment} className={HEADER_BTN} />
            {/* The shipment's quote, shown once: the sales quote in its Sales Number, with a link
                to its page. A shipment without one may still carry the reference its costs were
                copied from (Costs tab > Copy from quote): that is named as what it is, and is not
                made the shipment's quote. */}
            {salesQuoteRef ? (
              <SalesQuoteLink shipmentId={shipment.id} quoteNumber={salesQuoteRef} />
            ) : isSalesQuoteRef(costsQuoteRef) ? (
              <Link href={quoteHref(costsQuoteRef)} className={HEADER_BTN}>
                <SplitCellsOutlined />
                Costs copied from {costsQuoteRef}
              </Link>
            ) : (
              // Anything else is a reference of the old quotes module: it has no page to lead to.
              costsQuoteRef && <span className="text-[13px] text-slate-500 whitespace-nowrap">Costs copied from {costsQuoteRef}</span>
            )}

            {/* Actions dropdown: its one action is delete, which is for managers and up */}
            {canDelete && (
              <Dropdown menu={actionsMenu} trigger={["click"]}>
                <button className={HEADER_BTN}>
                  Actions <DownOutlined className="text-[10px]" />
                </button>
              </Dropdown>
            )}
          </div>
        </div>

        {/* The shipment at a glance - its job number first - above the tabs, on every tab */}
        <div className={`${APP_CARD} mt-3 px-5 pt-3 pb-2.5`}>
          <ShipmentFacts shipment={shipment} />
        </div>

        {/* Tabs: the app's tab bar (antd Tabs, as Trucking and Warehouse), on the band's bottom
            line. Tabs that don't fit the width (12 at 1440 px) go under its "…" menu, so History is
            always reachable (user council O24). A plain tab click forgets an earlier jump to a
            container, so Cargo Details opens at the top like every other tab. */}
        <Tabs
          activeKey={activeTab}
          // Every click, the open tab's too (onChange skips that): it still resets a jump to a container.
          onTabClick={(key) => {
            // What a tab holds unsaved (Warehouse → Pick-up's rows) would go with it: asked first.
            if (key !== activeTab && !confirmLeave()) return;
            stopGlide();
            setCargoFocusId(null);
            setActiveTab(key);
          }}
          tabBarGutter={22}
          // On a narrow screen Alerts and Notes To-Do are under the "…" menu: it carries their count.
          more={{
            icon: (
              <Badge count={newAlerts + openNotes} size="small" color="#ef4444" offset={[6, -2]} title={[newAlerts > 0 && `${newAlerts} new alerts`, openNotes > 0 && `${openNotes} open to-dos`].filter(Boolean).join(", ")}>
                <EllipsisOutlined className="!text-inherit" />
              </Badge>
            ),
          }}
          className="mt-3.5 -mb-px [&_.ant-tabs-nav::before]:!border-b-0 [&>.ant-tabs-nav]:!mb-0 [&_.ant-tabs-tab]:!text-[13px] [&_.ant-tabs-tab]:!py-2.5"
          items={visibleTabs.map((tab) => ({
            key: tab.key,
            label:
              tab.key === "alerts" && newAlerts > 0 ? (
                <Badge count={newAlerts} size="small" color="#ef4444" offset={[8, -2]} title={`${newAlerts} new`}>
                  <span className="text-inherit">{tab.label}</span>
                </Badge>
              ) : tab.key === "notes" && openNotes > 0 ? (
                // The open to-dos, as the Alerts tab shows its new alerts.
                <Badge count={openNotes} size="small" color="#ef4444" offset={[8, -2]} title={`${openNotes} open`}>
                  <span className="text-inherit">{tab.label}</span>
                </Badge>
              ) : tab.key === "notes" && shipment.freeComments?.trim() ? (
                // No open to-do, but the older Free Comments hold a note: the tab says so.
                <Badge dot color="#6366f1" offset={[6, 0]} title="Free Comments hold a note">
                  <span className="text-inherit">{tab.label}</span>
                </Badge>
              ) : (
                tab.label
              ),
          }))}
        />
      </div>

      {/* ── Tab content ── */}
      <div className="px-4 md:px-6 pt-4 pb-8">
        {!detailsEditable && (activeTab === "details" || activeTab === "cargo" || activeTab === "container") && (
          <Alert
            type="info"
            showIcon
            className="mb-4"
            message="View only: only the user in Handled By or Holiday Cover, or a manager, can change its details."
          />
        )}
        {/* A cancelled job says why on every tab (D22); the reason is changed in the Shipment Overview card. */}
        <CancelledNotice shipment={shipment} />
        {/* Whoever may delete a job is a manager: they alone send again. */}
        <ShipmentSendAgain shipmentId={shipment.id} manager={canDelete} />
        {isCancelled(shipment.status) && <OpenInvoicesNotice shipmentId={shipment.id} className="mb-4" />}
        {activeTab === "details" && (
          <DetailsGuard editable={detailsEditable}>
          <div className="space-y-4">
            {/* The shipment's progress through its stages */}
            <ShipmentProgress shipment={shipment} />
            {/* What the red values mean, said once above the cards (user council M23). */}
            {oblWaiting && (
              <div className={HINT}>
                <span className="font-semibold text-[#b91c1c]">Values in red</span>: this job waits for an original B/L. Its House or Master BoL Type is OBL and
                neither Originals Received nor Telex Release Received has a day yet, as the red rows of the Shipments list.
              </div>
            )}

          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_296px] 2xl:grid-cols-[minmax(0,1fr)_320px] gap-4 items-start">
            {/* ── MAIN COLUMN ── the cards in the order a shipment is worked: overview, commercial parties, dates,
                parties, transport documents, equipment, quote, cargo, admin. Cards side by side
                stretch to one height, so the page has no holes. */}
            {/* Labels 160px wide from lg up, so "Shipping line / Coloader" or "Incoterms Destination" keep to one line. */}
            <div className="@container flex flex-col gap-4 min-w-0 lg:[--lw:160px]">
              {/* SHIPMENT OVERVIEW */}
              <div className={CARD}>
                {/* Left is "who and what", right is "where, when and in which state". Only what
                    no other card shows (owner decision, 17 Nov 2026): the ports are in References &
                    Routing, ETD / ETA in Key Dates, the container and BoL numbers in Carrier & Bill
                    of Lading, the customer's contact and reference in Parties & Agents, Handled By
                    in Basic Information. Fields are declared as a list so the field chooser can
                    filter them. */}
                {(() => {
                  // In the words of the job's freight mode (user council O17): the shipping line is the airline on air.
                  const left: FieldDef[] = fieldsForMode<FieldDef>([
                    // Internal Reference is in Basic Information.
                    { key: "masterJob", label: "Master Job", ro: true },
                    { key: "freightMode", label: "Freight Mode" },
                    { key: "tradeDirection", label: "Trade Direction" },
                    { key: "loadType", label: "Load Type" },
                    { key: "serviceType", label: "Service Type" },
                    { key: "customer", label: "Customer", ro: true },
                    { key: "serviceName", label: "Service Name" },
                    // The shipment's own Sales Person: the Quote card shows the uploaded quote's owner instead.
                    { key: "salesPerson", label: "Sales Person", ro: true },
                    // Edited here with the grid's dropdown; the server takes them in any update (user council O8).
                    { key: "incotermOrigin", label: "Incoterms Origin" },
                    { key: "incotermDestination", label: "Incoterms Destination" },
                    // Free Comments are kept in the Notes To-Do tab.
                    { key: "houseBolRelease", label: "House BoL Release" },
                  ], shipment, (k) => getFieldValue(shipment, k));
                  const right: FieldDef[] = fieldsForMode<FieldDef>([
                    { key: "status", label: "Shipment Status" },
                    // Why it was cancelled (D22): shown on a cancelled job only.
                    { key: "cancelReason", label: "Cancel Reason" },
                    // Follows the paperwork; its manual steps are set in the Customs tab.
                    { key: "customsStatus", label: "Customs Status", ro: true },
                    { key: "invoicingStatus", label: "Invoicing Status" },
                    { key: "shipmentsDate", label: "Shipments Month", ro: true },
                    { key: "shipmentsYear", label: "Year", ro: true },
                    { key: "shippingLine", label: "Shipping line / Coloader" },
                    { key: "freightPayableAt", label: "Freight Payable At" },
                  ], shipment, (k) => getFieldValue(shipment, k))
                    // Left out of the card's fields, and so of "Show all (N)", on a job that is not
                    // cancelled: its row shows nothing there ("Show all (19)" listed 18, user council O25).
                    .filter((f) => f.key !== "cancelReason" || isCancelled(shipment.status));

                  // Radky, ktere nejsou obycejny FieldRow
                  const custom: Record<string, React.ReactNode> = {
                    cancelReason: (
                      <CancelReasonRow status={shipment.status} reason={shipment.cancelReason} onChange={detailsEditable ? () => setCancelAsk({ mode: "change", reason: shipment.cancelReason ?? "" }) : undefined} />
                    ),
                    invoicingStatus: (
                      <>
                        <InvoicingStatusRow shipment={shipment} value={getFieldValue(shipment, "invoicingStatus")} onCommit={handleCommit} styleFor={styleFor} />
                        <LinesInvoicedRow shipment={shipment} />
                      </>
                    ),
                    houseBolRelease: (
                      <HouseBolReleaseRow
                        words={houseReleaseWords(shipment)}
                        shipmentId={shipment.id}
                        releasedAt={shipment.houseBolRelease}
                        warehouseReleased={shipment.warehouseReleasedDate ?? ""}
                        onRelease={openRelease}
                      />
                    ),
                    masterJob: (
                      <div className={ROW}>
                        <span className={LABEL}>Master Job</span>
                        {/* Wraps, so a long reference (MCZCONSOL00000007) puts "remove" under it rather than over it. */}
                        <div className="flex-1 min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          {/* The app's link colour (antd's link), like Customer below. */}
                          {shipment.masterJobMczNumber ? (
                            <>
                              {shipment.masterJobId ? (
                                <MasterJobHoverCard masterJobId={shipment.masterJobId} mczNumber={String(shipment.masterJobMczNumber)}>
                                  {/* A link, so it also opens in a new tab. */}
                                  <Link href={`/master-jobs?open=${shipment.masterJobId}`} className={`${REF} ${LINK}`}>
                                    {shipment.masterJobMczNumber}
                                  </Link>
                                </MasterJobHoverCard>
                              ) : (
                                <span className={REF}>{shipment.masterJobMczNumber}</span>
                              )}
                              {detailsEditable && (
                                <button
                                  onClick={() => {
                                    setUnlinkFrom(shipment);
                                    setUnlinkOpen(true);
                                  }}
                                  className="text-[12px] text-slate-500 hover:text-red-600 cursor-pointer bg-transparent border-none p-0"
                                >
                                  remove
                                </button>
                              )}
                            </>
                          ) : detailsEditable ? (
                            <button type="button" onClick={() => setAssignOpen(true)} className={`${BTN_PRIMARY} ${BTN_SM} !text-white hover:!text-white`}>
                              Link to master job
                            </button>
                          ) : (
                            <span className={EMPTY}>—</span>
                          )}
                        </div>
                      </div>
                    ),
                    customer: (
                      <CustomerLinkField label="Customer" customersOnly name={shipment.customer} customerId={shipment.customerId} onChange={(n, id, saw) => linkParty("customer", n, id, saw)} />
                    ),
                    shipper: (
                      <CustomerLinkField label="Shipper" name={shipment.shipper} customerId={shipment.shipperId} onChange={(n, id, saw) => linkParty("shipper", n, id, saw)} />
                    ),
                    consignee: (
                      <CustomerLinkField label="Consignee" name={shipment.consignee} customerId={shipment.consigneeId} onChange={(n, id, saw) => linkParty("consignee", n, id, saw)} />
                    ),
                    // Not a column of the Shipments grid, so getFieldValue knows no such key: read
                    // from the shipment itself. It is changed in the Quote card below, so an old
                    // name here is only marked.
                    salesPerson: (
                      <PersonRoRow
                        label="Sales Person"
                        value={shipment.salesPerson}
                        mark={<UnlinkedPersonMark value={shipment.salesPerson} hint="pick one in the Quote card" />}
                      />
                    ),
                  };

                  const allKeys = [...left, ...right].map((f) => f.key);
                  const shown = new Set(visibleCardKeys("overview", allKeys));
                  const renderCol = (col: FieldDef[]) =>
                    col.filter((f) => shown.has(f.key)).map((f) =>
                      custom[f.key] ? (
                        <React.Fragment key={f.key}>{custom[f.key]}</React.Fragment>
                      ) : f.ro ? (
                        <RoRow key={f.key} label={f.label} value={getFieldValue(shipment, f.key)} />
                      ) : (
                        <FieldRow key={f.key} label={f.label} fieldKey={f.key} value={getFieldValue(shipment, f.key)} customsOffice={shipment.customsOffice} shipmentId={shipment.id} onCommit={handleCommit} styleFor={styleFor} />
                      ),
                    );

                  return (
                    <>
                      <SectionHeader
                        icon={<ProfileOutlined />}
                        title="Shipment Overview"
                        cardId="overview"
                        allFields={[...left, ...right]}
                        shipment={shipment}
                        onCommit={handleCommit}
                        styleFor={styleFor}
                        renderField={custom}
                      />
                      <div className={`${CARD_BODY} ${COLS2}`}>
                        <div className="min-w-0">{renderCol(left)}</div>
                        <div className="min-w-0">{renderCol(right)}</div>
                      </div>
                    </>
                  );
                })()}
              </div>

              {/* COMMERCIAL PARTIES — narrow labels (the longest is "Postcode / Country"), so long addresses fit */}
              <div className={`${CARD} [--lw:136px]`}>
                {(() => {
                  const left: FieldDef[] = [
                    { key: "shipper", label: "Shipper", ro: true },
                    { key: "shipperContact", label: "Contact", ro: true },
                    { key: "pickupAddress", label: "Pick-up Address" },
                    { key: "pickupPlace", label: "Pick-up Postcode / Country", ro: true },
                    { key: "shipperOpening", label: "Opening Hours", ro: true },
                  ];
                  const right: FieldDef[] = [
                    { key: "consignee", label: "Consignee", ro: true },
                    { key: "consigneeContact", label: "Contact", ro: true },
                    { key: "deliveryAddress", label: "Delivery Address" },
                    { key: "deliveryPlace", label: "Delivery Postcode / Country", ro: true },
                    { key: "consigneeOpening", label: "Opening Hours", ro: true },
                    // Who to call and when, at the end so the two columns mirror row for row: an approved
                    // Import Instructions form fills them (E5).
                    { key: "deliveryPhone", label: "Delivery Phone" },
                    { key: "deliveryNotes", label: "Delivery Notes" },
                  ];
                  const custom: Record<string, React.ReactNode> = {
                    pickupPlace: (
                      <StopPlaceRow
                        postcode={shipment.pickupPostcode}
                        country={shipment.pickupCountry}
                        onSave={(postcode, country, saw) =>
                          saveShipment(
                            { pickupPostcode: postcode, pickupCountry: country },
                            { label: "Pick-up Postcode / Country", typed: [postcode, country].filter(Boolean).join(" "), expected: { pickupPostcode: saw.postcode, pickupCountry: saw.country } },
                          )
                        }
                      />
                    ),
                    deliveryPlace: (
                      <StopPlaceRow
                        postcode={shipment.deliveryPostcode}
                        country={shipment.deliveryCountry}
                        onSave={(postcode, country, saw) =>
                          saveShipment(
                            { deliveryPostcode: postcode, deliveryCountry: country },
                            { label: "Delivery Postcode / Country", typed: [postcode, country].filter(Boolean).join(" "), expected: { deliveryPostcode: saw.postcode, deliveryCountry: saw.country } },
                          )
                        }
                      />
                    ),
                    shipper: (
                      <CustomerLinkField label="Shipper" name={shipment.shipper} customerId={shipment.shipperId} onChange={(n, id, saw) => linkParty("shipper", n, id, saw)} />
                    ),
                    shipperContact: (
                      <PartyContactField label="Contact" value={shipment.shipperContact} contactId={shipment.shipperContactId} customerId={shipment.shipperId} onChange={(n, id, saw) => commitContact("shipperContact", "Shipper's Contact", n, id, saw)} />
                    ),
                    shipperOpening: (
                      <OpeningHoursRow
                        from={shipment.shipperOpeningFrom}
                        to={shipment.shipperOpeningTo}
                        onChange={(f, t, saw) =>
                          saveShipment(
                            { shipperOpeningFrom: f, shipperOpeningTo: t },
                            { label: "Shipper's Opening Hours", typed: [f, t].filter(Boolean).join("–"), expected: { shipperOpeningFrom: saw.from, shipperOpeningTo: saw.to } },
                          )
                        }
                      />
                    ),
                    consignee: (
                      <CustomerLinkField label="Consignee" name={shipment.consignee} customerId={shipment.consigneeId} onChange={(n, id, saw) => linkParty("consignee", n, id, saw)} />
                    ),
                    consigneeContact: (
                      <PartyContactField label="Contact" value={shipment.consigneeContact} contactId={shipment.consigneeContactId} customerId={shipment.consigneeId} onChange={(n, id, saw) => commitContact("consigneeContact", "Consignee's Contact", n, id, saw)} />
                    ),
                    consigneeOpening: (
                      <OpeningHoursRow
                        from={shipment.consigneeOpeningFrom}
                        to={shipment.consigneeOpeningTo}
                        onChange={(f, t, saw) =>
                          saveShipment(
                            { consigneeOpeningFrom: f, consigneeOpeningTo: t },
                            { label: "Consignee's Opening Hours", typed: [f, t].filter(Boolean).join("–"), expected: { consigneeOpeningFrom: saw.from, consigneeOpeningTo: saw.to } },
                          )
                        }
                      />
                    ),
                  };

                  const allKeys = [...left, ...right].map((f) => f.key);
                  const shown = new Set(visibleCardKeys("parties", allKeys));
                  const renderCol = (col: FieldDef[]) =>
                    col.filter((f) => shown.has(f.key)).map((f) =>
                      custom[f.key] ? (
                        <React.Fragment key={f.key}>{custom[f.key]}</React.Fragment>
                      ) : (
                        <FieldRow key={f.key} label={f.label} fieldKey={f.key} value={getFieldValue(shipment, f.key)} customsOffice={shipment.customsOffice} shipmentId={shipment.id} onCommit={handleCommit} styleFor={styleFor} />
                      ),
                    );

                  return (
                    <>
                      <SectionHeader
                        icon={<ShopOutlined />}
                        title="Commercial Parties"
                        cardId="parties"
                        allFields={[...left, ...right]}
                        shipment={shipment}
                        onCommit={handleCommit}
                        styleFor={styleFor}
                        renderField={custom}
                      />
                      <div className={`${CARD_BODY} ${COLS2}`}>
                        <div className="min-w-0">{renderCol(left)}</div>
                        <div className="min-w-0">{renderCol(right)}</div>
                      </div>
                    </>
                  );
                })()}
              </div>

              {/* KEY DATES */}
              <DetailCard
                icon={<CalendarOutlined />}
                title="Key Dates"
                cardId="dates"
                columns={[KEY_DATES_L, KEY_DATES_R]}
                paired
                // Wider labels so "Closing Date (Cargo Closing)" and "Actual Departure Week" keep to one line; not on a
                // small laptop, where the date boxes beside them would run out of their column.
                className="lg:[--lw:148px] 2xl:[--lw:196px]"
                shipment={shipment}
                onCommit={handleCommit}
                styleFor={styleFor}
                renderAfter={{
                  actualDeparture: <TaxDateLockNote shipmentId={shipment.id} />,
                  actualArrival: <TaxDateLockNote shipmentId={shipment.id} />,
                  plannedDeliveryDate: <TaxDateLockNote shipmentId={shipment.id} whenDeliveryDated />,
                  // A manager takes back a dismissed missed cut-off here too, not only from the audit line (council P13).
                  closingDate: <JobDismissedCutoffs shipmentId={shipment.id} jobNumber={shipment.jobNumber} className="mt-1" />,
                }}
              />

              {/* CARRIER & BILL OF LADING  |  EQUIPMENT & DEPOT */}
              <div className="grid grid-cols-1 @min-[760px]:grid-cols-2 gap-4">
                <DetailCard
                  icon={<FileProtectOutlined />}
                  title={carrierCardTitle(shipment)}
                  cardId="carrier"
                  className="h-full"
                  columns={[withReleasesApart(CARRIER_BOL, shipment)]}
                  shipment={shipment}
                  onCommit={handleCommit}
                  styleFor={styleFor}
                  renderField={{
                    // Not a column of the Shipments table, so read straight from the shipment.
                    carrierCode: <RoRow label="Carrier code" value={shipment.carrierCode} />,
                    carrierRelease: (
                      <RoRow label="Carrier's Release" value={carrierReleaseText(shipment.masterJobRelease)} title="Recorded on the master job. It does not release this shipment at the warehouse: its own release does." wrap />
                    ),
                    containerNumber: (
                      <ContainerNumberLinkRow value={shipment.containerNumber} onOpen={openContainerTab} />
                    ),
                  }}
                />
                <DetailCard
                  icon={equipTitle === "Truck" ? <CarOutlined /> : <ContainerOutlined />}
                  title={equipTitle}
                  cardId="equip"
                  layout="stack"
                  // Labels 170px wide, so "Delivery/Pick-Up Address" keeps to one line.
                  className="h-full lg:[--lw:170px]"
                  columns={[EQUIP_DEPOT_L, EQUIP_DEPOT_R]}
                  shipment={shipment}
                  onCommit={handleCommit}
                  styleFor={styleFor}
                />
              </div>

              {/* REFERENCES & ROUTING  |  PARTIES & AGENTS */}
              <div className="grid grid-cols-1 @min-[760px]:grid-cols-2 gap-4">
                <DetailCard
                  icon={<NodeIndexOutlined />}
                  title="References & Routing"
                  cardId="refsRouting"
                  className="h-full"
                  columns={[REFS_ROUTING]}
                  shipment={shipment}
                  onCommit={handleCommit}
                  styleFor={styleFor}
                />
                <DetailCard
                  icon={<TeamOutlined />}
                  title="Parties & Agents"
                  cardId="partiesAgents"
                  className="h-full"
                  columns={[PARTIES_AGENTS]}
                  shipment={shipment}
                  onCommit={handleCommit}
                  styleFor={styleFor}
                  renderField={{
                    // Any company of the Customer Database, and one of its saved contacts (or a typed name).
                    agent: <CustomerLinkField label="Agent" name={shipment.agent} customerId={shipment.agentId} onChange={(n, id, saw) => linkParty("agent", n, id, saw)} />,
                    agentPic: (
                      <PartyContactField label="Agent's Contact" value={shipment.agentPic} contactId={shipment.agentPicContactId} customerId={shipment.agentId} onChange={(n, id, saw) => commitContact("agentPic", "Agent's Contact", n, id, saw)} />
                    ),
                  }}
                />

              </div>

              {/* CARGO & COMMERCIAL */}
              <CargoCommercialCard shipment={shipment} onCommit={handleCommit} styleFor={styleFor} />

              {/* QUOTE — full width, the money of the shipment */}
              <div className={CARD}>
                {(() => {
                  // The money comes straight from the Costs Breakdown tab, in the billing currency.
                  // Without costs the row shows its empty "—", in the light grey every empty value has.
                  // With rows that need a rate and no rates read, no figure is right: the row says so, not "—" (SHP-1323).
                  const noRates = !costs.ratesLoading && !costs.fx && costs.totals.unconvertibleRowCount > 0;
                  // Nor is a sum that leaves a line out: which currency has no rate is said, as in the list (fault 18).
                  const leftOut = !!costs.fx && costs.totals.unconvertibleRowCount > 0;
                  // Costs that could not be read are no "—" either: the Costs Breakdown tab says why, with Retry (fault 16).
                  const amount = (v: number) => (costs.costsUnread ? "The costs could not be loaded" : noRates ? "The ČNB rates could not be loaded" : leftOut ? noRateText(costs.totals.missingCurrencies) : costs.totals.hasAny ? `${money(v)} ${costs.billingCur}` : "");
                  // The rest is the quote uploaded there; nothing else on this card is typed in. Ok while
                  // the quote is valid, Check once its date has passed (as Create shipment sets it).
                  const validUntil = costsQuote?.validUntil ?? null;
                  const validity = validUntil ? (validUntil >= businessToday() ? "Ok" : "Check") : null;
                  const custom: Record<string, React.ReactNode> = {
                    // The shipment's own Sales Reference, edited here as in the grid; without one, the quote its costs were copied from.
                    salesNumber: <SalesReferenceRow key="salesNumber" shipment={shipment} costsQuoteRef={costsQuoteRef} onCommit={handleCommit} styleFor={styleFor} />,
                    selling: <RoRow key="selling" label="Selling total" value={amount(costs.totals.sellTotal)} />,
                    buying: <RoRow key="buying" label="Total Buying Costs" value={amount(costs.totals.buyTotal)} />,
                    profit: <RoRow key="profit" label="Profit" value={amount(costs.totals.sellTotal - costs.totals.buyTotal)} />,
                    quoteValidity: <RoRow key="quoteValidity" label="Quote Validity" value={validUntil && formatDate(validUntil)} />,
                    validityStatus: <RoRow key="validityStatus" label="Validity Status" value={validity} />,
                    // The quote's owner is kept by e-mail: shown by name, as the Shipment Overview does (SHP-0644). With no
                    // quote uploaded to the costs (one linked by hand), or its owner gone, the shipment's own.
                    salesPerson: <PersonRoRow key="salesPerson" label="Sales Person" value={quoteOwner || shipment.salesPerson} />,
                  };
                  const allKeys = [...QUOTE_L, ...QUOTE_R].map((f) => f.key);
                  const shown = new Set(visibleCardKeys("quote", allKeys));
                  const renderCol = (col: FieldDef[]) =>
                    col.filter((f) => shown.has(f.key)).map((f) => <React.Fragment key={f.key}>{custom[f.key]}</React.Fragment>);

                  return (
                    <>
                      <SectionHeader
                        icon={<CalculatorOutlined />}
                        title="Quote"
                        cardId="quote"
                        allFields={[...QUOTE_L, ...QUOTE_R]}
                        shipment={shipment}
                        onCommit={handleCommit}
                        styleFor={styleFor}
                        renderField={custom}
                      />
                      <PairedColumns left={renderCol(QUOTE_L)} right={renderCol(QUOTE_R)} />
                    </>
                  );
                })()}
              </div>

              {/* BASIC INFORMATION — admin of the job, at the bottom */}
              <div className={CARD}>
                {(() => {
                  const left: FieldDef[] = [
                    { key: "jobNumber", label: "Internal Reference", ro: true },
                    { key: "department", label: "Department" },
                    { key: "createdOn", label: "Created On", ro: true },
                  ];
                  const right: FieldDef[] = [
                    { key: "personInCharge", label: "Handled By" },
                    { key: "holidayCover", label: "Holiday Cover" },
                    { key: "createdBy", label: "Created By", ro: true },
                  ];
                  const allKeys = [...left, ...right].map((f) => f.key);
                  const shown = new Set(visibleCardKeys("basic", allKeys));
                  const renderCol = (col: FieldDef[]) =>
                    col.filter((f) => shown.has(f.key)).map((f) =>
                      f.key === "createdBy" ? (
                        <PersonRoRow key={f.key} label={f.label} value={getFieldValue(shipment, f.key)} />
                      ) : f.ro ? (
                        <RoRow key={f.key} label={f.label} value={getFieldValue(shipment, f.key)} />
                      ) : (
                        <FieldRow key={f.key} label={f.label} fieldKey={f.key} value={getFieldValue(shipment, f.key)} customsOffice={shipment.customsOffice} shipmentId={shipment.id} onCommit={handleCommit} styleFor={styleFor} />
                      ),
                    );

                  return (
                    <>
                      <SectionHeader
                        icon={<InfoCircleOutlined />}
                        title="Basic Information"
                        cardId="basic"
                        allFields={[...left, ...right]}
                        shipment={shipment}
                        onCommit={handleCommit}
                        styleFor={styleFor}
                      />
                      <PairedColumns left={renderCol(left)} right={renderCol(right)} />
                    </>
                  );
                })()}
              </div>
            </div>

            {/* ── SIDEBAR ── cargo handling, the task list, then the checks */}
            <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-1 xl:self-stretch xl:content-start gap-4 items-start [--lw:118px]">
              {/* CARGO HANDLING — what the cargo needs, ahead of the tasks */}
              <DetailCard
                icon={<WarningOutlined />}
                title="Cargo Handling"
                // "Temperature Controlled" on one line.
                className="[--lw:170px]"
                columns={[CARGO_HANDLING_FIELDS]}
                shipment={shipment}
                onCommit={handleCommit}
                styleFor={styleFor}
                renderBefore={{
                  dangerous: (
                    <StackabilityRow
                      value={shipmentStackability(shipment.cargoDimensions ?? [])}
                      onPick={(stackable) => {
                        // A new row goes on the first container, else on the shipment.
                        const containerId = shipment.containers?.find((c) => c.id)?.id ?? null;
                        updateShipment({
                          id: shipment.id,
                          // Held to the lines it was worked out from, as Cargo Details' own saves are (Y10).
                          data: {
                            cargoDimensions: withShipmentStackability(shipment.cargoDimensions ?? [], stackable, containerId),
                            expectedCargoDimensions: shipment.cargoDimensions ?? [],
                          },
                        }).catch((err) => toast.error(apiErrorMessage(err)));
                      }}
                    />
                  ),
                }}
              />

              {/* TASKS — under Cargo Handling, ahead of the compliance checks */}
              <div className={CARD}>
                <SectionHeader icon={<CheckSquareOutlined />} title="Tasks" />
                <div className="px-4 pt-2.5 pb-2 min-h-0 overflow-y-auto">
                  <div className={`${LABEL_TEXT} mb-1`}>
                    {workflowHeading(shipment.tradeDirection, shipment.department)}
                  </div>
                  {/* The ticks and what they open (Tell the customer, Record an event) go by the
                      server's own rules, not the details rule: not disabled with the card. */}
                  <ConfigProvider componentDisabled={false}>
                    <TasksPanel shipment={shipment} />
                  </ConfigProvider>
                </div>
              </div>

              <DetailCard icon={<SafetyCertificateOutlined />} title="Compliance" cardId="compliance" className="[--lw:150px]" columns={[COMPLIANCE_FIELDS]} shipment={shipment} onCommit={handleCommit} styleFor={styleFor}
                // Read only (the Claim tab sets it), but coloured as in the list: Yes red, No green.
                renderField={{ claim: <RoRow label="Claim" value={shipment.claim} style={styleFor("claim", shipment.claim)} /> }}
              />
              {/* Named by its two fields, as Equipment & Depot is: a longer name ran onto three lines beside its tools. */}
              <DetailCard icon={<HomeOutlined />} title="HUB & CFS" cardId="destinationRouting" columns={[DESTINATION_ROUTING_FIELDS]} shipment={shipment} onCommit={handleCommit} styleFor={styleFor} />
            </div>
          </div>
          </div>
          </DetailsGuard>
        )}

        {activeTab === "cargo" && (
          <DetailsGuard editable={detailsEditable}>
          {/* Keyed by the shipment, so opening another shipment starts the tab afresh. */}
          <CargoDetailsTab
            key={shipment.id}
            shipment={shipment}
            readOnly={!detailsEditable}
            focusContainerId={cargoFocusId}
            // A refused line (e.g. a UN number that is not four digits) is rolled back and said.
            onChange={(data) =>
              updateShipment({ id: shipment.id, data }).catch((err) => {
                toast.error(apiErrorMessage(err));
                throw err;
              })
            }
          />
          </DetailsGuard>
        )}

        {activeTab === "costs" && <CostsTab shipment={shipment} onIssueInvoice={() => setIssueOpen(true)} />}

        {/* Issue invoice from Costs Breakdown: Invoicing's own Invoice panel (same preview, checks,
            issuing and PDF), on this page instead of leading away to Invoicing. A click beside it
            leaves it open (the note, customer and DUZP picked stay); while an invoice is issued and
            its PDF downloaded it can't be closed at all, or the email step would be lost with it. */}
        <AppModal
          open={issueOpen}
          onClose={closeIssue}
          title="Issue invoice"
          size="xlarge"
          footer={null}
          maskClosable={false}
          closable={!issueBusy}
        >
          {/* Issued from the job itself: no note that the job is not released for Billing (Invoicing keeps it) */}
          <InvoicePanel shipment={shipment} section="invoice" billingStatusWarning={false} onOpenCosts={closeIssue} onBusyChange={setIssueBusy} />
        </AppModal>

        {activeTab === "documents" && <DocumentsTab shipment={shipment} />}

        {activeTab === "warehouse" && <ShipmentWarehouseTab shipment={shipment} />}

        {activeTab === "tracking" && <TrackingTab shipment={shipment} onOpen={setActiveTab} />}

        {activeTab === "container" && (
          <div
            // Opened from a Container Number link: the tab fades in (CSS @starting-style).
            className={containerFade ? "transition-[opacity,translate] duration-300 ease-out starting:opacity-0 starting:translate-y-1.5" : undefined}
            onTransitionEnd={(e) => e.target === e.currentTarget && setContainerFade(false)}
          >
          <DetailsGuard editable={detailsEditable}>
          {/* Keyed as Cargo Details is: what is typed belongs to the shipment it was typed in. */}
          <ContainerDetailsTab
            key={shipment.id}
            shipment={shipment}
            readOnly={!detailsEditable}
            // A refused save is said; the tab then shows the saved list again. Held to the containers
            // the tab started from, as Cargo Details' line saves are.
            onChange={(containers, expectedContainers) =>
              updateShipment({ id: shipment.id, data: { containers, expectedContainers } }).catch((err) => {
                toast.error(apiErrorMessage(err));
                throw err;
              })
            }
            onOpenCargo={(containerId) => {
              setCargoFocusId(containerId);
              setActiveTab("cargo");
            }}
            showContainerId={containerToShow(searchParams)}
          />
          </DetailsGuard>
          </div>
        )}

        {/* Only the Customs card: the documents are in the Documents tab, and customs reviews them in the Customs section. */}
        {activeTab === "customs" && <CustomsTab section="details" shipment={shipment} onCommit={handleCommit} />}

        {activeTab === "claim" && <ClaimsTab shipment={shipment} />}

        {activeTab === "alerts" && <NotificationsTab shipment={shipment} onOpen={setActiveTab} />}

        {activeTab === "history" && isManager && <HistoryTab shipmentId={shipment.id} job={shipment} />}

        {activeTab === "notes" && <NotesTab shipment={shipment} freeCommentsEditable={detailsEditable} onSaveFreeComments={(value, saw) => handleCommit("freeComments", value, undefined, saw)} />}
      </div>

      <MasterJobDialog
        open={assignOpen}
        onClose={() => setAssignOpen(false)}
        shipments={[shipment]}
        initialSelectedIds={[shipment.id]}
      />

      {/* The app's confirmation, as Master Jobs asks it when a shipment is removed there. */}
      <ConfirmModal
        open={unlinkOpen}
        danger
        width={520}
        title={
          <>
            Remove <span className={`${REF} font-bold`}>{shipment.jobNumber ?? shipment.id}</span> from master job{" "}
            <span className={`${REF} font-bold`}>{unlinkFrom.masterJobMczNumber}</span>?
          </>
        }
        description={unlinkDescription(shipment.loadType === FULL_LOAD)}
        confirmLabel="Remove"
        loading={unlinking}
        // Under way it can't be called off, so the question stays until the server answered.
        cancelDisabled={unlinking}
        onConfirm={confirmUnlinkMasterJob}
        onClose={() => {
          if (!unlinking) setUnlinkOpen(false);
        }}
      />


      {/* The app's confirmation: the question once, in the title, and what the release does.
          Wide enough for the title on one line with the longest job number (CZPROJECT…). */}
      {/* With the payment warning (D20) when the job's invoice is unpaid and the customer is on prepayment or
          has overdue invoices: "Release anyway". A check that fails leaves a small note only. A job on prepayment
          that is not paid is stopped by the server (step 7): said up front when the check knows it, the server's
          sentence once it refused, and a manager's reason field to release it all the same. A user who is stopped
          asks a manager from here (Council Outlay 11, D16); where that request stands is shown to both. Once a
          manager approved it, the dialog says the release goes through on the approval instead of "stopped". */}
      <WarningConfirm
        open={releaseOpen}
        danger
        width={520}
        title={
          <>
            Release the {houseReleaseWords(shipment).document} for <span className={`${REF} font-bold`}>{shipment.jobNumber ?? shipment.id}</span>?
          </>
        }
        description="Your name and the current date and time are recorded as the release. This cannot be undone."
        confirmLabel={releaseLabel}
        warnedLabel={releaseLabel}
        warned={releaseCheck.state === "warn"}
        checking={releaseCheck.state === "checking" || passChecking}
        loading={releasing}
        // After the server's stop, a manager's release needs the reason; before it, the server decides.
        confirmDisabled={canOverrideStop && releaseStop !== null && !reasonOk}
        onConfirm={confirmReleaseHouseBol}
        onClose={() => setReleaseOpen(false)}
      >
        {(customsWarning || releaseStop || reasonShown || releasePass || releaseCheck.state !== "clear") && (
          <div className="flex flex-col gap-3">
            {customsWarning && <div className="text-[13px] font-medium text-amber-700">{customsWarning}</div>}
            {releaseStop ? (
              <ReleaseStopAlert message={releaseStop.message} />
            ) : (
              <>
                <ReleaseCheckBody check={releaseCheck.check} state={releaseCheck.state} />
                {releaseStopAhead && <div className="text-[13px] font-medium text-red-700">{releaseStopNote(canOverrideStop)}</div>}
                {releaseOnApproval && <div className="text-[13px] font-medium text-emerald-700">{RELEASE_ON_APPROVAL_NOTE}</div>}
              </>
            )}
            {reasonShown && <OverrideReasonField value={overrideReason} onChange={setOverrideReason} disabled={releasing} />}
            <AskManagerToRelease shipmentId={shipment.id} what="house_bol" freightMode={shipment.freightMode} offer={releaseStop !== null || releaseHeld} released={!!shipment.houseBolRelease} />
          </div>
        )}
      </WarningConfirm>

      {cancelAsk && (
        <CancelReasonDialog
          shipmentId={shipment.id}
          jobNumber={shipment.jobNumber}
          mode={cancelAsk.mode}
          initial={cancelAsk.mode === "change" ? cancelAsk.reason : undefined}
          onClose={() => setCancelAsk(null)}
          onConfirm={confirmCancelReason}
        />
      )}

      {emptyHandledBy && (
        <EmptyHandledByDialog
          job={shipment}
          reference={shipment.jobNumber}
          onClose={() => setEmptyHandledBy(null)}
          onConfirm={() => {
            commitField("personInCharge", "", undefined, emptyHandledBy.saw);
            setEmptyHandledBy(null);
          }}
        />
      )}

      {billingAsk && (
        <BillingReleaseDialog
          shipment={shipment}
          onClose={() => setBillingAsk(null)}
          onConfirm={() => {
            commitField("status", billingAsk.status, undefined, billingAsk.saw);
            setBillingAsk(null);
          }}
        />
      )}

      <ConfirmModal
        open={deleteOpen}
        danger
        width={520}
        title={
          <>
            Delete shipment <span className={`${REF} font-bold`}>{shipment.jobNumber ?? shipment.id}</span>?
          </>
        }
        description="The shipment is not erased: it is archived with all its details, and its reference can never be reused. This action is recorded against your account."
        confirmLabel="Delete"
        loading={deleting}
        onConfirm={confirmDelete}
        onClose={() => setDeleteOpen(false)}
      >
        <DeletePositionNote shipmentId={shipment.id} />
      </ConfirmModal>
    </div>
  );
  return (
    <TradeDirectionContext.Provider value={shipment.tradeDirection ?? undefined}>
      <FreightModeContext.Provider value={shipment.freightMode ?? undefined}>
        <ShipmentCustomerContext.Provider value={shipment.customerId ?? null}>
          <ShipmentCustomerPicContext.Provider value={shipment.customerPicContactId ?? null}>
            <ShipmentEmailSubjectContext.Provider value={shipmentEmailSubject(shipment)}>
              <ApprovedByLockedContext.Provider value={isApprovedByLocked(user, shipment)}>
                <CreditCheckLockedContext.Provider value={isCreditCheckLocked(user, shipment)}>
                  {/* A user is not offered Cancelled Shipment on a job that reads Invoiced (the server refuses it). */}
                  <CancelOfferedContext.Provider value={cancelOffered(user?.role, shipment.invoicingStatus)}>{page}</CancelOfferedContext.Provider>
                </CreditCheckLockedContext.Provider>
              </ApprovedByLockedContext.Provider>
            </ShipmentEmailSubjectContext.Provider>
          </ShipmentCustomerPicContext.Provider>
        </ShipmentCustomerContext.Provider>
      </FreightModeContext.Provider>
    </TradeDirectionContext.Provider>
  );
}
