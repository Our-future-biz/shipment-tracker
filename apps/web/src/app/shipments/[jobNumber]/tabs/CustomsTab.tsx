"use client";

import { useDocumentChangeRequests } from "@/hooks/useDocumentChangeRequests";
import { useAuth, useCanManageDocuments } from "@/lib/auth/AuthContext";
import { canChangeShipmentDetails } from "@/lib/shipmentEditRule";
import { ChangeAfterApprovalModal, ChangeRequestNote } from "./ChangeAfterApprovalModal";
import { Fragment, useMemo, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { DatePicker, Input, Modal, Select, TimePicker, Tooltip, type GetRef } from "antd";
import { useToast } from "@/lib/toast";
import dayjs, { type Dayjs } from "dayjs";
import {
  SafetyCertificateOutlined,
  FileTextOutlined,
  SearchOutlined,
  CheckOutlined,
  CloseOutlined,
  DownloadOutlined,
} from "@ant-design/icons";
import { api, apiErrorMessage, apiFileUrl } from "@/lib/api";
import { saveProblem } from "@/lib/changedMeanwhile";
import { customsDeadlineAt, customsDeadlineWarning, customsOverdue } from "@/lib/customsDeadline";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import { useNow } from "@/hooks/useNow";
import { ownUploadApprovalRefusal } from "@/lib/documentRules";
import { READING_SHIPMENT, takeBackQuestion } from "@/lib/documentQuestions";
import { useDocumentQuestion } from "@/hooks/useDocumentQuestion";
import { useShipment } from "@/hooks/useShipment";
import { useFilePreview } from "@/hooks/useFilePreview";
import { ConfirmModal } from "@/components/ConfirmModal";
import { PreviewButton } from "@/components/PreviewButton";
import { getFieldValue, useShipmentMutations, type ShipmentItem } from "@/hooks/useShipments";
import { DetailCard, RoRow, makeStyleFor, type CommitFn } from "../ShipmentDetailContent";
import { fmtNum, isDangerousShipment, shipmentWeightKg, withThousands } from "@/lib/cargo";
import { formatDateTime } from "@/lib/date";
import { foldIncludes } from "@/lib/fold";
import { useShipmentAttachments, type AttachmentItem } from "@/hooks/useShipmentAttachments";
import type { interfaces } from "@/lib/api/client";
import { FileCell, CustomsPill, docPlural } from "./docsShared";
import { CustomerLinkField } from "../_components/CustomerLinkField";
import { EditableCell } from "../_components/EditableCell";
import { customsTabGroups, documentGroupOf, documentTypeLabel, isReviewedDocumentType, receivedDocumentsByType } from "@/lib/documentTypes";
import { LABEL, ROW } from "../_components/detailStyles";
import { requiredDocumentTypes } from "../../_lib/requiredDocuments";
import { NOT_FOR_CUSTOMS, RequiredMilestones } from "./RequiredMilestones";
import { LoadFailed } from "@/components/LoadFailed";
import { CountChip } from "@/components/SectionCard";
import { useImportInstructions } from "@/hooks/useImportInstructions";
import { clearanceLine, dutyVatLine } from "./dutyVat";
import { BTN, BTN_DANGER, CARD, CARD_BAR, CARD_ICON, CARD_TITLE, EMPTY, HINT, ICON_BTN_GHOST, LABEL_TEXT, LINK, TH } from "@/styles/ui";

// Statuses the server derives from the paperwork; while one of them shows, the field is locked.
const PAPERWORK_STATUSES = ["Waiting For Commercial Paperwork", "Paperwork Verification Pending"];
// Once the paperwork is verified, the only values the server accepts.
const MANUAL_STATUSES = ["Paperwork Verified", "Under Customs Clearance", "Customs Cleared/Released"];


// Field layout mirrors CUSTOMS_L / CUSTOMS_R from the approved mockup. Read-only
// fields are derived elsewhere (containers, cargo lines) and must not be edited here.
// The total weight is shown in kg (a row put before Total Volume In CBM, see weightKg), not in tons.
const CUSTOMS_LEFT = [
  { key: "jobNumber", label: "Internal Reference", ro: true },
  { key: "pcs", label: "Colli", ro: true },
  { key: "typeOfPackages", label: "Type Of Packages", ro: true },
  { key: "totalVolumeCbm", label: "Total Volume In CBM", ro: true },
  { key: "cargoDescription", label: "Cargo Description", ro: true },
  { key: "hsCode", label: "HS Code", ro: true },
  // The goods' country of origin, which customs declares: the shipment's own field, edited here as
  // in the Cargo & Commercial card (a country picker), by whoever may change it there.
  { key: "cargoOrigin", label: "Cargo Origin" },
];

// Left out of the card in the Customs section: the seal is listed with its container in the
// Containers card. Container Number stays, drawn there as a link (ContainerNumberRow) in its own row,
// so an air job leaves it out only when the container number is empty (step 3 review, minor 1).
const CUSTOMS_OVERVIEW_HIDDEN = ["sealNumber"];

/** Id of the Containers card on the Customs section's page; Container Number links to it. */
export const CUSTOMS_CONTAINERS_ID = "customs-containers";

// In the Customs section the container number is a link down to the Containers card, where
// each container is listed with its seal, type, packages, weight and volume.
function ContainerNumberRow({ value }: { value: string }) {
  return (
    <div className={ROW}>
      <span className={LABEL}>Container Number</span>
      <div className="flex-1 min-w-0">
        {value ? (
          <a
            href={`#${CUSTOMS_CONTAINERS_ID}`}
            onClick={(e) => {
              e.preventDefault();
              document.getElementById(CUSTOMS_CONTAINERS_ID)?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
            className={`${LINK} font-medium`}
          >
            {value}
          </a>
        ) : (
          <span className={EMPTY}>—</span>
        )}
      </div>
    </div>
  );
}

// Customs Priority is rendered as the first row of this column (see CustomsPriorityRow).
const CUSTOMS_RIGHT = [
  { key: "customsStatus", label: "Customs Status" },
  { key: "customsProcedure", label: "Customs Procedure" },
  { key: "mrn", label: "MRN Number" },
  { key: "containerNumber", label: "Container Number", ro: true },
  { key: "sealNumber", label: "Seal Number", ro: true },
  { key: "containerTypeSummary", label: "Container Type", ro: true },
  { key: "commercialInvoice", label: "Invoice Number(s)" },
  { key: "commercialInvoiceValue", label: "Invoice Value", ro: true },
];

/**
 * The card's right column: in the Customs section (`canReview`) without the seal; without the status
 * (its own row draws it), and without Invoice Value when it closes the left column.
 */
export const customsRightColumn = (canReview: boolean, civOnLeft: boolean) =>
  (canReview ? CUSTOMS_RIGHT.filter((f) => !CUSTOMS_OVERVIEW_HIDDEN.includes(f.key)) : CUSTOMS_RIGHT).filter(
    (f) => f.key !== "customsStatus" && !(civOnLeft && f.key === "commercialInvoiceValue"),
  );

// Columns of the documents table. The layout is fixed, so a long file name or reviewer
// name is cut short instead of pushing the other columns around; File takes the width
// that is left.
const REVIEW_COLUMN = "Customs review";
const DOC_COLUMNS: { label: string; widthClass?: string }[] = [
  { label: "File" },
  { label: "Document type", widthClass: "w-[190px]" },
  { label: "Uploaded by", widthClass: "w-[170px]" },
  { label: REVIEW_COLUMN, widthClass: "w-[300px]" },
  { label: "", widthClass: "w-[84px]" },
];

// Every cell of a document row is laid out on the same two lines (32px + 16px, see also
// FileCell), so names, the status and its buttons share one line across the columns and
// sizes, dates and the reviewer share the other.
const DOC_CELL = "py-[13px] border-b border-slate-100";
/** A row's Download: an icon button in the look of the eye (PreviewButton) beside it. */
// The look of PreviewButton (the eye beside it), so a row's two file actions are the same size.
const DOC_ICON_LINK = `${ICON_BTN_GHOST} text-[14px] !text-slate-500 hover:!text-slate-900`;
/** The label over a reason for decline: small bold caps (LABEL_TEXT), in red. */
const DECLINE_LABEL = LABEL_TEXT.replace("text-slate-900", "text-red-600");

// The shipment's total weight in kg: from the cargo lines, else the typed tons × 1000 - to 0.01 kg,
// as the Cargo Details total shows it.
function weightKg(shipment: ShipmentItem): string {
  const kg = shipmentWeightKg(shipment);
  return kg == null ? "" : fmtNum(kg);
}

const PRIORITY_DOT: Record<string, string> = { Standard: "bg-emerald-500", Urgent: "bg-red-500" };

const priorityLabel = (value: string) => (
  <span className="inline-flex items-center gap-2 font-medium text-slate-900">
    <span className={`w-2.5 h-2.5 rounded-full flex-none ${PRIORITY_DOT[value] ?? "bg-slate-300"}`} />
    {value}
  </span>
);

// Customs Status while it follows the paperwork: the same conditional colours as the editable
// field (and as the Shipments list), only without the double-click.
// Customs Status once the paperwork is verified: editable, offering only the steps from there on.
function ManualStatusRow({ value, style, onCommit }: { value: string; style?: React.CSSProperties; onCommit: CommitFn }) {
  return (
    <div className={ROW}>
      <span className={LABEL}>Customs Status</span>
      <EditableCell
        className="flex-1 min-w-0"
        fieldKey="customsStatus"
        value={value}
        options={MANUAL_STATUSES}
        onCommit={onCommit}
        displayClassName="text-slate-900"
        displayStyle={style}
      />
    </div>
  );
}

function LockedStatusRow({ value, style }: { value: string; style?: React.CSSProperties }) {
  return (
    <div className={ROW}>
      <span className={LABEL}>Customs Status</span>
      <span className="flex-1 min-w-0" title="Follows the invoice and the packing list">
        <span className="text-slate-900" style={style}>
          {value}
        </span>
      </span>
    </div>
  );
}

const DEADLINE_FORMAT = "YYYY-MM-DD HH:mm";

type CustomsPriority = interfaces.CustomsPriority;
const PRIORITIES: CustomsPriority[] = ["Standard", "Urgent"];

/** The names of the fields a priority or a principal party is held to, for a save refused because one was changed meanwhile. */
const HELD_LABELS = { customsPriority: "Customs Priority", customsDeadline: "Customs Deadline", principalPartyId: "Principal Party" };

/** What the deadline dialog holds: the date and time picked, and the priority and deadline shown as it opened. */
interface DeadlineAsk {
  date: Dayjs | null;
  time: Dayjs | null;
  saw: { customsPriority: string; customsDeadline: string };
}

/** What was typed in the dialog's Date or Time and is not (yet) one: it is never saved as what stood there before. */
interface UnreadText {
  date?: string;
  time?: string;
}

/** Why the deadline can't be confirmed yet. */
const deadlineMissing = ({ date, time }: UnreadText): string =>
  date
    ? `"${date}" is not a date: type it as 28.12.2026 or pick it.`
    : time
      ? `"${time}" is not a time: type it as 14:30 or pick it.`
      : "Pick both the date and the time.";

/** The deadline picked, as it is stored; "" until both the date and the time are. */
const askedDeadline = (asking: DeadlineAsk | null): string =>
  asking?.date && asking.time ? asking.date.hour(asking.time.hour()).minute(asking.time.minute()).format(DEADLINE_FORMAT) : "";

// Customs Priority shows its coloured dot all the time, so an urgent shipment stands out;
// like the other fields it is changed after a double-click. Switching to Urgent asks for the
// deadline first and only takes effect once it is confirmed. Sits at the top of the right column.
function CustomsPriorityRow({
  value,
  deadline,
  overdue,
  onChange,
}: {
  value: CustomsPriority | "";
  deadline: string;
  /** The deadline has passed and customs is not done: it is shown in red, as in the header (customsOverdue). */
  overdue: boolean;
  /** `saw`: the priority and deadline the change was decided on. */
  onChange: (priority: CustomsPriority, deadline: string, saw: DeadlineAsk["saw"]) => void;
}) {
  const [editing, setEditing] = useState(false);
  // Deadline being picked in the dialog; null while the dialog is closed.
  const [asking, setAsking] = useState<DeadlineAsk | null>(null);
  const [unread, setUnread] = useState<UnreadText>({});
  const isUnread = unread.date !== undefined || unread.time !== undefined;
  const picked = isUnread ? "" : askedDeadline(asking);
  // A value read or picked at once, not only when the field is left: Confirm may be clicked straight away.
  const take = (part: "date" | "time", value: Dayjs | null) => {
    setUnread((u) => ({ ...u, [part]: undefined }));
    setAsking((a) => (a ? { ...a, [part]: value } : a));
  };
  // What is typed counts as unread until the field reads it (take). Left unread, the field would show the value
  // from before again, as if that were what is confirmed: it is emptied instead.
  const typing = (part: "date" | "time", format: string) => ({
    onChangeCapture: (e: React.FormEvent) => {
      const typed = (e.target as HTMLInputElement).value;
      setUnread((u) => ({ ...u, [part]: typed === (asking?.[part]?.format(format) ?? "") ? undefined : typed }));
    },
    onBlur: () => {
      if (unread[part] !== undefined) setAsking((a) => (a ? { ...a, [part]: null } : a));
    },
  });
  const warning = customsDeadlineWarning(picked, new Date());
  const current = value || "Standard";
  const saw = useRef<DeadlineAsk["saw"]>({ customsPriority: value, customsDeadline: deadline });
  const startEditing = () => {
    saw.current = { customsPriority: value, customsDeadline: deadline };
    setEditing(true);
  };
  const focus = useFocusOnOpen<GetRef<typeof DatePicker>>();
  // Whether the calendar or the list of times is open: Esc then closes that, not the dialog with what was picked.
  const [dateOpen, setDateOpen] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  return (
    <div className={ROW}>
      <span className={LABEL}>Customs Priority</span>
      {editing ? (
        <Select<CustomsPriority>
          size="small"
          autoFocus
          defaultOpen
          aria-label="Customs Priority"
          defaultValue={current}
          onSelect={(next) => {
            setEditing(false);
            if (next === "Urgent") {
              // A stored deadline that is no date (old data) is picked anew.
              const known = customsDeadlineAt(deadline) ? dayjs(deadline) : null;
              setDateOpen(false);
              setTimeOpen(false);
              setUnread({});
              setAsking({ date: known, time: known, saw: saw.current });
            }
            else if (next !== current) onChange(next, "", saw.current);
          }}
          onBlur={() => setEditing(false)}
          options={PRIORITIES.map((o) => ({ value: o, label: priorityLabel(o) }))}
          className="flex-1 min-w-[140px]"
        />
      ) : (
        <div
          className="flex-1 min-w-0 cursor-pointer rounded px-1 -mx-1 hover:bg-slate-100"
          title="Double-click to edit"
          role="button"
          tabIndex={0}
          onDoubleClick={startEditing}
          // Reached with the keyboard too, as the Invoice rows are.
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            startEditing();
          }}
        >
          {priorityLabel(current)}
          {current === "Urgent" && deadline && (
            <span className={`font-medium ${overdue ? "text-red-600" : "text-slate-900"}`}> — {formatDateTime(deadline)}</span>
          )}
        </div>
      )}

      <Modal
        open={!!asking}
        title="Urgent — customs deadline"
        okText="Confirm"
        cancelText="Cancel"
        // Wide enough that the calendar and the time list, opened under their fields on the left, do not
        // cover the buttons on the right.
        width={560}
        // Near the top of the window, so the calendar and the time list have room to open
        // below their fields instead of flipping up over the dialog.
        className="!top-[72px]"
        destroyOnHidden
        okButtonProps={{ disabled: !picked }}
        onOk={() => {
          if (!asking || !picked) return;
          onChange("Urgent", picked, asking.saw);
          setAsking(null);
        }}
        onCancel={() => setAsking(null)}
        afterOpenChange={focus.afterOpenChange}
      >
        <p className="mt-0 mb-2 text-[13px] text-slate-700">By when does customs have to clear this shipment?</p>
        <div
          className="flex gap-2 max-w-[320px]"
          onKeyDown={(e) => {
            if (e.key === "Escape" && (dateOpen || timeOpen)) e.stopPropagation();
          }}
        >
          <div className="flex-1 min-w-0" {...typing("date", "DD.MM.YYYY")}>
            <DatePicker
              ref={focus.ref}
              onOpenChange={setDateOpen}
              format="DD.MM.YYYY"
              placeholder="Date"
              aria-label="Customs deadline date"
              value={asking?.date ?? null}
              onChange={(date) => take("date", date)}
              onCalendarChange={(date) => take("date", Array.isArray(date) ? (date[0] ?? null) : date)}
              placement="bottomLeft"
              className="w-full"
            />
          </div>
          <div className="w-[120px]" {...typing("time", "HH:mm")}>
            <TimePicker
              format="HH:mm"
              placeholder="Time"
              aria-label="Customs deadline time"
              value={asking?.time ?? null}
              onChange={(time) => take("time", time)}
              // A time picked in the list counts at once, with no OK to press first.
              needConfirm={false}
              onCalendarChange={(time) => take("time", Array.isArray(time) ? (time[0] ?? null) : time)}
              onOpenChange={setTimeOpen}
              placement="bottomLeft"
              className="w-full"
            />
          </div>
        </div>
        {/* On a phone the room under the fields is kept for the open calendar or list, so it does not cover the buttons. */}
        <div className="max-md:min-h-[380px]">
          {!picked && (
            <p role="status" className={`mt-2 mb-0 ${unread.date || unread.time ? "text-[13px] text-amber-700" : HINT}`}>
              {deadlineMissing(unread)}
            </p>
          )}
          {warning && (
            <p role="status" className="mt-2 mb-0 text-[13px] text-amber-700">
              {warning}
            </p>
          )}
        </div>
      </Modal>
    </div>
  );
}

export function CustomsTab({
  shipment,
  onCommit,
  canReview = false,
  section,
}: {
  shipment: ShipmentItem;
  onCommit: CommitFn;
  /**
   * True in the Customs section, where documents are approved, declined and changed. Without
   * it the documents show the review without the buttons. The shipment's own Customs tab
   * shows only the Customs card (section "details"), with no documents.
   */
  canReview?: boolean;
  /** Shows only that part (the Customs section has them on separate tabs); left out, both. */
  section?: "details" | "documents";
}) {
  const toast = useToast();
  const filePreview = useFilePreview();
  const [search, setSearch] = useState("");
  const { updateShipment } = useShipmentMutations();
  // Invoice Value is the total of the commercial invoices per currency whenever there are
  // some; the shipment's own field is the fallback, then the Cargo Details lines' total (InvoiceRow, c4).
  const cardShipment = useMemo(
    () => (shipment.civByCurrency ? { ...shipment, commercialInvoiceValue: shipment.civByCurrency } : shipment),
    [shipment],
  );
  const styleFor = useMemo(() => makeStyleFor(cardShipment), [cardShipment]);
  const now = useNow();

  // The server sets the status from the paperwork: waiting until the invoice and the packing
  // list are uploaded, pending until they are approved, then verified. Only from there on is
  // it changed by hand.
  const paperworkIn = !PAPERWORK_STATUSES.includes(shipment.customsStatus);
  // The status is drawn by its own row: LockedStatusRow while it follows the paperwork (same
  // colours, no editing), ManualStatusRow with only the allowed steps after that.
  // In the shipment's own Customs tab Invoice Value closes the left column, so
  // both columns have the same number of rows. The Customs section's card is already even
  // (Principal Party on the left, two container rows fewer on the right), so it keeps the value on the right.
  const civOnLeft = !canReview;
  // Cargo Origin is a detail of the shipment, changed only by those the shipment edit rule lets
  // (lib/shipmentEditRule); the customs fields of the card stay open to the department.
  const { user } = useAuth();
  const detailsEditable = canChangeShipmentDetails(user, shipment);
  const leftFields = civOnLeft ? [...CUSTOMS_LEFT, ...CUSTOMS_RIGHT.filter((f) => f.key === "commercialInvoiceValue")] : CUSTOMS_LEFT;
  // Cargo Origin reads as text for whoever the edit rule doesn't let change the shipment's details.
  const leftColumn = detailsEditable ? leftFields : leftFields.map((f) => (f.key === "cargoOrigin" ? { ...f, ro: true } : f));
  const rightColumn = customsRightColumn(canReview, civOnLeft);
  // Who pays the duty and VAT, from the approved Import Instructions: "paid by us" is invoiced to
  // the customer, so customs and billing read it here (R3) - and whether the customer has their own broker
  // clear the goods. Only an import is asked: the answer read before a change to export is not shown.
  const isImport = /^(imp|$)/i.test((shipment.tradeDirection ?? "").trim());
  const importInstructions = useImportInstructions(shipment.id, { enabled: section !== "documents" && isImport });
  const instructed = isImport ? importInstructions.state : null;
  const dutyVat = dutyVatLine(instructed);
  const clearance = clearanceLine(instructed);

  const { attachments, isLoading: documentsLoading, isLoadingError: documentsFailed, error: documentsError, refetch: reloadDocuments, refresh: refreshDocuments, previewSource } = useShipmentAttachments(shipment.id);
  // The required documents, as on the shipment's Documents tab: on the Customs section's Documents tab.
  const receivedByType = useMemo(() => receivedDocumentsByType(attachments), [attachments]);

  // The reasons being typed, one per document whose Decline was opened: what is done to another document leaves them.
  const [declines, setDeclines] = useState<Record<string, string>>({});
  const closeDecline = (id: string) => setDeclines((open) => Object.fromEntries(Object.entries(open).filter(([key]) => key !== id)));
  // The shipment is read again as the tab opens, as its documents are: its Customs Status follows them. What it reads
  // is what the page around passes here.
  useShipment(shipment.id);
  // The document whose verdict Change is about to take back, while that is asked about: with the shipment as it is then.
  const { asked: takingBack, ask: askTakeBack, close: closeTakeBack, reading: takeBackReading } = useDocumentQuestion(shipment.id);
  // A regular user changes an approved document by a request for a manager's approval, with the new file.
  const canManageDocuments = useCanManageDocuments();
  const changeRequests = useDocumentChangeRequests(shipment.id, !!canReview && section !== "details");
  const [changing, setChanging] = useState<AttachmentItem | null>(null);

  // Customs can only approve or decline — the document type itself is set in the
  // Documents tab, so operations stays the owner of classification.
  const review = useMutation({
    // `document`: as it was shown - a verdict somebody else gave meanwhile is not written over.
    mutationFn: ({ document, status, reason }: { document: AttachmentItem; status: interfaces.AttachmentCustomsStatus; reason?: string }) =>
      api.shipments.attachmentReview(shipment.id, document.id, { status, note: reason ?? "", expected: document.customsStatus }),
    onSuccess: (_answer, { document }) => {
      closeDecline(document.id);
      // Approving or declining the paperwork moves the shipment's customs status too. Waited for: the
      // buttons stay blocked until the list shows the verdict.
      return refreshDocuments();
    },
    // The server's own words: a regular user's approval of their own upload is refused with the reason (D19).
    onError: (err) => {
      toast.error(`Could not save the review: ${apiErrorMessage(err)}`);
      return refreshDocuments();
    },
    onSettled: closeTakeBack,
  });

  // Memoised so the `?? []` fallback does not hand the memo below a new array
  // (and therefore a new dependency) on every render.
  const matching = useMemo(() => {
    if (!search.trim()) return attachments;
    // Without the diacritics, as the Documents tab: "zadost" finds "Žádost.pdf".
    return attachments.filter((d) => foldIncludes(d.fileName ?? "", search));
  }, [attachments, search]);
  // The search finds none of the files these lists hold, in any of them: said once, in the first card (SHP-1916).
  const tabGroups = customsTabGroups(isDangerousShipment(shipment), attachments.map((a) => a.documentType));
  const inTheTab = (d: { documentType: string }) => tabGroups.includes(documentGroupOf(d.documentType));
  const nothingMatches = attachments.some(inTheTab) && !matching.some(inTheTab);

  return (
    <div className="flex flex-col gap-3">
      {filePreview.modal}
      {section !== "documents" && (
      <DetailCard
        icon={<SafetyCertificateOutlined />}
        // The Customs section calls its card Customs Overview; in the shipment it is the Customs tab's card.
        title={canReview ? "Customs Overview" : "Customs"}
        columns={[leftColumn, rightColumn]}
        renderAfter={{
          ...(clearance || dutyVat
            ? {
                customsProcedure: (
                  <>
                    {clearance && <RoRow label="Clearance" value={clearance} wrap />}
                    {dutyVat && <RoRow label="Duty and VAT" value={dutyVat} wrap />}
                  </>
                ),
              }
            : {}),
          ...(canReview
            ? {
                jobNumber: (
                  <>
                    {/* The party customs clears for: picked from the customer database, like the
                        parties in the shipment; saved together with its link. */}
                    <CustomerLinkField
                      label="Principal Party"
                      name={shipment.principalParty}
                      customerId={shipment.principalPartyId}
                      onChange={(principalParty, principalPartyId) =>
                        updateShipment({
                          id: shipment.id,
                          data: {
                            principalParty,
                            principalPartyId,
                            // A linked party is held to its link: its name follows the Customer Database by itself.
                            expected: shipment.principalPartyId
                              ? { principalPartyId: shipment.principalPartyId }
                              : { principalPartyId: "", principalParty: shipment.principalParty ?? "" },
                          },
                        }).catch((err) => toast.error(saveProblem(err, "Principal Party", principalParty, HELD_LABELS)))
                      }
                    />
                  </>
                ),
              }
            : {}),
        }}
        shipment={cardShipment}
        onCommit={onCommit}
        styleFor={styleFor}
        renderBefore={{
          customsProcedure: (
            <>
            {paperworkIn ? (
              <ManualStatusRow value={shipment.customsStatus} style={styleFor("customsStatus", shipment.customsStatus)} onCommit={onCommit} />
            ) : (
              <LockedStatusRow value={shipment.customsStatus} style={styleFor("customsStatus", shipment.customsStatus)} />
            )}
            <CustomsPriorityRow
              value={shipment.customsPriority}
              deadline={shipment.customsDeadline}
              overdue={customsOverdue(shipment, now)}
              // Priority and deadline are saved together: the server refuses an Urgent without one.
              onChange={(customsPriority, customsDeadline, saw) =>
                updateShipment({ id: shipment.id, data: { customsPriority, customsDeadline, expected: saw } }).catch((err) =>
                  toast.error(saveProblem(err, "Customs Priority", [customsPriority, formatDateTime(customsDeadline)].filter(Boolean).join(" — "), HELD_LABELS)),
                )
              }
            />
            </>
          ),
          // The same total weight as everywhere else (stored and worked out in tons), shown in kg.
          totalVolumeCbm: <RoRow label="Total Weight In KG" value={weightKg(cardShipment)} />,
        }}
        // In the Customs section the container number is a link, in the place of the plain field.
        renderField={{
          // With thousands separators, as the weight and the pieces beside it.
          totalVolumeCbm: <RoRow label="Total Volume In CBM" value={withThousands(getFieldValue(cardShipment, "totalVolumeCbm"))} />,
          ...(canReview ? { containerNumber: <ContainerNumberRow value={shipment.containerNumber} /> } : {}),
        }}
      />
      )}

      {/*
        customsDocsCardHtml() z mockupu: .docs2.cx > .card - in the app's card (CARD, CARD_BAR,
        CARD_TITLE), as every card of the shipment.
      */}
      {changing && (
        <ChangeAfterApprovalModal
          document={changing}
          documentSource={previewSource(changing)}
          saving={changeRequests.ask.isPending}
          onSend={(attachmentId, file, reason) => changeRequests.ask.mutateAsync({ attachmentId, file, reason })}
          onClose={() => setChanging(null)}
        />
      )}
      <ConfirmModal
        open={!!takingBack}
        danger
        title={takingBack?.document.customsStatus === "declined" ? "Take the decline back?" : "Take the approval back?"}
        description={takingBack?.around ? takeBackQuestion(takingBack.document, takingBack.around) : takingBack ? READING_SHIPMENT : ""}
        confirmLabel="Take back"
        loading={review.isPending || takeBackReading}
        onClose={closeTakeBack}
        onConfirm={() => {
          if (takingBack?.around && !review.isPending) review.mutate({ document: takingBack.document, status: "" });
        }}
      />
      {/* Right below the Customs section's tabs: which required documents are in, read-only here,
          without the booking confirmation and the CMR / POD, which customs does not need. */}
      {section === "documents" && (
        <section aria-labelledby="req-docs-title" className={`${CARD} px-4 pt-3.5 pb-3`}>
          <RequiredMilestones byType={receivedByType} loading={documentsLoading || documentsFailed} wanted={requiredDocumentTypes(shipment)} leaveOut={NOT_FOR_CUSTOMS} />
        </section>
      )}
      {section !== "details" && tabGroups.map((group, index) => {
        const inGroup = (d: { documentType: string }) => documentGroupOf(d.documentType) === group;
        const documents = attachments.filter(inGroup);
        const filtered = matching.filter(inGroup);
        // A card whose files the search all hides is left out; the first one stays, as it holds the search.
        const hiddenBySearch = documents.length > 0 && filtered.length === 0;
        if (hiddenBySearch && index > 0) return null;
        // The commercial and the customs documents are approved or declined; shipping ones are not.
        const reviewed = group.types.some(isReviewedDocumentType);
        // A table that is not reviewed has no Customs review column at all.
        const columns = reviewed ? DOC_COLUMNS : DOC_COLUMNS.filter((c) => c.label !== REVIEW_COLUMN);
        return (
          <div key={group.title} className={`${CARD} overflow-hidden`}>
            {/* .card-head */}
            <div className={`${CARD_BAR} flex-wrap`}>
              {/* .ci - ikona */}
              <span aria-hidden className={`${CARD_ICON} shrink-0`}>
                <FileTextOutlined />
              </span>
              {/* h2 */}
              <h2 className={`${CARD_TITLE} min-w-0`}>
                {group.title}
              </h2>
              {/* .right */}
              <div className="ml-auto flex items-center gap-2 flex-wrap">
                {/* .count-note */}
                {!documentsLoading && !documentsFailed && (
                <CountChip
                  count={`${docPlural(documents.length)}${
                    reviewed && documents.length > 0
                      ? ` · ${documents.filter((d) => d.customsStatus === "approved").length} approved · ${documents.filter((d) => d.customsStatus === "declined").length} declined`
                      : ""
                  }`}
                />
                )}
                {/* .search - one search for all three lists, kept in the first card */}
                {index === 0 && (
                <Input
                  placeholder="Search by file name"
                  prefix={<SearchOutlined className="!text-slate-400" />}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  allowClear
                  className="flex-none !w-[210px]"
                />
                )}
              </div>
            </div>

            {/* .tablewrap */}
            <div className="overflow-x-auto">
              {/* min-w = the fixed columns (694px) + 220px left for File */}
              <table className="w-full table-fixed border-collapse min-w-[914px] [&_tbody_tr:last-child_td]:border-b-0">
                <colgroup>
                  {columns.map((c, i) => (
                    <col key={i} className={c.widthClass} />
                  ))}
                </colgroup>
                <thead>
                  <tr>
                    {columns.map((c, i) => (
                      <th key={i} className={`${TH} !px-4`}>
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((d) => (
                    <Fragment key={d.id}>
                      <tr className="group transition-colors hover:bg-slate-50">
                        {/* File */}
                        <td className={`px-4 align-top ${DOC_CELL}`}>
                          <FileCell
                            fileName={d.fileName}
                            fileSize={d.fileSize}
                            href={apiFileUrl(d.contentUrl)}
                            onClick={filePreview.previewOnClick(previewSource(d))}
                          />
                        </td>

                        {/* Document type - .type-static, v Customs jen ke cteni */}
                        <td className={`px-4 align-top ${DOC_CELL}`}>
                          {d.documentType ? (
                            <span className="block truncate text-[13px] leading-8 text-slate-700" title={documentTypeLabel(d.documentType)}>
                              {documentTypeLabel(d.documentType)}
                            </span>
                          ) : (
                            <Tooltip title="Set the type in the Documents tab">
                              <span className={`text-[13px] leading-8 ${EMPTY}`}>—</span>
                            </Tooltip>
                          )}
                        </td>

                        {/* Uploaded by - .val */}
                        <td className={`px-4 align-top ${DOC_CELL}`}>
                          <span className="block text-[13px] text-slate-700">
                            <span className="block truncate leading-8" title={d.uploadedByName || "Unknown"}>
                              {d.uploadedByName || "Unknown"}
                            </span>
                            <small className={`block ${HINT} leading-4 whitespace-nowrap tabular-nums`}>
                              {d.createdAt ? formatDateTime(d.createdAt) : ""}
                            </small>
                          </span>
                        </td>

                        {/* Customs review - .rev. Two slots: the status (pill or Approve) and the
                            action next to it (Change or Decline), so both start at the same
                            place in every row whatever the name under the pill. */}
                        {reviewed && (
                        <td className={`px-4 align-top ${DOC_CELL}`}>
                          <div className="grid grid-cols-[108px_minmax(0,1fr)] items-center justify-items-start gap-x-2">
                            {d.customsStatus === "approved" || d.customsStatus === "declined" ? (
                              /* jiz posouzeno: stitek + tlacitko Change, pod nimi kdo/kdy */
                              <>
                                <span className="flex h-8 items-center">
                                  <CustomsPill status={d.customsStatus} />
                                </span>
                                {canReview && d.customsStatus === "approved" && !canManageDocuments ? (
                                  // An approved document changes only with a manager's approval.
                                  changeRequests.newestOf.get(d.id)?.status === "pending" ? (
                                    <span />
                                  ) : (
                                    // A link, as under an approved document in the Documents tab.
                                    <button
                                      type="button"
                                      onClick={() => setChanging(d)}
                                      className={`${LINK} whitespace-nowrap text-[12px] font-medium cursor-pointer bg-transparent border-none p-0`}
                                    >
                                      Change after approval
                                    </button>
                                  )
                                ) : canReview ? (
                                  <button
                                    onClick={() => void askTakeBack(d)}
                                    disabled={review.isPending}
                                    className={BTN}
                                  >
                                    Change
                                  </button>
                                ) : (
                                  <span />
                                )}
                                {d.customsReviewedAt && (
                                  <small
                                    className="col-span-2 flex w-full min-w-0 text-[11px] leading-4 text-slate-500 whitespace-nowrap tabular-nums"
                                    title={`${d.customsReviewedByName || "Customs"} · ${formatDateTime(d.customsReviewedAt)}`}
                                  >
                                    <span className="truncate">{d.customsReviewedByName || "Customs"}</span>
                                    <span className="flex-none">&nbsp;· {formatDateTime(d.customsReviewedAt)}</span>
                                  </small>
                                )}
                                {canReview && d.customsStatus === "approved" && <ChangeRequestNote request={changeRequests.newestOf.get(d.id)} canAnswer={canManageDocuments} preview={filePreview} />}
                              </>
                            ) : !canReview ? (
                              <span className="col-span-2 flex h-8 items-center">
                                <CustomsPill status="" />
                              </span>
                            ) : (
                              /* jeste neposouzeno: Approve / Decline */
                              <>
                                {ownUploadApprovalRefusal(d, user) ? (
                                  // A regular user does not approve their own upload (Council Outlay 11, D19): the
                                  // pill stands where Approve would be, the reason under it. Declining stays theirs.
                                  <span className="flex h-8 items-center">
                                    <CustomsPill status="" />
                                  </span>
                                ) : (
                                  <button
                                    onClick={() => review.mutate({ document: d, status: "approved" })}
                                    disabled={review.isPending}
                                    className={`${BTN} w-full`}
                                  >
                                    <CheckOutlined className="text-[14px] text-emerald-600" />
                                    Approve
                                  </button>
                                )}
                                <button
                                  onClick={(e) => {
                                    // Decline takes the place of Change once the review is reset, so the
                                    // second click of a double-click on Change would land here.
                                    if (e.detail > 1) return;
                                    setDeclines((open) => ({ ...open, [d.id]: open[d.id] ?? "" }));
                                  }}
                                  disabled={review.isPending}
                                  className={BTN}
                                >
                                  <CloseOutlined className="text-[14px] text-red-600" />
                                  Decline
                                </button>
                                {ownUploadApprovalRefusal(d, user) && (
                                  <small className="col-span-2 mt-1 text-[11px] leading-4 text-slate-500">{ownUploadApprovalRefusal(d, user)}</small>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                        )}

                        {/* .acts - nahled a stazeni; Download stays on the page, and a link that no
                            longer works says so. */}
                        <td className={`pl-0 pr-4 align-middle ${DOC_CELL}`}>
                          <div className="flex gap-0.5 justify-end opacity-60 group-hover:opacity-100 transition-opacity">
                            <PreviewButton fileName={d.fileName} onClick={() => void filePreview.open(previewSource(d))} />
                            <Tooltip title="Download">
                              <button
                                type="button"
                                aria-label={`Download ${d.fileName}`}
                                onClick={() => void filePreview.download(previewSource(d))}
                                className={DOC_ICON_LINK}
                              >
                                <DownloadOutlined aria-hidden />
                              </button>
                            </Tooltip>
                          </div>
                        </td>
                      </tr>

                      {/* tr.cs-note - duvod zamitnuti v rozbalenem radku pod dokumentem */}
                      {((!d.customsStatus && declines[d.id] !== undefined) || (d.customsStatus === "declined" && d.customsNote)) && (
                        <tr className="cs-note">
                          <td colSpan={columns.length} className="px-4 pb-3.5 pt-0 border-b border-slate-100 bg-slate-50">
                            <label className={`block mb-1 ${DECLINE_LABEL}`}>
                              Reason for decline
                              <span className={`block ${HINT} font-normal tracking-normal normal-case mt-0.5`}>
                                Visible to the operations team in the Documents tab
                              </span>
                            </label>
                            {!d.customsStatus ? (
                              <>
                                <textarea
                                  autoFocus
                                  rows={2}
                                  maxLength={1000}
                                  aria-label={`Reason for decline of ${d.fileName}`}
                                  value={declines[d.id] ?? ""}
                                  onChange={(e) => setDeclines((open) => ({ ...open, [d.id]: e.target.value }))}
                                  placeholder="What is wrong with the document…"
                                  className="w-full max-w-[620px] text-[13px] text-slate-900 border border-red-600 rounded-lg px-2.5 py-2 bg-white outline-none resize-y focus:ring-2 focus:ring-red-100"
                                />
                                <div className="flex gap-2 mt-2">
                                  <button
                                    onClick={() => review.mutate({ document: d, status: "declined", reason: declines[d.id] })}
                                    disabled={review.isPending || !declines[d.id]?.trim()}
                                    title={declines[d.id]?.trim() ? undefined : "Say what is wrong with the document first"}
                                    className={BTN_DANGER}
                                  >
                                    Save decline
                                  </button>
                                  <button
                                    onClick={() => closeDecline(d.id)}
                                    className={BTN}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </>
                            ) : (
                              <div className="text-[13px] text-slate-700 max-w-[620px]">“{d.customsNote}”</div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>

              {/* .empty */}
              {filtered.length === 0 && (!hiddenBySearch || nothingMatches) && (
                <div className="px-4 py-9 text-center text-slate-400 text-[13px]">
                  {/* While the files are on their way, not "No … yet" (user council x2). */}
                  {documents.length === 0 && documentsLoading
                    ? "Loading documents…"
                    : documents.length === 0 && documentsFailed
                    ? <LoadFailed what="the documents" error={apiErrorMessage(documentsError)} onRetry={() => void reloadDocuments()} />
                    : documents.length === 0 && !(index === 0 && nothingMatches)
                    ? `No ${group.title.toLowerCase()} yet — files marked ${group.types.map(documentTypeLabel).join(" or ")} in the Documents tab show up here.`
                    : `No file matches “${search}”.`}
                </div>
              )}
            </div>

            {/* .cs-foot */}
            <div className={`px-4 py-2.5 border-t border-slate-200 bg-slate-50 ${HINT}`}>
              {group.types.map(documentTypeLabel).join(" and ")} documents. Types are set in the Documents tab
              {!reviewed ? "." : canReview ? " — customs can only approve or decline." : "; they are approved or declined in the Customs section."}
            </div>
          </div>
        );
      })}
    </div>
  );
}
