"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type DragEvent } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Descriptions,
  Input,
  Radio,
  Result,
  Segmented,
  Select,
  Space,
  Spin,
  Steps,
  Tooltip,
  Upload,
} from "antd";
import { BarChartOutlined, DeleteOutlined, FileOutlined, InboxOutlined, ReloadOutlined } from "@ant-design/icons";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { confirmLeave } from "@/lib/confirmLeave";
import { api, apiErrorMessage } from "@/lib/api";
import type { controllers, interfaces } from "@/lib/api/client";
import { fileToBase64, formatFileSize } from "@/lib/files";
import { CANCELLED_STATUS, FULL_LOAD } from "@/lib/enums";
import { existingMczNumbers, newMczLetters, sameMczNumber } from "@/lib/mcz";
import { useToast } from "@/lib/toast";
import { useAuth } from "@/lib/auth/AuthContext";
import { useShipments, getFieldValue, invalidateAfterMasterJobLink, type ShipmentItem } from "@/hooks/useShipments";
import { ShipmentPicker } from "@/app/sales/quote/[ref]/_components/CopyFromModal";
import { shipmentAttachmentsKey } from "@/hooks/useShipmentAttachments";
import { useHousesPapersRefresh } from "@/hooks/useHousePapers";
import { masterJobDocumentsKey } from "@/hooks/useMasterJobDocuments";
import { supplierInvoiceKeys } from "@/hooks/supplierInvoiceKeys";
import { masterJobCostsKey, refreshAfterMasterJobCosts } from "@/hooks/useProcessMasterJobSplit";
import { refreshSupplierLinesWritten } from "@/hooks/useSupplierInvoices";
import { useAskWhileWriting } from "@/hooks/useAskWhileSaving";
import type { SupplierValue } from "@/components/SupplierPicker";
import { DOCUMENT_TYPES, MASTER_BILL_TYPE, isReviewedDocumentType, supplierInvoiceType } from "@/lib/documentTypes";
import { chargeLabel, chargeOptions, toChargeCode } from "@/lib/chargeCodes";
import { money } from "@/lib/money";
import { useShipment } from "@/hooks/useShipment";
import { useCreateMasterJob, useDeleteMasterJob, useMasterJob, useMasterJobs, useUpdateMasterJob, type MasterJobItem } from "@/hooks/useMasterJobs";
import { useFilePreview } from "@/hooks/useFilePreview";
import { usePreAlertPaperFiles } from "@/hooks/usePreAlertPapers";
import { SearchSelect } from "@/components/SearchSelect";
import { AppCard } from "@/components/AppCard";
import { ConfirmModal } from "@/components/ConfirmModal";
import { LinkShortShippedConfirm } from "@/components/LinkShortShippedConfirm";
import { Pill } from "@/components/Pill";
import { PreviewButton } from "@/components/PreviewButton";
import { SectionCard } from "@/components/SectionCard";
import { BTN, BTN_PRIMARY, CARD, CARD_BAR, CARD_ICON, CARD_TITLE, HINT, LABEL_TEXT, LINK, REF } from "@/styles/ui";
import { ReviewCheckAlerts } from "./ReviewCheckAlerts";
import { PreAlertPapers } from "./PreAlertPapers";
import { paperName } from "../_lib/preAlertPapers";
import { ReadingNotes } from "./ReadingNotes";
import { FieldReviewTable } from "./FieldReviewTable";
import { HouseBolMatchCard } from "./HouseBolMatchCard";
import { readHouseBlFigures } from "@/components/warehouse/houseBlFigures";
import {
  BL_FIGURES,
  HOUSE_BOL,
  afterHouseBolEdit,
  asksHouseBol,
  besideShipment,
  blDetailsOf,
  blFigures,
  blFiguresOver,
  houseBolOf,
  houseBolOnWrite,
  matchStillShown,
  reviewedFields,
  sameHouseBol,
  shipmentWrittenTitle,
  withoutBlFigures,
  type HouseBolLookup,
  type HouseBolMatch,
} from "../_lib/houseBolMatch";
import { QuoteOpenButton, QuoteReview, QuoteTarget } from "./QuoteReading";
import {
  baseCreatePayload,
  bookingExistingValue,
  bookingToMasterJobUpdate,
  buildFields,
  withBookingEquipment,
  conflictsWithFile,
  containerNumbersOnFile,
  containerRowsFromNumbers,
  containersAfterReading,
  SEAL_LABEL,
  sealContainers,
  sealNote,
  sealsOnFileBeside,
  customerNamed,
  type CustomerRef,
  type Destination,
  type ExtractedField,
  fieldName,
  type InputMode,
  INVOICE_FIELD_LABELS,
  type InvoiceExtracted,
  normalizeExtracted,
  parseContainerNumbers,
  readCurrency,
  MBL_CONTAINERS_LABEL,
  MBL_SEALS_LABEL,
  MBL_TO_MASTER_JOB,
  mblExistingValue,
  isMblContainerDetail,
  keepsPartyLink,
  mblContainers,
  mblDefaultTicks,
  mblToMasterJobUpdate,
  keptPartyDetails,
  partyLinks,
  type PartyLinksHolder,
  SHIPMENT_FIELD_MAP,
  type Step,
  type TargetMode,
  toShipmentUpdate,
  withCargoLine,
  withContainerType,
  withPackageType,
  type SealClash,
  withSealsRead,
  writtenOtherwise,
} from "../_lib/extraction";
import { useQuoteReading } from "../_lib/useQuoteReading";
import { documentNumber, numberedFileName, savedDocumentName, suggestedDocumentType } from "../_lib/savedDocument";
import { mergeReads } from "../_lib/mergeReads";
import { readingNotes } from "../_lib/readingNotes";
import { changedSinceReview, checkReview, isWritten, listsSeen, mblDoubts, valuesSeen } from "../_lib/reviewCheck";
import { fileTypeProblem, pictureProblem, readEachFile, readFileProblem } from "../_lib/fileReads";
import {
  houseRefusedAsMade,
  changedMblLabels,
  masterJobGone,
  housesMadeAlready,
  housesMasterBolShown,
  housesMblFiled,
  housesMblNote,
  madeAlreadyNumbers,
  masterBolToFile,
  otherHousesMbls,
  bolKey,
  masterBolAlsoOn,
  notLinkedReason,
  MASTER_BOL,
  type MadeAlready,
} from "../_lib/preAlertMadeAlready";
import {
  belongsHere,
  fieldsWithoutMbl,
  giveContainers,
  type HouseRead,
  housesBolToFile as housesBolToFileOf,
  housesOfBatch,
  housesToChoose,
  masterJobOfHouses,
  masterJobOptions,
  masterJobValueOver,
  masterJobsWithBol,
  masterJobsWithBooking,
  sameNumber,
  sealHousesFromMbl,
  sharedHouseDetails,
  shouldPrefetchBatch,
  withHousesAssigned,
} from "../_lib/preAlertHouses";
import { BookingOnMasterJobAlert, HouseChoiceCard, SharedMasterBolAlert } from "./MasterJobQuestions";
import { createOrSay, fileOnce, showsWrite, WriteUnclearError, writeOrReadAgain } from "../_lib/lostAnswer";
import { customsNotRead, isDetailLabel, partyFilled, shownFromLines, withoutDetails, writeOutcome } from "../_lib/writeOutcome";
import { missingWm, NEW_LINE, onlyCancelled, ontoNotes, splitLines, type SplitMethod, takenOut, tickedShipments, waitsForSplit } from "../_lib/masterInvoice";
import { MasterInvoiceOnto, ProcessSplitButton } from "./MasterInvoiceOnto";
import { MasterInvoiceShipments, type MasterInvoiceShipment } from "./MasterInvoiceShipments";
import { InvoiceLinesPreview, InvoiceLinesTable } from "./InvoiceLinesTable";
import { InvoiceHeaderFields } from "./InvoiceHeaderFields";
import { anyToSplit, blsOfOthers, creditAmount, creditLines, invoiceDocumentDetails, invoiceLinesInvalid, invoicePostLines, lineAmount, linesIncludeVat, looksLikeCreditNote, matchLine, netProblem, namesBls, type BlShipment, type InvoiceLineDraft } from "../_lib/invoiceLines";
import { shipmentFreight } from "@/lib/freightTons";
import { isAirFreight } from "@/lib/chargeBasis";
import { splitFreight, splitWeightWords } from "@/lib/splitWeight";
import { canChangeShipmentDetails } from "@/lib/shipmentEditRule";
import { apInvoiceHref } from "@/lib/accountsPayable";
import { masterJobModeOf } from "@/app/master-jobs/_lib/masterJobWords";

type PipelineStep = "idle" | "classified" | "extracting" | "ready";

const DESTINATION_OPTIONS = [
  { value: "shipment", label: "Shipments" },
  // Booked on Finance → Accounts Payable as the supplier's invoice (Council Outlay 9, D18); the value stays.
  { value: "invoicing", label: "Supplier invoice" },
  { value: "quote", label: "Quote" },
  { value: "masterjob", label: "Master Job" },
  { value: "booking", label: "Booking Confirmation" },
  { value: "customs", label: "Customs" },
] as const;

const DESTINATION_HINT: Record<Destination, string> = {
  shipment: "Extract shipping data (B/L, booking, waybill) into Shipments columns; an uploaded file is also saved to the shipment's documents.",
  invoicing:
    "Extract a supplier's invoice (or debit note) — amount, supplier, invoice number — into one shipment, or split it over the shipments of a master job. It is booked on Finance → Accounts Payable.",
  quote: "Read a customer's request (inquiry email, rate request, packing list) into a Sales quote: customer, route, cargo and readiness date. Prices are not read.",
  masterjob: "Extract multiple shipments from a pre-alert and create them under a Master Job (MCZ); each House B/L's pages are saved to its shipment's documents.",
  booking: "Read a carrier's booking confirmation into a new or an existing Master Job (MCZ); its details also reach the master job's shipments.",
  customs: "Read the MRN Number, Shipper, Consignee, Total Weight and Container Numbers from a customs declaration into one shipment. Customs Procedure and Customs Office are not read: set them on its Customs tab.",
};

function recordToFields(record: Record<string, string>): ExtractedField[] {
  return Object.entries(record).map(([column, extractedValue]) => ({
    column,
    extractedValue,
    existingValue: "",
    hasConflict: false,
    approved: true,
  }));
}

// What a shipment holds for a field a document is read into, to set beside the value read. The
// grids show Total Weight in kg (lib/columnConfig), but a document's "Total Weight In Tons" is in
// tons, so the shipment's weight is given in tons too: tons are compared with tons.
function existingShipmentValue(shipment: ShipmentItem, apiField: string): string {
  if (apiField !== "totalWeightTons") return getFieldValue(shipment, apiField);
  const kg = parseFloat(getFieldValue(shipment, apiField));
  return kg > 0 ? String(Number((kg / 1000).toFixed(4))) : "";
}

// What a shipment a Shipments read is written into holds for one of the read's fields (`values`: the read's
// values by label): the seals on file as sealsOnFileBeside sets them beside the ones read.
function shipmentValueFor(target: ShipmentItem, label: string, values: Record<string, string>): string {
  if (label === SEAL_LABEL) return sealsOnFileBeside(target.containers ?? [], values["Container Number"], values[SEAL_LABEL] ?? "");
  if (label === "Container Number") return containerNumbersOnFile(target.containers ?? []).join(", ");
  const apiField = SHIPMENT_FIELD_MAP[label];
  return apiField ? existingShipmentValue(target, apiField) : "";
}

const LOOK_FOR_SHIPMENT = "Look for it in Shipments before writing again.";
const filedAlreadyNote = (name: string, record: string) => `The same file was in ${record}'s documents already: ${name} was not filed again.`;

// What a shipment holds for a field of a customs document.
function customsValueFor(target: ShipmentItem, label: string): string {
  if (label === "MRN Number") return target.mrn || "";
  if (label === "Container Number") return containerNumbersOnFile(target.containers ?? []).join(", ");
  return existingShipmentValue(target, SHIPMENT_FIELD_MAP[label] ?? "");
}

// A record picked earlier, as it is now; as it was picked when it can't be asked for (the write asks again).
const shipmentNow = async (picked: ShipmentItem): Promise<ShipmentItem> => {
  try {
    return (await api.shipments.shipmentGet(picked.id)).shipment;
  } catch {
    return picked;
  }
};
const masterJobNow = async (picked: interfaces.MasterJobItem): Promise<interfaces.MasterJobItem> => {
  try {
    return (await api.shipments.masterJobGet(picked.id)).masterJob;
  } catch {
    return picked;
  }
};

// The company's live shipment that has this House B/L already (null: none), or why it could not be asked: the
// read only says so, Write holds (houseBolOnWrite; review of system-23).
async function shipmentOfHouseBol(houseBol: string): Promise<HouseBolLookup<ShipmentItem>> {
  try {
    return { shipment: (await api.shipments.shipmentByHouseBol({ houseBol })).shipment };
  } catch (err) {
    return { error: apiErrorMessage(err) };
  }
}

// The customer a shipper or consignee read off a document is in the Customer Database: the one
// whose company name it is exactly. Not asked for the name of the customer the party is linked to
// already; a lookup that fails links nothing.
async function customerOf(party: "shipper" | "consignee", name: string | undefined, current: PartyLinksHolder | undefined): Promise<CustomerRef | null> {
  if (!name?.trim() || keepsPartyLink(party, name, current)) return null;
  try {
    const { data } = await api.customers.customerList({ search: name.trim() });
    return customerNamed(name, data);
  } catch {
    return null;
  }
}

// Shipper and consignee names written with their Customer Database links (see partyLinks): a
// linked party is never left showing another company's name. `stored` reads the record written
// to (only when a party name is written); `kept` adds what a link change must carry so the record
// keeps the rest of the party (a shipment: keptPartyDetails). What the document writes wins.
async function withPartyLinks<T extends { shipper?: string; consignee?: string; shipperId?: string | null; consigneeId?: string | null }, C extends PartyLinksHolder>(
  data: T,
  stored: () => Promise<C | undefined>,
  kept: (links: ReturnType<typeof partyLinks>, current: C | undefined) => Partial<T> = () => ({}),
): Promise<T> {
  if (!data.shipper && !data.consignee) return data;
  const current = await stored();
  const [shipper, consignee] = await Promise.all([customerOf("shipper", data.shipper, current), customerOf("consignee", data.consignee, current)]);
  const links = partyLinks(data, current, { shipper, consignee });
  return { ...kept(links, current), ...data, ...links };
}

export function DocumentReadingWorkflow() {
  const toast = useToast();
  const router = useRouter();
  const queryClient = useQueryClient();
  const refreshHousesPapers = useHousesPapersRefresh();
  const { user } = useAuth();
  const { shipments, createShipment, updateShipment } = useShipments();
  const quoteReading = useQuoteReading();
  const searchParams = useSearchParams();

  // Workflow
  // Accounts Payable's "Read an invoice" opens the page with ?destination=invoicing (Council Outlay 9, the page):
  // read once, as the first choice; any other value is ignored and the user changes it as ever.
  const [destination, setDestination] = useState<Destination>(() => (searchParams.get("destination") === "invoicing" ? "invoicing" : "shipment"));
  const [inputMode, setInputMode] = useState<InputMode>("file");
  const [step, setStep] = useState<Step>("upload");
  const [error, setError] = useState<string | null>(null);

  // Input
  const [fileBase64, setFileBase64] = useState("");
  const [fileName, setFileName] = useState("");
  const [fileMeta, setFileMeta] = useState({ type: "", size: 0 });
  // A pre-alert can come as several files; all of them are read as one batch
  // under one master job, and listed so the user sees exactly what was taken.
  const [masterFiles, setMasterFiles] = useState<UploadedFile[]>([]);
  const [preparedFiles, setPreparedFiles] = useState<{ fileName: string; pageCount: number }[]>([]);
  // Shipments can read several files for one shipment too: their fields are merged into
  // one review, and each file is saved to the shipment's documents.
  const [shipmentFiles, setShipmentFiles] = useState<UploadedFile[]>([]);
  const [shipmentDocs, setShipmentDocs] = useState<ShipmentDoc[]>([]);
  // What each file of a Shipments read gave (by its uid), and the files that could not be read: the
  // review holds the others, and a retry reads only the files that failed.
  const shipmentReads = useRef(new Map<string, ShipmentRead>());
  const [shipmentReadFailures, setShipmentReadFailures] = useState<{ file: UploadedFile; error: unknown }[]>([]);
  // Files refused as they were added (too large to read), named until the next read starts.
  const [refusedFiles, setRefusedFiles] = useState<string[]>([]);
  // Several invoices can be dropped at once: each is read, reviewed and posted on its own, one
  // after another, to the same shipment or master job. Done: posted or skipped.
  const [invoiceFiles, setInvoiceFiles] = useState<UploadedFile[]>([]);
  const [invoiceFilesDone, setInvoiceFilesDone] = useState<ReadonlySet<string>>(new Set());
  const [invoiceFileUid, setInvoiceFileUid] = useState("");
  const [textInput, setTextInput] = useState("");

  // Shipment review
  const [readFields, setFields] = useState<ExtractedField[]>([]);
  const [extractionMethod, setExtractionMethod] = useState("");
  const [shipmentMode, setShipmentMode] = useState<TargetMode>("existing");
  // The shipments picked as targets, as the server search found them: any of the company's, not
  // only the newest the cached list holds.
  const [targetShipment, setTargetShipment] = useState<ShipmentItem | null>(null);
  // "Create new shipment": the live shipment that has the House B/L read already, with the House B/L it was
  // found for. Shown until the user approves it (the read is written into it) or creates a new job anyway, and
  // only while the review holds that House B/L (review of system-23); nothing is written before.
  const [houseBolMatch, setHouseBolMatch] = useState<HouseBolMatch<ShipmentItem> | null>(null);
  // The House B/L the user chose "Create new job" for: not asked about again unless it is edited to another.
  const [newJobForHouseBol, setNewJobForHouseBol] = useState("");
  // The House B/L Write could not ask the server about, and why: no new job is created until the user writes
  // again or creates one anyway (review of system-23).
  const [houseBolUnchecked, setHouseBolUnchecked] = useState<{ houseBol: string; error: string } | null>(null);
  // The fields the last write changed on the shipment (or master job) itself, and whether the B/L's figures went to its Warehouse.
  const [shipmentWritten, setShipmentWritten] = useState({ fields: 0, blDetails: false });
  // What the last write did beside the fields ticked, or did not do.
  const [writeNotes, setWriteNotes] = useState<string[]>([]);
  // The shipment as it was before a write nobody could say was saved: writing again counts from it.
  const beforeLostWrite = useRef<ShipmentItem | null>(null);
  const [committedJobNumber, setCommittedJobNumber] = useState("");
  // A file read into Shipments is also saved to the shipment's documents, named after its
  // document number. The user approves the name and type on Review; until they edit them
  // (null) both follow the fields as read.
  const [saveDocument, setSaveDocument] = useState(true);
  const [docNameEdit, setDocNameEdit] = useState<string | null>(null);
  const [docTypeEdit, setDocTypeEdit] = useState<string | null>(null);
  const [savedDocNames, setSavedDocNames] = useState<string[]>([]);
  // Booking confirmations go to a new master job or to an existing one (by MCZ).
  const [bookingMode, setBookingMode] = useState<TargetMode>("new");
  const [bookingMcz, setBookingMcz] = useState("");
  // Customs reads always go to one existing shipment (by Internal Reference).
  const [customsShipment, setCustomsShipment] = useState<ShipmentItem | null>(null);
  // The shipment there is already that the read is written into. Of a colleague's, this person writes only the
  // departments' own fields (lib/shipmentEditRule): the rest is shown and left out, or the server would refuse it all.
  const writeTarget = destination === "customs" ? customsShipment : destination === "shipment" && shipmentMode === "existing" ? targetShipment : null;
  const detailsClosed = !!writeTarget && !canChangeShipmentDetails(user, writeTarget);
  const fields = useMemo(() => (detailsClosed ? withoutDetails(readFields) : readFields), [detailsClosed, readFields]);

  // Invoicing review
  const [invoiceData, setInvoiceData] = useState<InvoiceExtracted>({});
  const [invoiceCategory, setInvoiceCategory] = useState("");
  const [invoiceShipment, setInvoiceShipment] = useState<ShipmentItem | null>(null);
  // An invoice can instead cover a master job: it is split over the shipments the user ticks,
  // by W/M or in equal parts, and each part is posted as that shipment's real cost.
  const [invoiceTarget, setInvoiceTarget] = useState<"shipment" | "masterjob">("shipment");
  // A credit note is read and placed like an invoice, but always as new rows with a minus: chosen before it is read.
  const [invoiceCreditNote, setInvoiceCreditNote] = useState(false);
  // The document on screen, read as an invoice, was said to be a credit note: it alone, not the ones read after it.
  const [switchedToCreditNote, setSwitchedToCreditNote] = useState(false);
  const creditNote = destination === "invoicing" && (invoiceCreditNote || switchedToCreditNote);
  const [invoiceMcz, setInvoiceMcz] = useState("");
  // The shipments the user ticked or unticked; the others are as they start (tickedShipments).
  const [invoiceChosen, setInvoiceChosen] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [splitMethod, setSplitMethod] = useState<SplitMethod | null>(null);
  // An invoice for the whole master job: the cost line chosen for it (of one charge and number), and the server's answer
  // to one asking. The answer before stays on screen while it is asked again, but nothing is posted by it.
  const [ontoChosen, setOntoChosen] = useState<{ of: string; lineId: string } | null>(null);
  const [masterAnswer, setMasterAnswer] = useState<{ to: MasterAsk; result: interfaces.MasterJobInvoiceResult } | null>(null);
  const [splitError, setSplitError] = useState("");
  const [splitSaving, setSplitSaving] = useState(false);
  // Counts the refused posts: what each shipment gets is asked again after one, as it may have changed.
  const [refusedPosts, setRefusedPosts] = useState(0);
  // What a post came to; supplierInvoiceId is its Accounts Payable record, docFiled whether the PDF is kept there.
  const [splitDone, setSplitDone] = useState<{
    written: string[];
    docs: number;
    supplierInvoiceId: string | null;
    docFiled: boolean;
    /** Posted onto a cost line of the master job itself; toProcess: its shipments have parts to get by the split */
    masterJob?: { id: string; what: string; toProcess: boolean; noShipments: boolean; allCancelled: boolean };
  } | null>(null);
  // The invoice's charge rows, when it lists them: naming a B/L, it is sorted by them (invoiceLines).
  const [invoiceLines, setInvoiceLines] = useState<InvoiceLineDraft[]>([]);
  const [linesPreview, setLinesPreview] = useState<interfaces.InvoiceLinesRow[] | null>(null);
  // What the user said to post although it is booked already (repeatKey); "" for nothing.
  const [allowedRepeat, setAllowedRepeat] = useState("");
  // The supplier the invoice is booked for, picked from the Customer Database (Council Outlay 9, D13); its
  // name is invoiceData.vendor. null until picked: each new read starts without one.
  const [invoiceSupplierId, setInvoiceSupplierId] = useState<string | null>(null);
  // The invoice listed more charge rows than one reading holds: only its header was read.
  const [invoiceLinesSkipped, setInvoiceLinesSkipped] = useState(false);

  // Master Job pipeline
  const [masterMode, setMasterMode] = useState<TargetMode>("new");
  const [masterMczExisting, setMasterMczExisting] = useState("");
  // The master job "Create new Master Job" made for the batch: the server creates it under its next
  // free number before the batch's first shipment (or its MBL filed alone), and every house of the
  // batch, and a retry after a failure, goes to it. The number shown before then is only a preview:
  // linking a house by it would join whatever master job has that number by then. `housesMbl`: the Master B/L
  // taken from the houses it was made with or found by, kept for the summary (review of system-22: worked out
  // again at the end from every house loaded, a later batch naming another B/L dropped it).
  // `viaHouses`: found by its shipments, not by its Master B/L (MJ30 #193), which it may not have yet.
  const [batchJob, setBatchJob] = useState<{ id: string; mczNumber: string; housesMbl?: string; viaHouses?: boolean } | null>(null);
  const [bookingSaving, setBookingSaving] = useState(false);
  // The booking a new master job is made for although another one has it (its bolKey); "" for none.
  const [newJobForBooking, setNewJobForBooking] = useState("");
  // The Master B/L (its bolKey) the user said to save although another master job has it; "" for none.
  const [sharedBolConfirmed, setSharedBolConfirmed] = useState("");
  const [pipelineSessionId, setPipelineSessionId] = useState("");
  const [pipelineStep, setPipelineStep] = useState<PipelineStep>("idle");
  const [classification, setClassification] = useState<Record<string, number>>({});
  // The pre-alert's invoices and packing lists; put on their shipments at the end (PreAlertPapers).
  const [papers, setPapers] = useState<interfaces.PreAlertPaper[]>([]);
  const { data: paperFiles, refetch: fetchPapersAgain, isFetching: papersFetching } = usePreAlertPaperFiles(pipelineSessionId, papers);
  // Distinct House B/Ls found — continuation pages and copies of one HBL count once.
  const [hblCount, setHblCount] = useState(0);
  const [mblRead, setMblRead] = useState<Record<string, string> | null>(null);
  // A seal typed or corrected on the MBL, in place of what was read (null: as read).
  const [mblSeals, setMblSeals] = useState<string | null>(null);
  // The MBL details the user ticked or unticked himself; the others follow the master job's values (mblTicked).
  const [mblTicks, setMblTicks] = useState<Record<string, boolean>>({});
  const [mblFiled, setMblFiled] = useState(false);
  // With no Master B/L page: what the houses shared when it was filed to the master job.
  const [housesFiled, setHousesFiled] = useState<Record<string, string> | null>(null);
  // Each house as it was created (what was approved), or null for one skipped, by its place.
  const [housesReviewed, setHousesReviewed] = useState<Record<number, Record<string, string> | null>>({});
  // Houses naming different Master B/Ls: whether the user said each belongs on this master job, by its place.
  const [houseChoice, setHouseChoice] = useState<Record<number, boolean>>({});
  // The user took a new master job in place of the one this reading found: what is said of the Master B/L page
  // read, which is that one's ("" with no page). null: not so.
  const [leftFoundJob, setLeftFoundJob] = useState<string | null>(null);
  // The Master B/L's own pages, saved to the master job's documents with its details.
  const [mblDoc, setMblDoc] = useState<interfaces.HblDocument | null>(null);
  const [mblDocBox, setMblDocBox] = useState({ save: true, name: "", type: MASTER_BILL_TYPE, leftAtEnd: false });
  // Its details somebody changed on the master job meanwhile: unticked, and said on the summary while they stay so.
  const [mblChanged, setMblChanged] = useState<string[]>([]);
  // What of the pre-alert was not read: files left out, House B/Ls that gave nothing or are only on the manifest.
  const [skippedFiles, setSkippedFiles] = useState<interfaces.SkippedFile[]>([]);
  const [missingHouses, setMissingHouses] = useState<string[]>([]);
  const [unreadHouses, setUnreadHouses] = useState<string[]>([]);
  const [mblNotes, setMblNotes] = useState<string[]>([]);
  // What each House B/L's reading left out, in the order of the shipments.
  const [houseNotes, setHouseNotes] = useState<string[][]>([]);
  // Containers of a Master B/L filed alone that a Full Load master job does not take: said on the summary.
  const [mblContainersLeft, setMblContainersLeft] = useState("");
  // Seals read that were not saved, as the container has another one: said on the summary.
  const [sealsKept, setSealsKept] = useState<SealClash[]>([]);
  // No Master B/L number read: the one the houses agree on is shown ticked, and filed only while it stays so (mock test run F3, m1).
  const [housesMblTicked, setHousesMblTicked] = useState(true);
  // The houses' Master B/L once it was filed onto a master job there was by then (not one made with it).
  const [housesBolFiled, setHousesBolFiled] = useState("");
  // "Add to existing" on a master job with no shipments: it gets what the houses share, as a new one does (MJ31-3390).
  const [pickedEmpty, setPickedEmpty] = useState(false);
  const [houseReads, setHouseReads] = useState<HouseRead[]>([]);
  // The houses, their blanks filled from the Master B/L's page - without that once the master job it belongs to was left
  // for a new one (none of them has its shipment by then), also those of a batch that arrives later.
  const masterShipments = useMemo(() => houseReads.map((h) => (leftFoundJob === null ? h.read : h.own)), [houseReads, leftFoundJob]);
  // The houses of the first batch: the server looked for the master job of their Master B/L on that batch's
  // answer, so the review shows and files the same one, whatever later batches name (review of system-22).
  const [firstHouses, setFirstHouses] = useState<Record<string, string>[]>([]);
  const [masterIdx, setMasterIdx] = useState(0);
  const [masterFields, setMasterFields] = useState<ExtractedField[]>([]);
  const [masterCreatedJobs, setMasterCreatedJobs] = useState<string[]>([]);
  // Each House B/L's own pages, in step with masterShipments, saved to the shipment made from it.
  const [masterDocs, setMasterDocs] = useState<(interfaces.HblDocument | null)[]>([]);
  // In step with masterShipments: the company's live shipment that has the House B/L already (read
  // and created before) - shown as created, linked, and not created again (the server refuses it too).
  const [masterExisting, setMasterExisting] = useState<(MadeAlready | null)[]>([]);
  // The live master job that has the pre-alert's Master B/L already: a new batch goes under it.
  const [mblMasterJob, setMblMasterJob] = useState<MadeAlready | null>(null);
  const [masterDocsSaved, setMasterDocsSaved] = useState(0);
  const [hblBatchIndex, setHblBatchIndex] = useState(0);
  const [hblTotalBatches, setHblTotalBatches] = useState(0);
  const [hblLoading, setHblLoading] = useState(false);
  // Why the next batch could not be loaded: it is asked for again only when the user says so (each try may be paid AI reading).
  const [batchError, setBatchError] = useState<string | null>(null);
  const [waitingForBatch, setWaitingForBatch] = useState(false);
  // The Master B/L could not be read (not: the pre-alert has none): said, with a retry.
  const [mblReadError, setMblReadError] = useState<string | null>(null);
  // The pre-alert read and House B/L batch an answer is for, as they are now: a batch that arrives
  // for a read left behind (a new pre-alert, a new extraction) or asked for twice is dropped.
  const pipelineRun = useRef({ sessionId: "", batchIndex: 0 });

  // Derived
  const targetShipmentId = targetShipment?.id ?? "";
  const customsShipmentId = customsShipment?.id ?? "";
  const invoiceTargetShipmentId = invoiceShipment?.id ?? "";
  const { masterJobs } = useMasterJobs();
  const createMasterJob = useCreateMasterJob();
  const deleteMasterJob = useDeleteMasterJob();
  const updateMasterJob = useUpdateMasterJob();
  const masterJobMczs = useMemo(() => masterJobs.map((m) => m.mczNumber), [masterJobs]);
  const existingMcz = useMemo(() => existingMczNumbers(shipments, masterJobMczs), [shipments, masterJobMczs]);
  const mczOptions = useMemo(() => masterJobOptions(existingMcz, masterJobs), [existingMcz, masterJobs]);
  // The master job the batch goes to, once it exists ("Add to existing", or once the batch made its new one).
  const currentMasterJob =
    masterMode === "existing"
      ? masterJobs.find((m) => sameMczNumber(m.mczNumber, masterMczExisting))
      : batchJob
        ? masterJobs.find((m) => m.id === batchJob.id)
        : undefined;
  const batchJobShown = masterMode === "existing" ? currentMasterJob : batchJob;
  // By the master job itself: its Load Type may have given its number other letters since it was picked.
  const activeMcz = masterMode === "existing" ? (currentMasterJob?.mczNumber ?? masterMczExisting) : (currentMasterJob?.mczNumber ?? batchJob?.mczNumber ?? "");
  // The master job there was already, found by the pre-alert's Master B/L or by its shipments.
  const onFoundJob = !!mblMasterJob && batchJob?.id === mblMasterJob.id;
  // No Master B/L page read: a new master job gets what every House B/L shares, once all of them are loaded (MJ30
  // #201: it stayed empty). Of a house reviewed already, or on screen, what was approved.
  const allHousesLoaded = pipelineStep === "ready" && hblBatchIndex >= hblTotalBatches;
  const housesMayShare = !mblRead && (masterMode === "new" || pickedEmpty) && !onFoundJob;
  const housesShared = useMemo(() => {
    if (!housesMayShare || housesFiled || !allHousesLoaded) return null;
    const onScreen = masterFields.length > 0 && !masterExisting[masterIdx] ? Object.fromEntries(masterFields.filter(isWritten).map((f) => [f.column, f.extractedValue])) : undefined;
    const houses = masterShipments.map((h, i) => (i in housesReviewed ? housesReviewed[i] : i === masterIdx ? (onScreen ?? h) : h));
    return sharedHouseDetails(houses.flatMap((h, i) => (h && belongsHere(houseChoice[i], masterExisting[i], leftFoundJob !== null) ? [h] : [])));
  }, [housesMayShare, housesFiled, allHousesLoaded, masterFields, masterExisting, masterIdx, masterShipments, housesReviewed, houseChoice, leftFoundJob]);
  const mblInfo = useMemo(() => {
    const info = mblRead ?? housesFiled ?? housesShared;
    return info && mblSeals !== null ? { ...info, [MBL_SEALS_LABEL]: mblSeals } : info;
  }, [mblRead, housesFiled, housesShared, mblSeals]);
  // The MBL details to file onto the master job, once per batch, with its first shipment: a value the master job holds
  // otherwise is not ticked by itself (decision 17), and that is looked at again as the master job is found or changes.
  const { containers: containersOnJob } = useMasterJob(destination === "masterjob" ? (currentMasterJob?.id ?? null) : null);
  // The containers of the master job whose seal is another than the one read.
  const sealClashes = useMemo(() => (mblInfo ? withSealsRead(containersOnJob, mblContainers(mblInfo), []).kept : []), [mblInfo, containersOnJob]);
  const mblTicked = useMemo(() => {
    const ticks = mblInfo ? untickedDoubts(mblInfo, currentMasterJob) : {};
    const ticked: Record<string, boolean> = Object.fromEntries(Object.entries(ticks).map(([label, on]) => [label, mblTicks[label] ?? on]));
    // A seal has a tick only to replace another one, and only while its containers are filed.
    if (sealClashes.length > 0) ticked[MBL_SEALS_LABEL] = !!ticked[MBL_CONTAINERS_LABEL] && !!mblTicks[MBL_SEALS_LABEL];
    return ticked;
  }, [mblInfo, currentMasterJob, mblTicks, sealClashes]);
  const toggleMbl = (label: string) => setMblTicks((prev) => ({ ...prev, [label]: !mblTicked[label] }));
  // No Master B/L number read: the one the houses agree on, shown in the review like a read one before anything is
  // created (mock test run F3, m1: it was filed, and its master job taken, unseen). A house naming none, or two
  // naming two: none. Of the first batch's houses, as the server's answer (review of system-22), but those left out.
  const housesMbl =
    masterMode === "new" || (pickedEmpty && (!currentMasterJob?.masterBolNumber || housesBolFiled))
      ? housesMasterBolShown(mblInfo, firstHouses.filter((_, i) => belongsHere(houseChoice[i], masterExisting[i], leftFoundJob !== null)))
      : "";
  // Its tick stays as it was once a master job is made with it, or a house is filed under the one found by it.
  const housesMblLocked = masterCreatedJobs.length > 0 || mblFiled || !!housesBolFiled || (!!batchJob && batchJob.id !== mblMasterJob?.id);
  // The master job found by it is taken only while it is ticked: unticked, a new one is made without the B/L.
  const toggleHousesMbl = () => {
    const ticked = !housesMblTicked;
    setHousesMblTicked(ticked);
    if (masterMode === "new" && mblMasterJob && !batchJob?.viaHouses) setBatchJob(ticked ? { id: mblMasterJob.id, mczNumber: mblMasterJob.number, housesMbl } : null);
  };
  const housesBolToFile = housesBolToFileOf({
    housesMbl,
    ticked: housesMblTicked,
    filed: mblFiled || !!housesBolFiled,
    onMasterJob: currentMasterJob?.masterBolNumber ?? "",
    foundOrPicked: !!batchJob?.viaHouses || pickedEmpty,
    leftFound: leftFoundJob !== null,
  });
  // The houses' Master B/L the batch goes under (made with or found by it, else still ticked to be), and the
  // other ones later batches' houses name: said on the batch line (review of system-22).
  const housesMblInUse = batchJob && !batchJob.viaHouses ? batchJob.housesMbl || housesBolFiled || housesBolToFile : housesMblTicked ? housesMbl : "";
  const laterHousesMbls = otherHousesMbls(housesMblInUse, masterShipments);
  // The Master B/L the houses belong under, and the ones the user has to choose from as they name another (decision 18).
  // It is the one ticked to be filed, else the master job's own, else the one read; with none of them, the one named by
  // the houses that are on the master job already.
  const housesTarget =
    (mblTicked[MASTER_BOL] && mblInfo?.[MASTER_BOL]?.trim()) ||
    currentMasterJob?.masterBolNumber ||
    mblRead?.[MASTER_BOL]?.trim() ||
    housesMblInUse ||
    (batchJob && masterShipments.find((h, i) => masterExisting[i]?.masterJob?.id === batchJob.id && h[MASTER_BOL]?.trim())?.[MASTER_BOL]?.trim()) ||
    "";
  const toChoose =
    destination === "masterjob" && pipelineStep === "ready"
      ? housesToChoose(masterShipments, { from: masterIdx, made: masterExisting, choice: houseChoice, target: housesTarget })
      : [];
  // The master job was only found by this reading and got nothing from it yet: a new one can be made instead.
  const offersNewJob = masterMode === "new" && onFoundJob && masterCreatedJobs.length === 0 && !mblFiled;
  // Nothing to choose by the Master B/Ls, but some houses are on the found master job and others on none.
  const offersNewForRest =
    offersNewJob &&
    toChoose.length === 0 &&
    masterExisting.some((e) => e?.masterJob?.id === batchJob?.id) &&
    masterShipments.some((_, i) => i >= masterIdx && !masterExisting[i] && houseChoice[i] !== false);
  // The Master B/L about to be saved to this master job, and the other master jobs that have it (decision 2).
  const bolToFile = (!mblFiled && mblTicked[MASTER_BOL] && mblInfo?.[MASTER_BOL]) || housesBolToFile;
  const filedToId = currentMasterJob?.id ?? batchJob?.id;
  const bolAlsoOn =
    (currentMasterJob || housesBolToFile) && bolToFile && !sameNumber(currentMasterJob?.masterBolNumber, bolToFile)
      ? [
          ...new Set([
            ...masterJobsWithBol(masterJobs, bolToFile, filedToId).map((m) => m.mczNumber),
            ...(mblMasterJob && !batchJob?.viaHouses && mblMasterJob.id !== filedToId ? [mblMasterJob.number] : []),
          ]),
        ]
      : [];
  const bolHolds = bolAlsoOn.length > 0 && sharedBolConfirmed !== bolKey(bolToFile);
  const sharedBolAlert = bolAlsoOn.length > 0 && (
    <SharedMasterBolAlert
      masterBol={bolToFile}
      numbers={bolAlsoOn}
      target={activeMcz || "the new master job"}
      confirmed={!bolHolds}
      onConfirm={(on) => setSharedBolConfirmed(on ? bolKey(bolToFile) : "")}
    />
  );
  // A new master job, by its Master B/L: the master job that has it already is the one filed to. One taken
  // from the houses is kept with it, for the summary. In place of one that was left it is made without the number, which
  // is filed to it with its first shipment (housesBolToFile): the server would give the one left back.
  // The master job made here with nothing on it yet (dropEmptyJob).
  const madeEmpty = useRef<{ id: string; unchangedSince: string } | null>(null);
  const newBatchJob = async () => {
    const masterBolNumber = housesMbl ? (housesMblTicked && leftFoundJob === null ? housesMbl : "") : masterBolToFile(mblInfo, mblTicked);
    const { masterJob, reused } = await createMasterJob.mutateAsync({ masterBolNumber: masterBolNumber || undefined });
    madeEmpty.current = reused ? null : { id: masterJob.id, unchangedSince: masterJob.updatedAt };
    const job = { id: masterJob.id, mczNumber: masterJob.mczNumber, housesMbl: housesMblFiled(mblInfo, masterBolNumber) || undefined };
    setBatchJob(job);
    return job;
  };
  // Load Type is chosen once per master job; a different one on the MBL can't be filed.
  const mblLoadTypeLocked =
    !!currentMasterJob?.loadType && !!mblInfo?.["Load Type"] && currentMasterJob.loadType !== mblInfo["Load Type"];

  const bookingMasterJob = bookingMode === "existing" ? masterJobs.find((m) => sameMczNumber(m.mczNumber, bookingMcz)) : undefined;
  // "Create new Master Job": the master jobs that have the booking read already, offered before a second one is made (decision 19).
  const bookingRead = destination === "booking" && bookingMode === "new" ? (readFields.find((f) => f.column === "Booking Number")?.extractedValue ?? "") : "";
  const bookingOn = newJobForBooking && newJobForBooking === bolKey(bookingRead) ? [] : masterJobsWithBooking(masterJobs, bookingRead);

  // The House B/L of the shipment a Shipments read is written into: while the House B/L read is its own, the B/L's
  // figures are shown as its Bill Of Lading Details - worked out from the review's House B/L as it is now, the
  // fields keeping the shipment's values (review of system-23).
  const targetHouseBol = destination === "shipment" && shipmentMode === "existing" ? targetShipment?.houseBolNumber : undefined;
  const shownFields = useMemo(() => reviewedFields(fields, targetHouseBol), [fields, targetHouseBol]);
  const approvedCount = fields.filter(isWritten).length;
  // What the reading on screen left out or could not read.
  const [notes, setNotes] = useState<string[]>([]);
  // A Master B/L detail that can't be filed as read is said and not filed; one asked about is filed once ticked.
  const doubts = useMemo(() => (mblInfo ? mblDoubts(mblInfo) : {}), [mblInfo]);
  // The approved values as they are written, checked before anything is created: what must be corrected is said on the review.
  const review = useMemo(() => checkReview(destination === "masterjob" ? masterFields : fields), [destination, masterFields, fields]);
  const [confirmedValues, setConfirmedValues] = useState("");
  const toConfirm = review.toConfirm.join(" ");
  const reviewHolds = review.problems.length > 0 || (!!toConfirm && confirmedValues !== toConfirm);
  const reviewAlerts = (
    <ReviewCheckAlerts review={review} confirmed={confirmedValues === toConfirm} onConfirm={(on) => setConfirmedValues(on ? toConfirm : "")} />
  );
  // A booking's Master B/L ticked for a master job while another one has it (decision 2).
  const bookingBol = bookingMasterJob ? (bookingToMasterJobUpdate(review.values).masterBolNumber ?? "") : "";
  const bookingBolOn =
    destination === "booking" && bookingMasterJob && !sameNumber(bookingMasterJob.masterBolNumber, bookingBol)
      ? masterJobsWithBol(masterJobs, bookingBol, bookingMasterJob.id).map((m) => m.mczNumber)
      : [];
  const bookingHolds = destination === "booking" && (bookingOn.length > 0 || (bookingBolOn.length > 0 && sharedBolConfirmed !== bolKey(bookingBol)));
  const conflictCount = shownFields.filter((f) => f.hasConflict).length;
  const differCount = fields.filter((f) => f.choices).length;

  // ─── Invoice for a master job ───
  const invoiceToMaster = destination === "invoicing" && invoiceTarget === "masterjob";
  const { shipments: mczShipments } = useShipments({ masterJobMcz: invoiceMcz, enabled: invoiceToMaster && !!invoiceMcz });
  // The server checks every line against this master job's own shipments, B/Ls and weights.
  const invoiceMasterJob = masterJobs.find((m) => m.mczNumber === invoiceMcz);
  const invoiceMasterJobId = invoiceMasterJob?.id ?? mczShipments.find((s) => s.masterJobId)?.masterJobId ?? "";
  // An air one's costs are shared by chargeable weight, by its mode or, while it has none, its shipments'.
  const invoiceByWeight = invoiceToMaster && !!invoiceMcz && isAirFreight(masterJobModeOf(invoiceMasterJob ?? {}));
  // Which of its shipments were not in its box (Short-shipped): they start unticked, so none is shown until that is read.
  const { masterJob: invoiceRead, shipments: invoiceHouses, isLoading: invoiceHousesLoading } = useMasterJob(invoiceToMaster ? invoiceMasterJobId || null : null);
  const invoiceRows = useMemo<MasterInvoiceShipment[]>(
    () =>
      // Without a master job picked there are none: the shipments with no master job are not "its" shipments.
      (invoiceMcz && !invoiceHousesLoading ? mczShipments : [])
        .filter((s) => String(s.masterJobMczNumber ?? "").trim() === invoiceMcz)
        .map((s) => ({
          shipmentId: s.id,
          jobNumber: s.jobNumber || s.id,
          party: s.shipper || s.consignee || "",
          cancelled: s.status === CANCELLED_STATUS,
          leftBehind: invoiceHouses.some((h) => h.id === s.id && h.leftBehind),
          ...splitFreight(shipmentFreight(s), invoiceByWeight),
        })),
    [mczShipments, invoiceMcz, invoiceByWeight, invoiceHouses, invoiceHousesLoading],
  );
  // With no shipment linked yet the cost goes onto the master job all the same; its document then has nowhere to be kept.
  const masterEmpty = !!invoiceRead && invoiceHouses.length === 0 && invoiceRows.length === 0;
  // With only cancelled ones it stays there too (owner's decision, 2 Jan 2027): a carrier's cancellation fee has no shipment to
  // share it. Their documents take the invoice.
  const masterCancelled = !!invoiceRead && onlyCancelled(invoiceRows);
  const masterAlone = masterEmpty || masterCancelled;
  const invoiceTicked = useMemo(() => tickedShipments(invoiceRows, invoiceChosen), [invoiceRows, invoiceChosen]);
  const invoiceMissingWm = splitMethod ? missingWm(invoiceRows, invoiceTicked, splitMethod) : [];
  // What the jobs bear: the total without VAT (owner's answer 23 Dec); the supplier is owed the total with it.
  // Typed or read with thousands or a decimal comma ("1,177.20"); 0 when it is no amount.
  const invoiceTotal = lineAmount(invoiceData.total_net) ?? 0;
  const invoiceNetProblem = netProblem(invoiceData.total_net, invoiceData.total_amount, creditNote);
  // As read, or as the user chose it: "" while there is none to post.
  const invoiceCurrency = readCurrency(invoiceData.currency);
  // An invoice for the whole master job (Council Outlay 17, R1): its real cost goes onto the master job's own cost line,
  // booked on Accounts Payable for the supplier picked (D13) with what was read of the document as a whole (D6), and the
  // shipments get their parts with "Process the split". A cancelled one gets none, so it isn't among them. Asked as a dry
  // run while the user reviews.
  const masterTicked = useMemo(() => new Set(invoiceRows.filter((r) => !r.cancelled && invoiceTicked.has(r.shipmentId)).map((r) => r.shipmentId)), [invoiceRows, invoiceTicked]);
  const masterMissingWm = splitMethod ? missingWm(invoiceRows, masterTicked, splitMethod) : [];
  const ontoOf = JSON.stringify([invoiceMasterJobId, invoiceCategory, invoiceData.invoice_number?.trim()]);
  const ontoLineId = ontoChosen?.of === ontoOf ? ontoChosen.lineId : undefined;
  const masterAsk = useMemo((): MasterAsk | null => {
    if (invoiceNetProblem || !invoiceMasterJobId || !(splitMethod && invoiceCategory && invoiceTotal > 0 && invoiceCurrency && invoiceData.invoice_number?.trim() && (masterTicked.size > 0 || masterAlone))) return null;
    const read = invoiceDocumentDetails(
      { invoice_date: invoiceData.invoice_date, due_date: invoiceData.due_date, total_amount: invoiceData.total_amount, total_net: invoiceData.total_net },
      false,
    );
    return {
      masterJobId: invoiceMasterJobId,
      invoice: {
        ...read,
        category: invoiceCategory,
        total: invoiceTotal.toFixed(2),
        currency: invoiceCurrency,
        invoiceNumber: invoiceData.invoice_number.trim(),
        vendor: invoiceData.vendor?.trim() || undefined,
        splitMethod,
        excludedShipmentIds: takenOut(invoiceRows, masterTicked),
        ...(ontoLineId !== undefined ? { ontoLineId } : {}),
        ...(invoiceSupplierId ? { supplierCustomerId: invoiceSupplierId } : {}),
      },
    };
  }, [splitMethod, invoiceMasterJobId, invoiceCategory, invoiceTotal, invoiceCurrency, invoiceData.invoice_number, invoiceData.vendor, invoiceData.invoice_date, invoiceData.due_date, invoiceData.total_amount, invoiceData.total_net, invoiceNetProblem, invoiceSupplierId, invoiceRows, masterTicked, masterAlone, ontoLineId]);
  const masterReady = !!masterAsk && masterMissingWm.length === 0;
  const masterResult = masterAnswer?.result ?? null;
  // The answer on screen is to what is on screen: only then it is posted.
  const masterAnswered = masterReady && masterAnswer?.to === masterAsk;
  const blShipments = useMemo<BlShipment[]>(
    () =>
      (invoiceMcz ? mczShipments : [])
        .filter((s) => String(s.masterJobMczNumber ?? "").trim() === invoiceMcz)
        .map((s) => ({ shipmentId: s.id, jobNumber: s.jobNumber || s.id, houseBol: s.houseBolNumber ?? "", cancelled: s.status === CANCELLED_STATUS })),
    [mczShipments, invoiceMcz],
  );
  // A cancelled shipment still takes its costs (owner's answer 23 Dec): said, never left out.
  const cancelledJobs = useMemo(() => blShipments.filter((s) => s.cancelled), [blShipments]);
  const lineMatches = useMemo(() => {
    const masterBols = [...new Set(mczShipments.map((s) => s.masterBolNumber ?? "").filter(Boolean))];
    return invoiceLines.map((l) => matchLine(l, blShipments, masterBols));
  }, [invoiceLines, blShipments, mczShipments]);
  // An invoice whose lines name a B/L goes line by line; W/M or per shipment is only for what can't be placed.
  // With no shipment on the master job there is nobody to place a line on, and with only cancelled ones nobody to share
  // the lines that name none of theirs: the cost goes onto the master job.
  const placesALine = !masterCancelled || creditNote || lineMatches.some((m) => m.kind === "bl" || m.kind === "ambiguous");
  const invoiceByBl = invoiceToMaster && !masterEmpty && placesALine && namesBls(invoiceLines);
  const invoiceToShipment = destination === "invoicing" && !invoiceToMaster;
  // What goes line by line, each a new buying row (or onto the shipment's open estimate of the charge),
  // so a second invoice never overwrites the first: one sorted by its B/Ls, any credit note, and an
  // invoice for one shipment.
  const postsLines = invoiceByBl || creditNote || invoiceToShipment;
  const docWord = creditNote ? "Credit note" : "Invoice";
  const linesToSplit = invoiceByBl ? anyToSplit(invoiceLines, lineMatches) : creditNote && invoiceToMaster;
  // A line whose amount is no number, or a credit note's line adding buying, waits to be corrected.
  const linesInvalid = invoiceByBl && invoiceLinesInvalid(invoiceLines, lineMatches, invoiceCurrency, creditNote);
  const linesRequest = useMemo((): interfaces.InvoiceLinesInput | null => {
    const invoiceNumber = invoiceData.invoice_number?.trim();
    if (!invoiceNumber || invoiceNetProblem) return null;
    const vendor = invoiceData.vendor?.trim() || undefined;
    // Booked on Accounts Payable for the supplier picked (D13), with what was read of the document as a whole (D6).
    const booking = {
      ...(invoiceSupplierId ? { supplierCustomerId: invoiceSupplierId } : {}),
      ...invoiceDocumentDetails(
        { invoice_date: invoiceData.invoice_date, due_date: invoiceData.due_date, total_amount: invoiceData.total_amount, total_net: invoiceData.total_net, currency: invoiceCurrency },
        creditNote,
      ),
    };
    const onMaster = invoiceToMaster ? { masterJobId: invoiceMasterJobId, splitMethod: splitMethod ?? undefined } : {};
    if (invoiceToMaster && !invoiceMasterJobId) return null;
    if (invoiceByBl) {
      const lines = invoicePostLines(invoiceLines, lineMatches, invoiceRows, invoiceTicked, splitMethod, invoiceCurrency);
      return lines ? { invoiceNumber, vendor, lines, creditNote, ...onMaster, ...booking } : null;
    }
    // An invoice for one shipment, or a credit note without B/Ls, is one line: on its shipment, or a
    // credit note's shared out as an invoice would be. Its amount goes as the plain decimal the server
    // takes ("1,177.20" as 1177.20).
    const amount = creditNote ? creditAmount(invoiceData.total_net) : invoiceTotal > 0 ? invoiceTotal.toFixed(2) : "";
    if (!invoiceCategory || !invoiceCurrency || !(creditNote ? Number(amount) < 0 : Number(amount) > 0)) return null;
    const line = { category: invoiceCategory, amount, currency: invoiceCurrency, item: invoiceData.description?.trim().slice(0, 300) || undefined };
    if (!invoiceToMaster) return invoiceTargetShipmentId ? { invoiceNumber, vendor, creditNote, lines: [{ ...line, shipmentId: invoiceTargetShipmentId }], ...booking } : null;
    // A master job's invoice without B/Ls goes onto its own cost line (masterAsk).
    if (!creditNote) return null;
    const split = splitMethod ? splitLines(invoiceRows, invoiceTicked, splitMethod) : [];
    return split.some((l) => l.weight > 0) ? { invoiceNumber, vendor, creditNote, lines: [{ ...line, split }], ...onMaster, ...booking } : null;
  }, [invoiceByBl, creditNote, invoiceToMaster, invoiceMasterJobId, invoiceTargetShipmentId, invoiceCategory, invoiceTotal, invoiceData.total_amount, invoiceData.total_net, invoiceNetProblem, invoiceData.description, invoiceData.invoice_number, invoiceData.vendor, invoiceData.invoice_date, invoiceData.due_date, invoiceSupplierId, invoiceLines, lineMatches, invoiceRows, invoiceTicked, splitMethod, invoiceCurrency]);
  const editInvoiceData = (patch: Partial<InvoiceExtracted>) => setInvoiceData((d) => ({ ...d, ...patch }));
  // The jobs bear the amounts without VAT (owner's answer 23 Dec): lines read with it are corrected first.
  const linesWithVat = invoiceByBl && linesIncludeVat(invoiceLines, invoiceCurrency, invoiceTotal, lineAmount(invoiceData.total_amount) ?? 0);
  const linesReady = !!linesRequest && !linesInvalid && !linesWithVat && (!linesToSplit || invoiceMissingWm.length === 0);
  const linesRepeated = !!linesPreview?.some((r) => r.repeated);
  // The same supplier's invoice of this number is booked already elsewhere: maybe the same invoice read
  // twice. Like a repeat, it is posted only once the user says so (allowRepeat).
  const linesBookedElsewhere = postsLines ? !!linesPreview?.some((r) => r.bookedElsewhere) : !!masterResult?.bookedElsewhere;
  // The same, for one on the master job itself under the charge already.
  const masterRepeated = !postsLines && !!masterResult?.repeated;
  const linesNeedAllow = linesRepeated || linesBookedElsewhere || masterRepeated;
  // The "post anyway" is for what it was given for: another number, supplier, charge or shipment is asked again.
  const repeatKey = JSON.stringify([
    invoiceData.invoice_number?.trim(),
    invoiceSupplierId,
    postsLines ? linesPreview?.map((r) => [r.shipmentId, r.category, r.repeated, r.bookedElsewhere]) : [invoiceMasterJobId, invoiceCategory, masterRepeated, linesBookedElsewhere],
  ]);
  const allowRepeat = linesNeedAllow && allowedRepeat === repeatKey;
  // A document that deducts, read as an invoice: posted only once it is said to be a credit note.
  const readAsInvoice = destination === "invoicing" && !creditNote && looksLikeCreditNote(invoiceData.total_amount, invoiceByBl ? invoiceLines : []);
  const switchToCreditNote = () => {
    setSwitchedToCreditNote(true);
    setInvoiceData(asCreditNote);
    setInvoiceLines((all) => creditLines(all));
  };
  // One shipment, but the document's rows name other House B/Ls: the whole amount goes onto it only once the user says so.
  const otherBls = invoiceToShipment ? blsOfOthers(invoiceLines, invoiceShipment ?? {}) : [];
  const [wholeAmountFor, setWholeAmountFor] = useState("");
  const otherBlsKey = otherBls.length > 0 ? `${invoiceTargetShipmentId} ${otherBls.join(",")}` : "";
  const invoiceGross = lineAmount(invoiceData.total_amount) ?? 0;
  const invoiceTotalValid = creditNote ? invoiceGross !== 0 : invoiceGross > 0;
  const invoiceHolds = readAsInvoice || !invoiceTotalValid || (!!otherBlsKey && wholeAmountFor !== otherBlsKey);
  // Every supplier invoice, posted line by line or split, is booked on Accounts Payable for a supplier of
  // the Customer Database only (D13).
  const supplierMissing = destination === "invoicing" && !invoiceSupplierId;
  const pickSupplier = (next: SupplierValue) => {
    editInvoiceData({ vendor: next.name });
    setInvoiceSupplierId(next.supplierCustomerId);
  };
  const postShipments = new Set(linesPreview?.map((r) => r.shipmentId)).size;
  // What one shipment's review shows of the reading beside the fields the user corrects.
  const invoiceReadOnly = Object.entries(invoiceData)
    .filter(([key, value]) => value && !INVOICE_EDITED_FIELDS.has(key))
    .map(([key, value]) => ({ key, label: INVOICE_FIELD_LABELS[key] || key, children: key === "service_type" ? chargeLabel(String(value)) : String(value) }));
  const tickInvoiceShipment = (shipmentId: string, ticked: boolean) => setInvoiceChosen((prev) => new Map(prev).set(shipmentId, ticked));
  const tickAllInvoiceShipments = (on: boolean) => setInvoiceChosen(new Map(invoiceRows.map((r) => [r.shipmentId, on])));

  // The file Review offers to save to the shipment: the uploaded invoice (of one shipment or a master
  // job: its PDF is also kept with the invoice on Accounts Payable, D18), or the current House B/L's own
  // pages of a pre-alert. A Shipments read saves its files through shipmentDocs instead (pasted text has no file).
  const masterDoc = destination === "masterjob" ? masterDocs[masterIdx] ?? null : null;
  // The house on screen had its shipment from an earlier reading: nothing to create.
  const existingHouse = destination === "masterjob" && pipelineStep === "ready" ? masterExisting[masterIdx] ?? null : null;
  const { shipment: madeHouse } = useShipment(existingHouse?.id);
  const docToSave =
    (destination === "invoicing" || destination === "customs" || destination === "booking") && inputMode === "file" && fileBase64
      ? { base64: fileBase64, type: fileMeta.type, size: fileMeta.size, name: fileName }
      : masterDoc
        ? { base64: masterDoc.fileBase64, type: masterDoc.fileType, size: masterDoc.fileSize, name: masterDoc.fileName }
        : null;
  // A pre-alert's shipments share the Master B/L and the booking, so only the House B/L names one.
  const docFields = masterDoc ? masterFields.filter((f) => f.column === "House BoL Number") : fields;
  // A supplier's invoice is named after its invoice number and filed among the suppliers'
  // invoices by its cost category (Seafreight Charges, …), else as "Other" - never as
  // "Invoice", which customs would take for the shipment's commercial invoice.
  const docName =
    docNameEdit ??
    (!docToSave
      ? ""
      : destination === "invoicing"
        ? numberedFileName(invoiceData.invoice_number ?? "", docToSave.name)
        : destination === "customs"
          ? numberedFileName(fields.find((f) => f.column === "MRN Number")?.extractedValue ?? "", docToSave.name)
        : savedDocumentName(docFields, docToSave.name));
  const docType =
    docTypeEdit ??
    (destination === "invoicing"
      ? supplierInvoiceType(invoiceCategory) || "Other"
      : destination === "customs"
        ? "Customs document"
        : destination === "booking"
          ? "Booking confirmation"
          : suggestedDocumentType(docFields, docToSave?.name ?? ""));
  const docNumberLabel = documentNumber(docFields).label;
  const docHint = invoiceToMaster && !postsLines
    ? `Saved to each ${masterCancelled ? "of its cancelled shipments" : "ticked shipment"}, named after the invoice number. The first copy is kept with it on Accounts Payable. Original file: ${fileName}`
    : invoiceToMaster
    ? `Saved to each ticked shipment the ${docWord.toLowerCase()} is posted to, named after the invoice number. The first copy is kept with it on Accounts Payable. Original file: ${fileName}`
    : invoiceToShipment
    ? `Saved to ${invoiceShipment?.jobNumber || "the shipment"}'s documents, named after the invoice number, and kept with the ${docWord.toLowerCase()} on Accounts Payable. Original file: ${fileName}`
    : destination === "customs"
    ? `Named after the MRN when one was read. Original file: ${fileName}`
    : masterDoc
    ? `${masterDoc.pages.length === 1 ? "Page" : "Pages"} ${masterDoc.pages.join(", ")} of ${masterDoc.sourceFileName}, named after the House B/L number.`
    : docNumberLabel
      ? `Named after the ${docNumberLabel.replace("BoL", "B/L")}. Original file: ${fileName}`
      : "No House B/L, Master B/L or Booking number was read, so the original name is kept.";
  // Each file of a Shipments read, named after its own document number unless the user renamed it.
  const shipmentDocViews = (destination === "shipment" && inputMode === "file" ? shipmentDocs : []).map((d) => {
    const label = documentNumber(d.fields).label;
    return {
      ...d,
      name: d.nameEdit ?? savedDocumentName(d.fields, d.file.name),
      type: d.typeEdit ?? suggestedDocumentType(d.fields, d.file.name),
      hint: label
        ? `Named after the ${label.replace("BoL", "B/L")}. Original file: ${d.file.name}`
        : `No House B/L, Master B/L or Booking number was read in ${d.file.name}, so its original name is kept.`,
    };
  });
  const editShipmentDoc = (uid: string, change: Partial<ShipmentDoc>) =>
    setShipmentDocs((prev) => prev.map((d) => (d.file.uid === uid ? { ...d, ...change } : d)));
  const docNameMissing =
    (!!docToSave && saveDocument && !docName.trim()) || shipmentDocViews.some((d) => d.save && !d.name.trim());

  // The houses of the pre-alert that had their shipment from an earlier reading.
  const madeBefore = madeAlreadyNumbers(masterExisting);
  const successTitle = (() => {
    if (destination === "masterjob") {
      if (masterCreatedJobs.length === 0 && mblFiled) return `Master B/L filed to ${currentMasterJob?.mczNumber ?? activeMcz}`;
      if (masterCreatedJobs.length === 0 && madeBefore.length > 0) return "No new shipments: this pre-alert's House B/Ls were created before";
      return `${masterCreatedJobs.length} shipment${masterCreatedJobs.length !== 1 ? "s" : ""} created`;
    }
    if (creditNote && splitDone) return `Credit note deducted from ${splitDone.written.join(", ")}`;
    if (splitDone?.masterJob) return `Invoice posted to ${invoiceMcz}'s costs`;
    if (invoiceToMaster && splitDone)
      return `Invoice split over ${splitDone.written.length} shipment${splitDone.written.length !== 1 ? "s" : ""} of ${invoiceMcz}`;
    if (destination === "invoicing") return `Invoice data written to ${committedJobNumber || "shipment"}`;
    if (destination === "booking" || destination === "customs") return shipmentWrittenTitle(shipmentWritten.fields, committedJobNumber, false);
    if (destination === "quote") return quoteReading.doneTitle;
    if (shipmentMode === "new") return `New shipment ${committedJobNumber} created`;
    // The B/L's figures that went to its Warehouse tab are not counted as written to the shipment (review of system-23).
    return shipmentWrittenTitle(shipmentWritten.fields, committedJobNumber, shipmentWritten.blDetails);
  })();
  // Where a post is booked on Finance → Accounts Payable (D6), and whether its PDF is kept there (D18).
  const payablesNote = (done: { supplierInvoiceId: string | null; docFiled: boolean }) =>
    done.supplierInvoiceId ? ` Booked on Accounts Payable${done.docFiled ? ", with its PDF" : ""}.` : "";
  // A master job is named only once it exists (picked, created or found): a new one has no number until
  // then (mock test run F3: "Master Job MCZ…" named one that was never made).
  const masterJobNamed = masterMode === "existing" || !!batchJob;
  // The server numbers a new one when it is created; its letters are its Load Type's, once that is filed.
  const masterJobShown = masterJobNamed ? activeMcz : `New master job, MCZ${newMczLetters([mblTicked["Load Type"] ? mblInfo?.["Load Type"] : ""])}…`;
  // Its Master B/L taken from the houses (none read): said on the summary, as it was not on a Master B/L page -
  // as kept when the master job was made with it or found by it (review of system-22).
  const housesMblLine = housesMblNote(batchJob?.housesMbl || housesBolFiled);
  // Everything ticked was on the record already, or does not show there (writeNotes says which).
  const nothingChanged =
    (destination === "customs" || destination === "booking" || (destination === "shipment" && shipmentMode === "existing")) && shipmentWritten.fields === 0 && !shipmentWritten.blDetails;
  const successSubtitle =
    destination === "masterjob"
      ? [
          masterCreatedJobs.length > 0
            ? `Under ${activeMcz}: ${masterCreatedJobs.join(", ")}` +
              (masterDocsSaved > 0 ? ` · ${masterDocsSaved} House B/L${masterDocsSaved !== 1 ? "s" : ""} saved to their shipments' documents` : "")
            : masterJobNamed
              ? `Master Job ${activeMcz}`
              : "",
          housesMblLine,
          mblContainersLeft,
          madeBefore.length > 0 ? `Created before, not created again: ${madeBefore.join(", ")}` : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : creditNote && splitDone
        ? `${splitDone.written.length > 1 ? "Each has a new buying row" : "It has a new buying row"} with the minus amount.${splitDone.docs > 0 ? ` The credit note is in the documents of ${splitDone.docs} shipment${splitDone.docs !== 1 ? "s" : ""}.` : ""}${payablesNote(splitDone)}`
      : destination === "invoicing" && splitDone
        ? [
            splitDone.masterJob && splitDone.masterJob.what,
            splitDone.masterJob?.toProcess && "The shipments get their parts once the split is processed.",
            splitDone.masterJob?.noShipments && "No shipment is linked yet, so the document was not kept; process the split once there is one.",
            splitDone.masterJob?.allCancelled && "It stays on the master job: all its shipments are cancelled.",
            splitDone.written.length > 0 && `Real cost posted to ${splitDone.written.join(", ")}.`,
            splitDone.docs > 0 && `The invoice is in the documents of ${splitDone.docs} shipment${splitDone.docs !== 1 ? "s" : ""}.`,
            payablesNote(splitDone).trim(),
          ]
            .filter(Boolean)
            .join(" ")
      : [
          nothingChanged ? "" : "The extracted data has been saved.",
          savedDocNames.length > 0
            ? `${savedDocNames.join(", ")} ${savedDocNames.length === 1 ? "is" : "are"} in the ${destination === "booking" ? "master job" : "shipment"}'s documents.`
            : "",
        ]
          .filter(Boolean)
          .join(" ");

  // ─── Input handling ──────────────────────────────────────────────
  const refuseFile = (reason: string) => setRefusedFiles((prev) => (prev.includes(reason) ? prev : [...prev, reason]));
  // With several files taken, the drop field leaves one of another kind out before beforeUpload sees it: named here.
  const nameUnreadableDrops = (e: DragEvent) => Array.from(e.dataTransfer.files, (f) => fileTypeProblem(f.name)).forEach((reason) => reason && refuseFile(reason));
  const beforeUpload = (file: File) => {
    // A file dropped can be of any kind. Each is read in a request of its own; a pre-alert's files go in one, whose
    // total is checked (MASTER_FILES_MAX_BYTES).
    const refused = fileTypeProblem(file.name) ?? pictureProblem(file) ?? (destination === "masterjob" ? null : readFileProblem(file));
    if (refused) {
      refuseFile(refused);
      return false;
    }
    if (destination === "masterjob" || destination === "shipment" || destination === "invoicing") {
      const setFiles = destination === "masterjob" ? setMasterFiles : destination === "invoicing" ? setInvoiceFiles : setShipmentFiles;
      fileToBase64(file)
        .then((base64) => {
          // The same file dropped twice is kept once.
          setFiles((prev) =>
            prev.some((f) => f.name === file.name && f.size === file.size)
              ? prev
              : [
                  ...prev,
                  { uid: `${file.name}-${file.size}-${file.lastModified}`, name: file.name, size: file.size, type: file.type, base64 },
                ],
          );
          setError(null);
        })
        .catch(() => setError(`Could not read ${file.name}.`));
      return false;
    }
    fileToBase64(file)
      .then((b64) => {
        setFileBase64(b64);
        setFileName(file.name);
        setFileMeta({ type: file.type, size: file.size });
        setError(null);
      })
      .catch(() => setError("Could not read the selected file."));
    return false;
  };

  // A pre-alert, a Shipments read and costs take several files; the other reads take one.
  const severalFiles = destination === "masterjob" || destination === "shipment" || destination === "invoicing";
  // The invoices still to read, in the order they were added; the one on screen is invoiceFileUid.
  const invoiceQueue = invoiceFiles.filter((f) => !invoiceFilesDone.has(f.uid));
  const invoiceAt = invoiceFiles.findIndex((f) => f.uid === invoiceFileUid);
  // A pasted text is no file of the queue: no file comes after it.
  const nextInvoice = inputMode === "file" ? invoiceQueue.find((f) => f.uid !== invoiceFileUid) : undefined;
  const masterFilesSize = masterFiles.reduce((sum, f) => sum + f.size, 0);
  const masterFilesTooLarge = masterFilesSize > MASTER_FILES_MAX_BYTES;

  // The same limit the API applies to pasted text (extractText.controller.ts).
  const textMaxLength = destination === "quote" ? 6000 : 1500;

  const canExtract = (() => {
    const textLength = textInput.trim().length;
    const hasInput = inputMode === "file" ? !!fileBase64 : textLength >= 10 && textLength <= textMaxLength;
    const hasInvoiceInput = inputMode === "file" ? invoiceQueue.length > 0 : hasInput;
    if (destination === "invoicing") return hasInvoiceInput && (invoiceToMaster ? !!invoiceMcz && (invoiceTicked.size > 0 || (masterAlone && !creditNote)) : !!invoiceTargetShipmentId);
    if (destination === "quote") return hasInput && quoteReading.ready;
    if (destination === "booking") return hasInput && (bookingMode === "new" || !!bookingMasterJob);
    if (destination === "customs") return hasInput && !!customsShipmentId;
    if (destination === "masterjob") return masterFiles.length > 0 && !masterFilesTooLarge && (masterMode === "new" || !!activeMcz);
    const hasShipmentInput = inputMode === "file" ? shipmentFiles.length > 0 : hasInput;
    return hasShipmentInput && (shipmentMode === "new" || !!targetShipmentId);
  })();

  // Nothing of an earlier pre-alert read stays: a new read starts without the earlier master job's
  // number, its Master B/L's details or House B/Ls, and a batch still on its way for it is dropped.
  const resetPipeline = () => {
    pipelineRun.current = { sessionId: "", batchIndex: 0 };
    setPipelineSessionId("");
    setPipelineStep("idle");
    setClassification({});
    setPapers([]);
    setPreparedFiles([]);
    setBatchJob(null);
    setHouseDocSaved(new Set());
    setMblRead(null);
    setMblSeals(null);
    setMblTicks({});
    setHousesFiled(null);
    setHousesReviewed({});
    setHouseChoice({});
    setLeftFoundJob(null);
    setSealsKept([]);
    setMblDoc(null);
    setSharedBolConfirmed("");
    setHousesMblTicked(true);
    setHousesBolFiled("");
    setPickedEmpty(false);
    setMblFiled(false);
    setMblChanged([]);
    setMblContainersLeft("");
    setSkippedFiles([]);
    setMissingHouses([]);
    setUnreadHouses([]);
    setMblNotes([]);
    setHouseNotes([]);
    setMblReadError(null);
    setHouseReads([]);
    setFirstHouses([]);
    setMasterIdx(0);
    setMasterFields([]);
    setMasterCreatedJobs([]);
    setMasterDocs([]);
    setMasterExisting([]);
    setMblMasterJob(null);
    setMasterDocsSaved(0);
    setHblBatchIndex(0);
    setHblTotalBatches(0);
    setHblLoading(false);
    setBatchError(null);
    setWaitingForBatch(false);
    madeEmpty.current = null;
  };

  // ─── Extraction ──────────────────────────────────────────────────
  // `invoiceFile`: the invoice of the queue to read; else the first one not done yet. `retryFailed`: a
  // Shipments read again for the files that failed, keeping what the others gave.
  const handleExtract = async ({ invoiceFile, retryFailed = false }: { invoiceFile?: UploadedFile; retryFailed?: boolean } = {}) => {
    setStep("extracting");
    setError(null);
    setNotes([]);
    setWriteNotes([]);
    beforeLostWrite.current = null;
    setRefusedFiles([]);
    // A new read starts from its own name and type, not ones edited for an earlier file.
    setSaveDocument(true);
    setDocNameEdit(null);
    setDocTypeEdit(null);
    setSavedDocNames([]);
    setMasterAnswer(null);
    setOntoChosen(null);
    setSplitDone(null);
    setHouseBolMatch(null);
    setNewJobForHouseBol("");
    setHouseBolUnchecked(null);
    // What was said to be right of an earlier document says nothing of this one.
    setSwitchedToCreditNote(false);
    setWholeAmountFor("");
    setConfirmedValues("");
    setAllowedRepeat("");
    setNewJobForBooking("");
    setSharedBolConfirmed("");
    try {
      if (destination === "shipment") {
        // Each file is read on its own, then all of them are merged into one review. A file that can't
        // be read leaves the others to review (each read is a paid call), and is named with a retry.
        const reads: { file?: UploadedFile; values: Record<string, string>; method: string; notes: string[] }[] = [];
        if (inputMode === "file") {
          const { reads: byFile, failed } = await readEachFile(
            shipmentFiles,
            async (file): Promise<ShipmentRead> => {
              const result = await api.extraction.extractDocument({ fileBase64: file.base64, fileName: file.name });
              return { values: normalizeExtracted(result.extracted), method: result.method, notes: readingNotes(result) };
            },
            retryFailed ? shipmentReads.current : undefined,
          );
          shipmentReads.current = byFile;
          if (byFile.size === 0) {
            throw new Error(failed.map((f) => `${f.file.name} could not be read: ${apiErrorMessage(f.error)}`).join(" "));
          }
          setShipmentReadFailures(failed);
          for (const file of shipmentFiles) {
            const read = byFile.get(file.uid);
            if (read) reads.push({ file, ...read });
          }
        } else {
          setShipmentReadFailures([]);
          const result = await api.extraction.extractText({ text: textInput.trim(), destination: "shipment" });
          reads.push({ values: normalizeExtracted(result.extracted), method: result.method, notes: readingNotes(result) });
        }
        const merged = mergeReads(reads.map((r) => ({ source: r.file?.name ?? "text", values: r.values })));
        // As it is now: a colleague may have changed it since it was picked.
        const target = shipmentMode === "existing" && targetShipment ? await shipmentNow(targetShipment) : undefined;
        if (target) setTargetShipment(target);
        // A new job's House B/L may be on a shipment already: it is shown on the review to approve or not. A lookup
        // that fails only says so here: Write asks again, and holds while it can't be asked (review of system-23).
        const houseBol = (merged.values[HOUSE_BOL] ?? "").trim();
        if (shipmentMode === "new" && asksHouseBol(houseBol, "")) {
          const found = await shipmentOfHouseBol(houseBol);
          if ("error" in found) toast.warning(`Could not check whether House B/L ${houseBol} is on a shipment already: ${found.error}`);
          else if (found.shipment) setHouseBolMatch({ houseBol, shipment: found.shipment });
        }
        const built = buildFields(merged.values, () => "").map((f) => {
          const choices = merged.choices[f.column];
          // Where the files disagree, nothing is written until the user picks or ticks a value.
          return choices ? { ...f, choices, approved: false } : f;
        });
        // Set beside the shipment's values; of its own House B/L, the B/L's Colli, weight and volume go to the
        // Warehouse, not set against the shipment's, so they stay ticked (shown as new: reviewedFields).
        setFields(target ? besideShipment(built, (label) => shipmentValueFor(target, label, merged.values), sameHouseBol(target.houseBolNumber, houseBol)) : built);
        setShipmentDocs(
          reads.flatMap((r) =>
            r.file ? [{ file: r.file, fields: recordToFields(r.values), save: true, nameEdit: null, typeEdit: null }] : [],
          ),
        );
        setNotes(reads.flatMap((r) => r.notes.map((note) => (r.file && reads.length > 1 ? `${r.file.name}: ${note}` : note))));
        setExtractionMethod([...new Set(reads.map((r) => r.method))].join(", "));
        setStep("review");
      } else if (destination === "invoicing") {
        // Nothing of the invoice read before stays on screen.
        setLinesPreview(null);
        setSplitError("");
        const file = inputMode === "file" ? (invoiceFile ?? invoiceQueue[0]) : undefined;
        // A pasted text is none of the files: the review then names no file of the queue.
        setInvoiceFileUid(file?.uid ?? "");
        if (file) {
          setFileBase64(file.base64);
          setFileName(file.name);
          setFileMeta({ type: file.type, size: file.size });
        }
        const result = file
          ? await api.extraction.extractInvoice({ fileBase64: file.base64, fileName: file.name }).catch((err: unknown) => {
              throw new Error(`${file.name} could not be read: ${apiErrorMessage(err)}`);
            })
          : await api.extraction.extractText({ text: textInput.trim(), destination: "invoicing" });
        const extracted = result.extracted as InvoiceExtracted;
        setNotes(readingNotes(result));
        setInvoiceData(invoiceCreditNote ? asCreditNote(extracted) : extracted);
        // The reader suggests a charge code; one the picker does not offer is not taken.
        const suggested = toChargeCode(extracted.service_type || "");
        setInvoiceCategory(chargeOptions().some((c) => c.value === suggested) ? suggested : "");
        // Each line's charge as suggested, and only one the picker offers.
        const readLines = (result.invoiceLines ?? []).map((l) => {
            const code = toChargeCode(l.serviceType);
            // A line's currency that is no code goes by the invoice's.
            return { bl: l.bl, item: l.item, amount: l.amount, currency: readCurrency(l.currency), category: chargeOptions().some((c) => c.value === code) ? code : "" };
          });
        setInvoiceLines(invoiceCreditNote ? creditLines(readLines) : readLines);
        setInvoiceLinesSkipped(!!result.invoiceLinesSkipped);
        // Picked for this invoice only: the next one's vendor may be another company.
        setInvoiceSupplierId(null);
        setStep("review");
      } else if (destination === "customs") {
        const result =
          inputMode === "file"
            ? await api.extraction.extractCustoms({ fileBase64, fileName })
            : await api.extraction.extractText({ text: textInput.trim(), destination: "customs" });
        if (Object.keys(result.extracted).length === 0) throw new Error("No customs data found in this document.");
        const target = customsShipment && (await shipmentNow(customsShipment));
        setCustomsShipment(target);
        setFields(
          // Only the MRN is ticked up front; everything else waits for the user to tick it.
          buildFields(result.extracted, (label) => (target ? customsValueFor(target, label) : "")).map((f) => ({ ...f, approved: f.column === "MRN Number" && !f.hasConflict })),
        );
        setNotes(readingNotes(result));
        setExtractionMethod(result.method);
        setStep("review");
      } else if (destination === "booking") {
        const result =
          inputMode === "file"
            ? await api.extraction.extractBooking({ fileBase64, fileName })
            : await api.extraction.extractText({ text: textInput.trim(), destination: "booking" });
        const normalized = withBookingEquipment(normalizeExtracted(result.extracted));
        // Freight Mode is derived for shipments; a booking leaves the master job's own.
        delete normalized["Freight Mode"];
        // Whether the booking, or its Master B/L, is on a master job is looked up among them as they are now.
        await queryClient.invalidateQueries({ queryKey: ["master-jobs"] });
        const target = bookingMasterJob && (await masterJobNow(bookingMasterJob));
        setFields(buildFields(normalized, (label) => bookingExistingValue(target, label)));
        setNotes(readingNotes(result));
        setExtractionMethod(result.method);
        setStep("review");
      } else if (destination === "quote") {
        await quoteReading.read(inputMode === "file" ? { fileBase64, fileName } : { text: textInput.trim() });
        setStep("review");
      } else {
        // masterjob — Phase 1: prepare + classify.
        resetPipeline();
        const prep = await api.extraction.pipelinePrepare({
          files: masterFiles.map((f) => ({ fileBase64: f.base64, fileName: f.name })),
        });
        pipelineRun.current = { sessionId: prep.sessionId, batchIndex: 0 };
        setPreparedFiles(prep.files);
        setSkippedFiles(prep.skippedFiles ?? []);
        setMissingHouses(prep.missingHouseBols ?? []);
        setPipelineSessionId(prep.sessionId);
        setClassification(prep.classification);
        setPapers(prep.papers ?? []);
        setHblCount(prep.hblCount);
        setPipelineStep("classified");
        setStep("review");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Extraction failed. Please try again.");
      setStep("upload");
    }
  };

  // The invoice on screen is done (posted, or skipped from its review): the next one is read for
  // the same shipment or master job, with the same split.
  const readNextInvoice = (file: UploadedFile) => {
    setInvoiceFilesDone((prev) => new Set(prev).add(invoiceFileUid));
    void handleExtract({ invoiceFile: file });
  };

  // ─── Field toggles ───────────────────────────────────────────────
  const toggleField = (i: number) =>
    setFields((prev) => prev.map((f, idx) => (idx === i ? { ...f, approved: !f.approved } : f)));
  // The review with one value changed, set beside the value on file again. The seals on file are the ones that differ
  // from those read for the same containers, so an edit of either is compared anew.
  const withValue = (prev: readonly ExtractedField[], i: number, value: string): ExtractedField[] => {
    const next = prev.map((f, idx) => (idx === i ? { ...f, extractedValue: value } : f));
    const values = Object.fromEntries(next.map((f) => [f.column, f.extractedValue]));
    const target = destination === "shipment" && shipmentMode === "existing" ? targetShipment : null;
    return next.map((f, idx) => {
      const seals = f.column === SEAL_LABEL && !!target;
      if (idx !== i && !seals) return f;
      const existingValue = seals ? shipmentValueFor(target, SEAL_LABEL, values) : f.existingValue;
      return { ...f, existingValue, hasConflict: conflictsWithFile(f.column, f.extractedValue, existingValue) };
    });
  };
  // A House B/L edited away from the shipment's own sets the B/L's figures against its values again (review of system-23).
  const editField = (i: number, value: string) => setFields((prev) => afterHouseBolEdit(prev, withValue(prev, i, value), targetHouseBol));
  // A value picked from the ones the files gave is meant to be written, so it is ticked.
  const pickField = (i: number, value: string) =>
    setFields((prev) => afterHouseBolEdit(prev, withValue(prev, i, value).map((f, idx) => (idx === i ? { ...f, approved: true } : f)), targetHouseBol));
  const setAll = (approved: boolean) => setFields((prev) => prev.map((f) => ({ ...f, approved })));

  // One write of the read at a time: its button shows it is working, and a second click while it runs
  // does nothing, so a slow write never creates the shipment twice.
  const [writing, setWriting] = useState(false);
  const whileWriting = (write: () => Promise<unknown>) => async () => {
    if (writing) return;
    setWriting(true);
    try {
      await write();
    } finally {
      setWriting(false);
    }
  };

  // ─── House B/L on a shipment already ("Create new shipment") ────
  // Shown only while the review holds the House B/L it was found for (or could not be checked for): one edited
  // to another is asked again on Write (review of system-23).
  const houseBolMatchShown = destination === "shipment" && shipmentMode === "new" && matchStillShown(houseBolMatch, fields) ? houseBolMatch : null;
  const houseBolUncheckedShown = destination === "shipment" && shipmentMode === "new" && matchStillShown(houseBolUnchecked, fields) ? houseBolUnchecked : null;
  // Approved: the read is written into that shipment, as "Add to existing shipment", each field set beside
  // the shipment's value (one that differs is unticked to be looked at).
  const approveHouseBolMatch = () => {
    const match = houseBolMatchShown;
    if (!match) return;
    const values = Object.fromEntries(fields.map((f) => [f.column, f.extractedValue]));
    setShipmentMode("existing");
    setTargetShipment(match.shipment);
    // Its House B/L is the one read: the B/L's Colli, weight and volume go to its Warehouse as its Bill Of Lading
    // Details, ticked as the user left them (review of system-23).
    setFields((prev) => besideShipment(prev, (label) => shipmentValueFor(match.shipment, label, values), sameHouseBol(match.shipment.houseBolNumber, match.houseBol)));
    setHouseBolMatch(null);
  };
  // Not that shipment: a new job is created with the House B/L the card was for, and it is not asked about again.
  const createNewJobAnyway = () => {
    if (houseBolMatchShown) setNewJobForHouseBol(houseBolMatchShown.houseBol);
    setHouseBolMatch(null);
  };
  // Not checked (the server could not be asked): a new job is created anyway, the House B/L not asked about again.
  const createNewJobUnchecked = () => {
    if (houseBolUncheckedShown) setNewJobForHouseBol(houseBolUncheckedShown.houseBol);
    setHouseBolUnchecked(null);
  };
  // Written into the shipment whose own House B/L was read (owner's answer 22 Nov): it keeps its Colli, Total
  // Weight and Total Volume, and the B/L's are its Bill Of Lading Details in the Warehouse tab.
  const blOfTarget = !!targetShipment && sameHouseBol(targetHouseBol, houseBolOf(fields));

  // The B/L's figures as the shipment's Bill Of Lading Details in its Warehouse tab (owner's answer 22 Nov), beside
  // the warehouse's remeasured figures, never one of them: a B/L read again replaces the figures it gives, one it
  // does not give is kept from the same B/L read before (review of system-23). Said, never failing the write: the
  // shipment's fields are written already. Whether they were written.
  const writeBlDetails = async (shipmentId: string, jobNumber: string, approved: Record<string, string>, fieldsWritten: boolean): Promise<BlDetailsWrite> => {
    if (!BL_FIGURES.some((label) => approved[label])) return "none";
    const houseBol = houseBolOf(fields);
    if (!blFigures(approved)) {
      toast.warning(`The House B/L gives no Colli, weight or volume: nothing was written to ${jobNumber}'s Warehouse tab.`);
      return "none";
    }
    try {
      const { shipment: current } = await api.shipments.shipmentGet(shipmentId);
      const savedText = current.houseBlFigures;
      const figures = blFiguresOver(approved, readHouseBlFigures(savedText, houseBol), houseBol);
      const value = JSON.stringify({ houseBol, ...figures, readAt: new Date().toISOString() });
      await writeOrReadAgain(
        { what: "the House B/L's Colli, weight and volume", on: `${jobNumber}'s Warehouse tab` },
        {
          write: async () => {
            await api.shipments.shipmentHouseBlFiguresSet(shipmentId, { value, expected: savedText });
            return value;
          },
          read: async () => (await api.shipments.shipmentGet(shipmentId)).shipment.houseBlFigures,
          landed: (now) => now === value,
        },
      );
      queryClient.invalidateQueries({ queryKey: ["shipments"] });
      toast.success(`The House B/L's Colli, weight and volume are ${jobNumber}'s Bill Of Lading Details in its Warehouse tab.`);
      return "written";
    } catch (err) {
      if (err instanceof WriteUnclearError) {
        toast.warning(`${err.message} ${fieldsWritten ? "The other fields were written." : "The document was not saved to it. Write again."}`);
        return "refused";
      }
      if (!fieldsWritten) {
        toast.error(`Nothing was written to ${jobNumber}, and the document was not saved to it: ${apiErrorMessage(err)}`);
        return "refused";
      }
      toast.warning(`The fields were written, but the House B/L's Colli, weight and volume could not be put in ${jobNumber}'s Warehouse tab: ${apiErrorMessage(err)}`);
      return "refused";
    }
  };

  // Someone changed the record since the review was shown: the review takes its values as they are now, and nothing is written.
  const heldAsChanged = (existingNow: (label: string) => string): boolean => {
    const answer = changedSinceReview(fields, existingNow);
    if (!answer) return false;
    setFields(answer.fields);
    toast.warning(`Nothing was written: ${answer.changed.join(", ")} changed meanwhile. The review shows the value on file now; tick the fields to write and write again.`);
    return true;
  };

  // Writes the approved `values` to a shipment and gives it as it is after. With the answer lost it is read again: it
  // goes on with what is there, and never says that nothing was written when nobody knows.
  const writeToShipment = async (target: ShipmentItem, data: controllers.ShipmentUpdateRequest, values: Record<string, string>, shownOn: (shipment: ShipmentItem, label: string) => string) => {
    try {
      const now = await writeOrReadAgain(
        { what: "the fields", on: target.jobNumber },
        {
          write: async () => (await updateShipment({ id: target.id, data: { ...data, ...listsSeen(data, target), expected: valuesSeen(data, target), fromReading: true } })).shipment,
          read: async () => (await api.shipments.shipmentGet(target.id)).shipment,
          landed: (read) => showsWrite(values, (label) => shownOn(target, label), (label) => shownOn(read, label)),
        },
      );
      const before = beforeLostWrite.current?.id === target.id ? beforeLostWrite.current : target;
      beforeLostWrite.current = null;
      return { now, before };
    } catch (err) {
      if (err instanceof WriteUnclearError && beforeLostWrite.current?.id !== target.id) beforeLostWrite.current = target;
      throw err;
    }
  };

  // Its Handled By changed since the review was shown and this person may no longer change its details: the review leaves them out now.
  const heldAsClosed = (target: ShipmentItem, approved: Record<string, string>): boolean => {
    if (detailsClosed || canChangeShipmentDetails(user, target) || !Object.keys(approved).some(isDetailLabel)) return false;
    toast.warning(`Nothing was written: ${target.jobNumber}'s Handled By changed meanwhile. The review shows what you can write; write again.`);
    return true;
  };

  // A new shipment with everything approved, for one create. `rows`: the review, whose numbers pair the seals, ticked or not.
  const newShipmentOf = async (rows: readonly ExtractedField[], approved: Record<string, string>, modeWhenUnread: string): Promise<controllers.ShipmentCreateRequest> => {
    let data = await withPartyLinks(toShipmentUpdate(approved), async (): Promise<ShipmentItem | undefined> => undefined, keptPartyDetails);
    const containers = containersAfterReading([], {
      numbers: rows.find((f) => f.column === "Container Number")?.extractedValue,
      addNumbers: !!approved["Container Number"],
      seals: approved[SEAL_LABEL],
    });
    if ((approved["Container Number"] || approved[SEAL_LABEL]) && containers.length > 0) data.containers = containers;
    data = withContainerType(data, approved);
    data = withCargoLine(data, approved);
    data = withPackageType(data, approved["Type Of Packages"]);
    // A new shipment has no link to take off: one that is null is simply not sent.
    const sent = Object.fromEntries(Object.entries(data).filter(([, value]) => value !== null)) as Partial<controllers.ShipmentCreateRequest>;
    return { ...baseCreatePayload(user?.email, approved["Freight Mode"] ?? modeWhenUnread), ...sent, fromReading: true };
  };

  // ─── Commit: shipment ────────────────────────────────────────────
  const commitShipment = async () => {
    const approved = review.values;
    if (Object.keys(approved).length === 0) return toast.warning("No fields approved.");
    if (reviewHolds) return;
    if (docNameMissing) return toast.warning("Enter a file name for the document, or untick saving it.");
    // Containers ticked are added, seals ticked go on their containers (the numbers read pair them, ticked or not).
    const containersFrom = (existing: interfaces.ContainerLine[]) =>
      containersAfterReading(existing, {
        numbers: fields.find((f) => f.column === "Container Number")?.extractedValue,
        addNumbers: !!approved["Container Number"],
        seals: approved[SEAL_LABEL],
      });
    const containersRead = !!(approved["Container Number"] || approved[SEAL_LABEL]);
    let shipmentId = targetShipmentId;
    let jobNumber = "";
    // The approved figures of the House B/L read, put in the shipment's Warehouse once the fields are written:
    // of its own House B/L, of a new job's, or of one the read gives it (blDetailsOf; review of system-23).
    let blFor: Record<string, string> | null = null;
    // The fields written onto the shipment itself, for the success line.
    let onShipment = 0;
    let written = 0;
    let said: string[] = [];
    try {
      if (shipmentMode === "existing") {
        // Read as it is now: its containers and cargo lines are sent back whole, so a copy from
        // before would drop the rows added since.
        const { shipment: target } = await api.shipments.shipmentGet(targetShipmentId);
        const values = Object.fromEntries(fields.map((f) => [f.column, f.extractedValue]));
        const seen = targetShipment ?? target;
        const shown = (label: string) => fields.find((f) => f.column === label)?.existingValue ?? "";
        // The seals on file are shown against the ones read, so an edited reading is no change on file.
        const valueNow = (label: string) =>
          label === SEAL_LABEL && shipmentValueFor(target, label, values) === shipmentValueFor(seen, label, values) ? shown(label) : shipmentValueFor(target, label, values);
        if (heldAsChanged(valueNow) || heldAsClosed(target, approved)) return setTargetShipment(target);
        // The shipment's own House B/L, as the review holds it now: its Colli, Total Weight and Total Volume stay;
        // the B/L's go to the Warehouse.
        const bl = blDetailsOf(target.houseBolNumber, houseBolOf(fields), approved);
        if (bl.details) blFor = approved;
        const forShipment = bl.offShipment ? withoutBlFigures(approved) : approved;
        onShipment = Object.keys(forShipment).length;
        let data = toShipmentUpdate(forShipment);
        data = await withPartyLinks(data, async () => target, keptPartyDetails);
        // Extracted containers join the shipment's existing rows (never replace).
        const after = containersRead ? containersFrom(target.containers ?? []) : [];
        if (after.length > 0) data.containers = after;
        // An approved package type goes onto all of the shipment's containers and cargo lines.
        if (forShipment["Type Of Packages"] && !data.containers?.length && target.containers?.length) {
          data.containers = target.containers;
        }
        data = withContainerType(data, forShipment);
        data = withCargoLine(data, forShipment, target.cargoItems ?? []);
        data = withPackageType(data, forShipment["Type Of Packages"], target.cargoItems ?? []);
        // The job number as the write left it: its letters follow a Load Type the read wrote. Only the B/L's
        // figures ticked: nothing goes onto the shipment itself.
        const { now, before } =
          Object.keys(data).length > 0 ? await writeToShipment(target, data, forShipment, (shipment, label) => shipmentValueFor(shipment, label, values)) : { now: target, before: target };
        jobNumber = now.jobNumber;
        const outcome = writeOutcome(
          forShipment,
          (label) => shipmentValueFor(before, label, values),
          (label) => shipmentValueFor(now, label, values),
          { before: before.containers ?? [], after: now.containers ?? [], numbersRead: values["Container Number"] },
        );
        written = outcome.written.length;
        said = [...outcome.notes, ...partyFilled(before, now)];
      } else {
        // Asked again as the review has it now (edited, or a shipment made since the read): a House B/L on a
        // shipment is shown to approve or not, and no new job is created until the user answers. One that could
        // not be asked holds the write too, said with a "Create new job anyway" (review of system-23): a second
        // shipment with the same House B/L is never made behind a "could not check".
        const houseBol = houseBolOf(fields);
        const asked = asksHouseBol(houseBol, newJobForHouseBol);
        if (asked) {
          const answer = houseBolOnWrite(houseBol, await shipmentOfHouseBol(houseBol));
          setHouseBolUnchecked(answer.kind === "hold" ? { houseBol, error: answer.error } : null);
          if (answer.kind === "match") {
            setHouseBolMatch(answer.match);
            return toast.warning(`House B/L ${houseBol} is on ${answer.match.shipment.jobNumber} already. Approve that shipment or create a new job.`);
          }
          if (answer.kind === "hold") return toast.error(`Nothing was written: could not check whether House B/L ${houseBol} is on a shipment already.`);
        }
        // Created with everything read in one write: a refused value leaves no half-made shipment behind. Named by its
        // House B/L, the server refuses a second shipment of it (409), also for two people at once.
        const request = { ...(await newShipmentOf(fields, approved, "")), fromHouseBol: (asked && approved["House BoL Number"]) || undefined };
        const { shipment: created } = await createOrSay(() => createShipment(request), "the shipment", LOOK_FOR_SHIPMENT);
        shipmentId = created.id;
        jobNumber = created.jobNumber;
        // The new job's House B/L is the one read: its figures are on the job and its Bill Of Lading Details too.
        if (blDetailsOf(undefined, houseBol, approved).details) blFor = approved;
        onShipment = Object.keys(approved).length;
        written = onShipment;
        said = partyFilled(null, created);
      }
      setCommittedJobNumber(jobNumber);
      const blDetails = blFor ? await writeBlDetails(shipmentId, jobNumber, blFor, onShipment > 0) : "none";
      // The only thing to write was refused (a colleague's shipment): its document is not saved there either.
      if (blDetails === "refused" && onShipment === 0) return;
      setShipmentWritten({ fields: written, blDetails: blDetails === "written" });
      setWriteNotes(said);
    } catch (err) {
      if (err instanceof WriteUnclearError) {
        queryClient.invalidateQueries({ queryKey: ["shipments"] });
        return toast.warning(shipmentMode === "new" ? err.message : `${err.message} No document was saved to it. Write again.`);
      }
      return toast.error(
        shipmentMode === "new" ? `The shipment was not created: ${apiErrorMessage(err)}` : `Nothing was written to the shipment, and no document was saved to it: ${apiErrorMessage(err)}`,
      );
    }
    const saved: string[] = [];
    for (const d of shipmentDocViews) {
      if (!d.save) continue;
      const doc = { base64: d.file.base64, type: d.file.type, size: d.file.size, name: d.name.trim(), documentType: d.type };
      if (await saveReadDocument(shipmentId, jobNumber, doc)) saved.push(doc.name);
    }
    setSavedDocNames(saved);
    setStep("committed");
  };

  // Saves a read file to the shipment's documents: by default the one shown on Review, when the
  // user left it ticked. The shipment's customs status follows its documents as for any other
  // upload. A failure doesn't undo the fields already written. The saved attachment's id, null when none was saved.
  const saveReadDocument = async (
    shipmentId: string,
    jobNumber: string,
    doc = docToSave && saveDocument ? { ...docToSave, name: docName.trim(), documentType: docType } : null,
    fieldsWritten = true,
  ): Promise<string | null> => {
    if (!doc) return null;
    const name = doc.name;
    try {
      const { document: attachment, already } = await fileOnce(doc, {
        list: async () => (await api.shipments.attachmentList(shipmentId)).attachments,
        create: async () =>
          (
            await api.shipments.attachmentCreate(shipmentId, {
              fileName: name,
              fileSize: doc.size,
              fileType: doc.type || "application/octet-stream",
              contentBase64: doc.base64,
              documentType: doc.documentType,
            })
          ).attachment,
      });
      if (already) setWriteNotes((prev) => [...prev, filedAlreadyNote(name, jobNumber || "the shipment")]);
      queryClient.invalidateQueries({ queryKey: ["shipments"] });
      queryClient.invalidateQueries({ queryKey: shipmentAttachmentsKey(shipmentId) });
      return attachment.id;
    } catch (err) {
      if (err instanceof WriteUnclearError) {
        toast.warning(`${name}: ${err.message}. Look at ${jobNumber || "the shipment"}'s Documents tab before adding it again.`);
        return null;
      }
      toast.error(`${fieldsWritten ? "The fields were written, but " : ""}${name} could not be saved to ${jobNumber || "the shipment"}: ${apiErrorMessage(err)}. Add it on its Documents tab.`);
      return null;
    }
  };

  // A read file, saved to its master job's documents: by default the booking confirmation, when the user left it
  // ticked. A failure doesn't undo the fields written.
  const saveToMasterJob = async (
    masterJobId: string,
    mczNumber: string,
    doc = docToSave && saveDocument ? { ...docToSave, name: docName.trim(), documentType: docType } : null,
  ): Promise<boolean> => {
    if (!doc) return false;
    const name = doc.name;
    try {
      const { already } = await fileOnce(doc, {
        list: async () => (await api.shipments.masterJobDocumentList(masterJobId)).documents,
        create: async () =>
          (
            await api.shipments.masterJobDocumentCreate(masterJobId, {
              fileName: name,
              fileType: doc.type || "application/octet-stream",
              contentBase64: doc.base64,
              documentType: doc.documentType,
            })
          ).document,
      });
      if (already) setWriteNotes((prev) => [...prev, filedAlreadyNote(name, mczNumber)]);
      queryClient.invalidateQueries({ queryKey: masterJobDocumentsKey(masterJobId) });
      refreshHousesPapers();
      return true;
    } catch (err) {
      if (err instanceof WriteUnclearError) {
        toast.warning(`${name}: ${err.message}. Look at ${mczNumber}'s Documents tab before adding it again.`);
        return false;
      }
      toast.error(`The fields were written, but ${name} could not be saved to ${mczNumber}: ${apiErrorMessage(err)}. Add it on its Documents tab.`);
      return false;
    }
  };

  // The read PDF, saved to a shipment's documents, is kept with the invoice's Accounts Payable record too (D18),
  // so it opens from its row. The invoice stays booked when this fails: only said. True when it is kept.
  const keepWithInvoice = async (supplierInvoiceId: string, saved: { shipmentId: string; attachmentId: string }): Promise<boolean> => {
    const name = docName.trim();
    try {
      await api.invoicing.supplierInvoiceDocument(supplierInvoiceId, { ...saved, name });
      queryClient.invalidateQueries({ queryKey: supplierInvoiceKeys.all });
      return true;
    } catch (err) {
      toast.warning(
        `The ${docWord.toLowerCase()} is booked, but ${name} could not be kept with it on Accounts Payable (${apiErrorMessage(err)}). It is in ${jobOf(saved.shipmentId)}'s documents.`,
      );
      return false;
    }
  };

  // While the user reviews an invoice for the whole master job: the cost line it goes onto, each shipment's part and the
  // real cost it already has under the charge (asked of the server without writing anything).
  useEffect(() => {
    if (step !== "review" || !invoiceToMaster || postsLines || !masterReady || !masterAsk) {
      setMasterAnswer(null);
      return;
    }
    let cancelled = false;
    setSplitError("");
    api.invoicing
      .invoicingMasterJobInvoicePost(masterAsk.masterJobId, { ...masterAsk.invoice, dryRun: true })
      .then((result) => !cancelled && setMasterAnswer({ to: masterAsk, result }))
      .catch((err) => {
        if (cancelled) return;
        setMasterAnswer(null);
        setSplitError(apiErrorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [step, invoiceToMaster, postsLines, masterReady, masterAsk, refusedPosts]);

  // What each shipment gets from the lines (asked of the server without writing anything). Asked before a
  // supplier is picked too (without requireSupplier), so the review shows it; the post itself requires one.
  useEffect(() => {
    if (step !== "review" || !postsLines || !linesReady || !linesRequest) {
      setLinesPreview(null);
      // Lines waiting to be corrected aren't asked about: the server's answer to earlier ones no longer holds.
      if (postsLines) setSplitError("");
      return;
    }
    let cancelled = false;
    setLinesPreview(null);
    setSplitError("");
    api.invoicing
      .invoicingPostInvoiceLines({ ...linesRequest, dryRun: true })
      .then(({ rows }) => !cancelled && setLinesPreview(rows))
      .catch((err) => !cancelled && setSplitError(apiErrorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [step, postsLines, linesReady, linesRequest, refusedPosts]);

  // The job number of a shipment a credit note or sorted invoice goes to.
  const jobOf = (id: string) =>
    blShipments.find((s) => s.shipmentId === id)?.jobNumber ??
    (invoiceShipment?.id === id ? invoiceShipment.jobNumber : undefined) ??
    shipments.find((s) => s.id === id)?.jobNumber ??
    id;

  // ─── Commit: invoice sorted by its B/Ls, or a credit note ────────
  const commitInvoiceLines = async () => {
    if (!linesRequest || !linesReady || splitSaving) return;
    if (docNameMissing) return toast.warning("Enter a file name for the document, or untick saving it.");
    setSplitSaving(true);
    try {
      // A new invoice is booked for a supplier of the Customer Database: the server refuses it without one (D13).
      const { rows, supplierInvoiceId } = await api.invoicing.invoicingPostInvoiceLines({ ...linesRequest, allowRepeat, requireSupplier: true });
      const posted = [...new Set(rows.map((r) => r.shipmentId))];
      // Booked on Accounts Payable as Received (D6): its list, the bell and Billing approvals follow, and what is
      // worked out from the jobs' costs elsewhere, as after any other change of these lines.
      refreshSupplierLinesWritten(queryClient, posted);
      if (invoiceToShipment) setCommittedJobNumber(jobOf(invoiceTargetShipmentId));
      // The invoice goes to the documents of each shipment it was posted to, and the first copy is kept with
      // its Accounts Payable record (D18).
      let docs = 0;
      let first: { shipmentId: string; attachmentId: string } | null = null;
      for (const id of posted) {
        const attachmentId = await saveReadDocument(id, jobOf(id));
        if (!attachmentId) continue;
        docs += 1;
        first ??= { shipmentId: id, attachmentId };
      }
      const docFiled = !!supplierInvoiceId && !!first && (await keepWithInvoice(supplierInvoiceId, first));
      setSplitDone({ written: posted.map(jobOf), docs, supplierInvoiceId, docFiled });
      setStep("committed");
    } catch (err) {
      toast.error(`Failed to post the ${docWord.toLowerCase()}: ${apiErrorMessage(err)}`);
      setRefusedPosts((n) => n + 1);
    } finally {
      setSplitSaving(false);
    }
  };

  // ─── Commit: invoice for a whole master job ──────────────────────
  const commitMasterInvoice = async () => {
    if (!masterAsk || !masterAnswered || !masterResult || masterResult.choose || splitSaving) return;
    if (docNameMissing) return toast.warning("Enter a file name for the document, or untick saving it.");
    setSplitSaving(true);
    try {
      const { masterJobId, invoice } = masterAsk;
      // Onto the line the review shows: one changed meanwhile is refused, never another one taken. Refused without a
      // supplier too, as a post line by line is (D13); the dry run asks without requireSupplier.
      const { supplierInvoiceId, parts } = await api.invoicing.invoicingMasterJobInvoicePost(masterJobId, {
        ...invoice,
        ontoLineId: masterResult.ontoLineId ?? NEW_LINE,
        allowRepeat,
        requireSupplier: true,
      });
      // Booked on Accounts Payable as Received (D6), as a post line by line is.
      void queryClient.invalidateQueries({ queryKey: masterJobCostsKey(masterJobId) });
      refreshAfterMasterJobCosts(queryClient);
      // The invoice goes to the documents of each shipment ticked (of them all, when they are all cancelled and none can be),
      // and the first copy is kept with its Accounts Payable record (D18).
      let docs = 0;
      let first: { shipmentId: string; attachmentId: string } | null = null;
      for (const shipmentId of masterCancelled ? invoiceRows.map((r) => r.shipmentId) : masterTicked) {
        const attachmentId = await saveReadDocument(shipmentId, jobOf(shipmentId));
        if (!attachmentId) continue;
        docs += 1;
        first ??= { shipmentId, attachmentId };
      }
      const docFiled = !!supplierInvoiceId && !!first && (await keepWithInvoice(supplierInvoiceId, first));
      setSplitDone({
        written: [],
        docs,
        supplierInvoiceId,
        docFiled,
        masterJob: {
          id: masterJobId,
          what: `The real cost ${money(Number(invoice.total))} ${invoice.currency} is on ${masterResult.ontoLineId ? "its" : "a new"} ${chargeLabel(invoice.category)} line.`,
          toProcess: waitsForSplit(parts),
          noShipments: masterEmpty,
          allCancelled: masterCancelled,
        },
      });
      setStep("committed");
    } catch (err) {
      toast.error(`Failed to post the invoice: ${apiErrorMessage(err)}`);
      setRefusedPosts((n) => n + 1);
    } finally {
      setSplitSaving(false);
    }
  };

  // ─── Commit: customs ─────────────────────────────────────────────
  const commitCustoms = async () => {
    const approved = review.values;
    if (Object.keys(approved).length === 0) return toast.warning("No fields approved.");
    if (reviewHolds) return;
    if (docNameMissing) return toast.warning("Enter a file name for the document, or untick saving it.");
    try {
      // Read as it is now: its containers are sent back whole, so a copy from before would drop the rows added since.
      const { shipment: target } = await api.shipments.shipmentGet(customsShipmentId);
      if (heldAsChanged((label) => customsValueFor(target, label)) || heldAsClosed(target, approved)) return setCustomsShipment(target);
      const data = await withPartyLinks(toShipmentUpdate(approved), async () => target, keptPartyDetails);
      if (approved["MRN Number"]) data.mrn = approved["MRN Number"];
      // Add only the containers the shipment doesn't have yet (never replace).
      const existing = target.containers ?? [];
      const known = new Set(existing.map((c) => c.containerNumber));
      const added = containerRowsFromNumbers(
        parseContainerNumbers(approved["Container Number"]).filter((n) => !known.has(n)),
      );
      if (added.length > 0) data.containers = [...existing, ...added];
      const { now, before } = await writeToShipment(target, data, approved, customsValueFor);
      const outcome = writeOutcome(
        approved,
        (label) => customsValueFor(before, label),
        (label) => customsValueFor(now, label),
        { before: before.containers ?? [], after: now.containers ?? [] },
      );
      setShipmentWritten({ fields: outcome.written.length, blDetails: false });
      setWriteNotes([...outcome.notes, ...partyFilled(before, now), ...(now.customsProcedure?.trim() && now.customsOffice?.trim() ? [] : [customsNotRead(now)])]);
      setCommittedJobNumber(target.jobNumber);
      setSavedDocNames((await saveReadDocument(customsShipmentId, target.jobNumber)) ? [docName.trim()] : []);
      setStep("committed");
    } catch (err) {
      if (err instanceof WriteUnclearError) return toast.warning(`${err.message} The document was not saved to it. Write again.`);
      toast.error(`Nothing was written to the shipment, and the document was not saved to it: ${apiErrorMessage(err)}`);
    }
  };

  // The server names another master job with this Master B/L the page did not know of: asked here, while the save waits.
  const [askSharedBol, setAskSharedBol] = useState<{ masterBol: string; on: string; target: string; answer: (yes: boolean) => void } | null>(null);
  // Saves to a master job; `confirmed`: the user ticked that another one has its Master B/L. Refused as such all the
  // same (a colleague's, meanwhile), it is asked now and saved again; a "no" leaves the refusal to the caller.
  const saveAskingBol = async <T,>({ masterBol, target, confirmed }: { masterBol: string; target: string; confirmed: boolean }, save: (confirm: { confirmDuplicateMasterBol?: true }) => Promise<T>): Promise<T> => {
    try {
      return await save(confirmed ? { confirmDuplicateMasterBol: true } : {});
    } catch (err) {
      const on = masterBolAlsoOn(err);
      if (!on) throw err;
      const yes = await new Promise<boolean>((answer) => setAskSharedBol({ masterBol, on, target, answer }));
      setAskSharedBol(null);
      if (!yes) throw err;
      setSharedBolConfirmed(bolKey(masterBol));
      return save({ confirmDuplicateMasterBol: true });
    }
  };

  // ─── Commit: booking confirmation ────────────────────────────────
  // The booking's own master job: the read is reviewed beside its values, as "Add to existing".
  const takeBookingJob = (mczNumber: string) => {
    const job = masterJobs.find((m) => m.mczNumber === mczNumber);
    if (!job) return;
    setBookingMode("existing");
    setBookingMcz(job.mczNumber);
    setFields((prev) => besideShipment(prev, (label) => bookingExistingValue(job, label)));
  };
  const handleCommitBooking = async () => {
    if (bookingSaving) return;
    const approved = review.values;
    if (Object.keys(approved).length === 0) return toast.warning("No fields approved.");
    // Checked before anything is created, so a bad date never leaves an empty master job behind.
    if (reviewHolds || bookingHolds) return;
    if (docNameMissing) return toast.warning("Enter a file name for the document, or untick saving it.");
    // Deleted meanwhile: never a new one in its place (MJ31-3451).
    if (bookingMode === "existing" && !bookingMasterJob) return toast.warning(`Master job ${bookingMcz} was not found. Go back and choose another master job.`);
    setBookingSaving(true);
    try {
      // Asked again: another person may have made the booking's master job while this one was reviewed.
      if (bolKey(bookingRead) && newJobForBooking !== bolKey(bookingRead)) {
        const on = masterJobsWithBooking((await api.shipments.masterJobList()).data, bookingRead);
        if (on.length > 0) return toast.warning(`Nothing was written: booking ${bookingRead} is on ${on.map((m) => m.mczNumber).join(", ")} already. Choose where it belongs.`);
      }
      const data = { ...bookingToMasterJobUpdate(approved), fromReading: true };
      let target: MasterJobItem;
      let before: MasterJobItem | undefined;
      if (bookingMasterJob) {
        const { masterJob: now } = await api.shipments.masterJobGet(bookingMasterJob.id);
        if (heldAsChanged((label) => bookingExistingValue(now, label))) return;
        before = now;
        // The master job saves its details onto its shipments too (masterJobSync).
        target = await saveAskingBol({ masterBol: data.masterBolNumber ?? "", target: now.mczNumber, confirmed: bookingBolOn.length > 0 }, (confirm) =>
          writeOrReadAgain(
            { what: "the fields", on: now.mczNumber },
            {
              write: async () => (await updateMasterJob.mutateAsync({ id: now.id, data: { ...data, ...confirm, expected: valuesSeen(data, now) } })).masterJob,
              read: async () => (await api.shipments.masterJobGet(now.id)).masterJob,
              landed: (read) => showsWrite(approved, (label) => bookingExistingValue(now, label), (label) => bookingExistingValue(read, label)),
            },
          ),
        );
      } else {
        // Made with everything read in one write, so a refused value leaves no empty master job behind.
        const made = await createOrSay(() => createMasterJob.mutateAsync(data), "the master job", "Look for it in Master Jobs before writing again.");
        target = made.masterJob;
        if (made.reused) {
          // Its Master B/L has a master job already: that one is reviewed, beside the values it has.
          setBookingMode("existing");
          setBookingMcz(target.mczNumber);
          setFields((prev) => besideShipment(prev, (label) => bookingExistingValue(target, label)));
          return toast.warning(`Nothing was written: Master B/L ${target.masterBolNumber} is on ${target.mczNumber} already. The review shows the values it has; tick the fields to write and write again.`);
        }
      }
      const mczNumber = target.mczNumber;
      const outcome = writeOutcome(
        approved,
        (label) => bookingExistingValue(before, label),
        (label) => bookingExistingValue(target, label),
      );
      setShipmentWritten({ fields: outcome.written.length, blDetails: false });
      setWriteNotes(outcome.notes);
      setCommittedJobNumber(mczNumber);
      setSavedDocNames((await saveToMasterJob(target.id, mczNumber)) ? [docName.trim()] : []);
      setStep("committed");
    } catch (err) {
      if (err instanceof WriteUnclearError) return toast.warning(`${err.message} The document was not saved.`);
      toast.error(`The booking was not written, and its document was not saved: ${apiErrorMessage(err)}`);
    } finally {
      // Written or not, or nobody knows: the lists show the master jobs, and their shipments, as they are.
      refreshMasterJobs();
      queryClient.invalidateQueries({ queryKey: ["shipments"] });
      setBookingSaving(false);
    }
  };

  // ─── Master job pipeline ─────────────────────────────────────────
  // Each shipment of a pre-alert starts from its own document name and type.
  const loadMasterFields = (record: Record<string, string> | undefined) => {
    setMasterFields(record ? recordToFields(record) : []);
    setConfirmedValues("");
    setSaveDocument(true);
    setDocNameEdit(null);
    setDocTypeEdit(null);
  };

  // A batch's House B/L documents, one per shipment (none from a server that sends none).
  const batchDocs = (res: interfaces.ExtractHblResult) => (res.shipments ?? []).map((_, i) => res.documents?.[i] ?? null);

  const batchNotes = (res: interfaces.ExtractHblResult) =>
    (res.shipments ?? []).map((extracted, i) => readingNotes({ extracted, warnings: res.notes?.[i]?.warnings }));

  // `withoutMbl`: the user goes on to the House B/Ls after the Master B/L could not be read.
  const startMasterExtraction = async (withoutMbl = false) => {
    const sessionId = pipelineSessionId;
    setPipelineStep("extracting");
    setError(null);
    setMblReadError(null);
    try {
      // The server answers null for a pre-alert whose Master B/L pages hold none of its fields; a read that
      // failed (an answer cut off or unreadable too) is said, with a retry, instead of going on as if there
      // were none (each read is a paid AI call, kept by the server for the session, so a retry reads only
      // what has not been read).
      let info: Record<string, string> | null = null;
      let mblJob: MadeAlready | null = null;
      let mblPages: interfaces.HblDocument | null = null;
      if (!withoutMbl) {
        try {
          const mbl = await api.extraction.pipelineExtractMbl({ sessionId });
          mblPages = mbl.document ?? null;
          info = mbl.mblInfo ? normalizeExtracted(mbl.mblInfo) : null;
          mblJob = mbl.existingMasterJob ?? null;
          setMblNotes([
            ...(mbl.unreadPages ? [`The Master B/L has ${mbl.unreadPages} more page${mbl.unreadPages === 1 ? "" : "s"} than one reading takes: check its totals and containers.`] : []),
            ...readingNotes({ extracted: mbl.mblInfo ?? {}, warnings: mbl.warnings }),
          ]);
        } catch (err) {
          if (pipelineRun.current.sessionId !== sessionId) return;
          setMblReadError(`The Master B/L could not be read: ${apiErrorMessage(err)}`);
          setPipelineStep("classified");
          return;
        }
      }

      const hbl = await api.extraction.pipelineExtractHbl({ sessionId, batchIndex: 0 });
      if (pipelineRun.current.sessionId !== sessionId) return;
      const reads = housesOfBatch(hbl, info);
      const extracted = reads.map((h) => h.read);
      if (extracted.length === 0 && (hbl.totalBatches || 1) <= 1 && !info) {
        throw new Error(`Nothing could be read from this pre-alert's Bills of Lading${hbl.unreadHouseBols?.length ? ` (${hbl.unreadHouseBols.join(", ")})` : ""}.`);
      }
      // No Master B/L number read: the server looked for the master job of the houses' common one
      // (mock test run F3), so a pre-alert read again goes under it too. Found by neither, it is the one the
      // houses made before are on (MJ30 #193: without its Master B/L a second master job was made).
      mblJob = mblJob ?? hbl.existingMasterJob ?? null;
      const housesJob = mblJob || masterMode !== "new" ? null : masterJobOfHouses(housesMadeAlready(hbl), info?.[MASTER_BOL] || housesMasterBolShown(info, extracted));
      const foundJob = mblJob ?? housesJob;
      // The Master B/L is set beside the master job's values, and its number beside every master job's, as they are now.
      await queryClient.invalidateQueries({ queryKey: ["master-jobs"] });
      const picked = masterMode === "existing" && currentMasterJob ? await masterJobNow(currentMasterJob) : null;
      if (pipelineRun.current.sessionId !== sessionId) return;
      pipelineRun.current.batchIndex = 1;
      setMblRead(info);
      setMblSeals(null);
      setMblTicks({});
      setHousesFiled(null);
      setHousesReviewed({});
      setHouseChoice({});
      setLeftFoundJob(null);
      setSealsKept([]);
      setMblDoc(mblPages);
      setMblDocBox({ save: true, name: mblPages?.fileName ?? "", type: MASTER_BILL_TYPE, leftAtEnd: false });
      setHousesMblTicked(true);
      setHousesBolFiled("");
      setPickedEmpty(picked?.shipmentCount === 0);
      setMblFiled(false);
      setHouseReads(reads);
      setFirstHouses(extracted);
      setMasterDocs(batchDocs(hbl));
      setMasterExisting(housesMadeAlready(hbl));
      setHouseNotes(batchNotes(hbl));
      setUnreadHouses(hbl.unreadHouseBols ?? []);
      if (hblCount > 0) setMissingHouses(hbl.missingHouseBols ?? []);
      setMblMasterJob(foundJob);
      // The Master B/L has its master job already (read before): a new batch goes under it, not a new one.
      // Found by the houses' one (none read): kept with it for the summary.
      if (foundJob && masterMode === "new") {
        setBatchJob({
          id: foundJob.id,
          mczNumber: foundJob.number,
          ...(housesJob ? { viaHouses: true } : { housesMbl: housesMasterBolShown(info, extracted) || undefined }),
        });
      }
      setMasterDocsSaved(0);
      setHblBatchIndex(1);
      setHblTotalBatches(hbl.totalBatches || 1);
      setMasterIdx(0);
      setMasterCreatedJobs([]);
      loadMasterFields(extracted[0]);
      setPipelineStep("ready");
    } catch (err) {
      if (pipelineRun.current.sessionId !== sessionId) return;
      setError(err instanceof Error ? err.message : "Failed to extract shipments.");
      setPipelineStep("classified");
    }
  };

  // Reads the current session and batch, so the prefetch below always asks for the right one.
  // An answer is taken only while its read and batch are still the current ones (pipelineRun).
  const loadNextBatch = useCallback(async () => {
    if (hblLoading || hblBatchIndex >= hblTotalBatches) return;
    const asked = { sessionId: pipelineSessionId, batchIndex: hblBatchIndex };
    const current = () => pipelineRun.current.sessionId === asked.sessionId && pipelineRun.current.batchIndex === asked.batchIndex;
    setHblLoading(true);
    setBatchError(null);
    try {
      const res = await api.extraction.pipelineExtractHbl(asked);
      if (!current()) return;
      pipelineRun.current.batchIndex = asked.batchIndex + 1;
      setHouseReads((prev) => [...prev, ...housesOfBatch(res, mblRead && mblSeals !== null ? { ...mblRead, [MBL_SEALS_LABEL]: mblSeals } : mblRead)]);
      setMasterDocs((prev) => [...prev, ...batchDocs(res)]);
      setMasterExisting((prev) => [...prev, ...housesMadeAlready(res)]);
      setHouseNotes((prev) => [...prev, ...batchNotes(res)]);
      setUnreadHouses((prev) => [...prev, ...(res.unreadHouseBols ?? [])]);
      setMissingHouses(res.missingHouseBols ?? []);
      setHblBatchIndex(asked.batchIndex + 1);
    } catch (err) {
      if (!current()) return;
      setBatchError(apiErrorMessage(err));
    }
    setHblLoading(false);
  }, [hblLoading, hblBatchIndex, hblTotalBatches, pipelineSessionId, mblRead, mblSeals]);

  // The next house comes up under the button just clicked: a second click on it, waiting for an answer that came
  // meanwhile, created a shipment nobody had looked at (MJ30 #204). Its buttons wait a moment.
  const [justAdvanced, setJustAdvanced] = useState(false);
  useEffect(() => {
    if (!justAdvanced) return;
    const timer = setTimeout(() => setJustAdvanced(false), 1000);
    return () => clearTimeout(timer);
  }, [justAdvanced, masterIdx]);

  // On to the first house from `from` that belongs on this master job (`choice`: what the user chose, by place).
  const advanceMaster = (from = masterIdx + 1, choice: Readonly<Record<number, boolean>> = houseChoice, houses = masterShipments) => {
    let nextIdx = from;
    while (nextIdx < houses.length && choice[nextIdx] === false) nextIdx += 1;
    setJustAdvanced(true);
    if (nextIdx < houses.length) {
      setMasterIdx(nextIdx);
      loadMasterFields(houses[nextIdx]);
    } else if (hblBatchIndex >= hblTotalBatches) {
      // Reviewed the last shipment and every batch is loaded → done.
      setStep("committed");
    } else {
      // Outran the loader: park at the boundary and wait for the next batch.
      setMasterIdx(nextIdx);
      setMasterFields([]);
      setWaitingForBatch(true);
    }
  };

  const skipHouse = () => {
    setHousesReviewed((prev) => ({ ...prev, [masterIdx]: null }));
    advanceMaster();
  };

  // Which of the houses naming different Master B/Ls belong on this master job (decision 18). The ones chosen may
  // agree on a Master B/L the whole pre-alert did not: a master job that has it already is taken, as for a read one.
  // `onNew`: they go on a new master job in place of the one found (retest of decision 18: a house left out could not
  // get its own by reading again). The Master B/L page read is the found one's, so nothing of it goes onto the new one.
  const chooseHouses = (chosen: ReadonlySet<number>, onNew: boolean) => {
    const choice: Record<number, boolean> = { ...houseChoice, ...Object.fromEntries(toChoose.map((i) => [i, chosen.has(i)])) };
    setHouseChoice(choice);
    const page = onNew ? null : mblRead;
    // Without what the server and the seals filled in from that page.
    const housesNow = onNew ? houseReads.map((h) => h.own) : masterShipments;
    if (onNew) {
      const read = mblRead?.[MASTER_BOL]?.trim();
      setLeftFoundJob(mblRead ? `The Master B/L page read${read ? ` (${read})` : ""} belongs to ${activeMcz}: nothing of it goes onto the new master job.` : "");
      setMblMasterJob(null);
      setBatchJob(null);
      setMblRead(null);
      setMblSeals(null);
      setMblTicks({});
      setMblDoc(null);
      setMblNotes([]);
      setFirstHouses(housesNow);
      const onScreen = houseReads[masterIdx];
      if (onScreen) setMasterFields((prev) => fieldsWithoutMbl(prev, onScreen));
    }
    if (masterMode === "new" && (onNew || !batchJob) && !page?.[MASTER_BOL]) {
      const houses = onNew ? housesNow : firstHouses;
      const bol = housesMasterBolShown(page, houses.filter((_, i) => belongsHere(choice[i], masterExisting[i], onNew || leftFoundJob !== null)));
      const [job] = masterJobsWithBol(masterJobs, bol, onNew ? batchJob?.id : undefined);
      // The found master job's own Master B/L: on the new one as well only when the user ticks it.
      if (onNew && !job && masterJobsWithBol(masterJobs, bol).length > 0) setHousesMblTicked(false);
      if (job) {
        setMblMasterJob({ id: job.id, number: job.mczNumber });
        setBatchJob({ id: job.id, mczNumber: job.mczNumber, housesMbl: bol });
      }
    }
    if (choice[masterIdx] === false) advanceMaster(masterIdx, choice, housesNow);
  };

  // Auto-prefetch the next batch in the background, keeping ~one batch buffered
  // ahead of the reviewer so the next three load while they work on the current.
  useEffect(() => {
    const prefetch = shouldPrefetchBatch({
      destination,
      step,
      ready: pipelineStep === "ready",
      loading: hblLoading,
      failed: !!batchError,
      batchIndex: hblBatchIndex,
      totalBatches: hblTotalBatches,
      housesLeft: masterShipments.length - masterIdx,
    });
    if (prefetch) void loadNextBatch();
  }, [destination, step, pipelineStep, hblLoading, batchError, hblBatchIndex, hblTotalBatches, masterShipments.length, masterIdx, loadNextBatch]);

  // Resolve a "waiting for next batch" pause once more shipments arrive (or finish).
  useEffect(() => {
    if (!waitingForBatch) return;
    if (masterIdx < masterShipments.length) {
      setWaitingForBatch(false);
      loadMasterFields(masterShipments[masterIdx]);
    } else if (hblBatchIndex >= hblTotalBatches && !hblLoading) {
      setWaitingForBatch(false);
      setStep("committed");
    }
  }, [waitingForBatch, masterShipments, masterIdx, hblBatchIndex, hblTotalBatches, hblLoading]);

  // The Master B/L's document still to be saved with its details: never under a name the user took out (MJ31-3380).
  const mblDocToSave = !mblFiled && mblDocBox.save ? mblDoc : null;
  const mblDocNameMissing = !!mblDocToSave && !mblDocBox.name.trim();
  // Unticked on the last page, its box stays there to be ticked again; one left out before is not asked about.
  const mblDocAtEnd = mblDocToSave ?? (!mblFiled && mblDocBox.leftAtEnd ? mblDoc : null);

  // Files the ticked MBL details onto the master job — once per batch, right after its first
  // shipment is linked, so the master job exists and its synced fields reach that shipment too.
  // A failure here doesn't undo the shipment; the user is told and can fill in MBL Details by hand.
  // `alone`: with no House B/L to bring them, a Full Load's containers are not saved, which is said.
  const fileMblToMasterJob = async ({ id: masterJobId, mczNumber }: { id: string; mczNumber: string }, alone = false): Promise<boolean> => {
    const housesBol = housesBolToFile;
    // What the houses share is known once all of them are loaded: until then only their Master B/L is filed.
    const more = housesMayShare && !allHousesLoaded;
    if (!mblInfo && !housesBol && (more || !mblDocToSave)) return false;
    const info = mblInfo ?? {};
    try {
      const { values } = checkReview(Object.entries(info).map(([column, extractedValue]) => ({ column, extractedValue, approved: !!mblTicked[column] && !writtenOtherwise(column, extractedValue, mblExistingValue(currentMasterJob, column)) })));
      let data = mblToMasterJobUpdate(values, mblTicked);
      if (mblLoadTypeLocked) delete data.loadType;
      if (housesBol) data.masterBolNumber = housesBol;
      data = await withPartyLinks(data, async () => (await api.shipments.masterJobGet(masterJobId)).masterJob);
      if (Object.keys(data).length > 0) {
        // Beside the values the card showed (none for a master job not in the list yet): another one is not written over.
        const shown = currentMasterJob ?? Object.fromEntries(Object.keys(data).map((key) => [key, null]));
        await saveAskingBol({ masterBol: data.masterBolNumber ?? "", target: mczNumber, confirmed: bolAlsoOn.length > 0 }, (confirm) =>
          api.shipments.masterJobUpdate(masterJobId, { ...data, ...confirm, expected: valuesSeen(data, shown), fromReading: true }),
        );
      }

      const added = mblTicked[MBL_CONTAINERS_LABEL] ? mblContainers(info) : [];
      const replace = mblTicked[MBL_SEALS_LABEL] ? sealClashes : [];
      if (added.length > 0) {
        const current = await api.shipments.masterJobGet(masterJobId);
        if (current.masterJob.loadType === FULL_LOAD) {
          // A Full Load reads its containers from the shipments and adds none of its own. Saving its list
          // would write one house's seal and type over every house carrying the container, so the MBL's
          // seal goes onto each house's own row of the container instead.
          setSealsKept(await sealHousesFromMbl(current.shipments, added, replace));
          const onHouses = new Set(current.shipments.flatMap((h) => parseContainerNumbers(h.containerNumber)));
          const left = added.map((c) => c.containerNumber).filter((n) => !onHouses.has(n));
          if (alone && left.length > 0) {
            const note = `${left.join(", ")} ${left.length === 1 ? "was" : "were"} not saved: a Full Load takes its containers from its shipments.`;
            if (Object.keys(data).length === 0 && left.length === added.length) {
              toast.warning(`Nothing was filed. ${note}`);
              return false;
            }
            setMblContainersLeft(note);
          }
        } else {
          const known = new Set(current.containers.map((c) => c.containerNumber));
          const fresh = added.filter((c) => !known.has(c.containerNumber));
          // A container the master job has already gets the MBL's seal, unless it has another one that is not ticked to be replaced.
          const { containers, sealed, kept } = withSealsRead(current.containers, added, replace);
          const given = withHousesAssigned([...containers, ...fresh], current.shipments, new Set(added.map((c) => c.containerNumber)), CANCELLED_STATUS);
          if (fresh.length > 0 || sealed > 0 || given.assigned > 0) {
            await api.shipments.masterJobContainersUpdate(masterJobId, { containers: given.containers, expectedContainers: current.containers });
          }
          setSealsKept(kept);
        }
      }
      if (housesBol) setHousesBolFiled(housesBol);
      if (!more) {
        setMblFiled(true);
        // Shown from now on as it was filed.
        setMblTicks(mblTicked);
        if (!mblRead) setHousesFiled(mblInfo);
        if (mblDocToSave) {
          await saveToMasterJob(masterJobId, mczNumber, { base64: mblDocToSave.fileBase64, type: mblDocToSave.fileType, size: mblDocToSave.fileSize, name: mblDocBox.name.trim(), documentType: mblDocBox.type });
        }
      }
      queryClient.invalidateQueries({ queryKey: ["master-jobs"] });
      queryClient.invalidateQueries({ queryKey: ["shipments"] });
      return true;
    } catch (err) {
      // The card shows the master job's values as they are now.
      queryClient.invalidateQueries({ queryKey: ["master-jobs"] });
      if (letGoOfDeletedJob(err, mczNumber)) return false;
      // Declined: the houses' Master B/L is left out from now on, not asked about with every shipment.
      if (housesBol && masterBolAlsoOn(err)) setHousesMblTicked(false);
      const changed = changedMblLabels(err, info);
      // Unticked: the next shipment files the rest and leaves the colleague's values, unless one is ticked again.
      if (changed.length > 0) {
        setMblTicks((prev) => ({ ...prev, ...Object.fromEntries(changed.map((label) => [label, false])) }));
        setMblChanged((prev) => [...new Set([...prev, ...changed])]);
      }
      toast.error(
        changed.length > 0
          ? `MBL details were not filed: ${changed.join(", ")} changed on the master job meanwhile and ${changed.length === 1 ? "is" : "are"} unticked now. Tick what should be written over.`
          : `MBL details could not be filed to the master job: ${apiErrorMessage(err)}`,
      );
      return false;
    }
  };

  // The master job's details for a house put on it: filed with the first one. Each is given the master job's containers it
  // carries, also those an earlier reading brought, so their seals reach it as well (MJ30 #190, MJ31-3434). A Full Load has
  // none of its own: its shipment gets the seals read or typed here on its own rows (MJ31-3384). `numbersRead`: its House
  // B/L's container numbers, for a shipment made before that has no container itself: left without one, it is said (MJ32-3820).
  const fileForHouse = async (job: { id: string; mczNumber: string }, shipmentId: string, numbersRead?: string) => {
    if (!mblFiled) await fileMblToMasterJob(job);
    let onShipment = false;
    try {
      const current = await api.shipments.masterJobGet(job.id);
      const found = current.shipments.find((h) => h.id === shipmentId);
      if (!found) return;
      const ownless = numbersRead !== undefined && !found.containerNumber.trim();
      const house = ownless ? { ...found, containerNumber: numbersRead } : found;
      const sayWithout = (where: string) => ownless && toast.warning(`${found.jobNumber} is on ${job.mczNumber} without a container: ${where}.`);
      if (current.masterJob.loadType === FULL_LOAD) {
        sayWithout("add it on the shipment");
        if (!mblFiled || !mblInfo || !mblTicked[MBL_CONTAINERS_LABEL]) return;
        onShipment = true;
        const kept = await sealHousesFromMbl([house], mblContainers(mblInfo), []);
        setSealsKept((prev) => [...prev, ...kept]);
        queryClient.invalidateQueries({ queryKey: ["shipments"] });
        return;
      }
      const { assigned, replaced } = await giveContainers(job.id, current, house, CANCELLED_STATUS);
      if (assigned === 0) {
        sayWithout("assign it on the master job's Containers");
        return;
      }
      setSealsKept((prev) => [...prev, ...replaced]);
      refreshMasterJobs();
      queryClient.invalidateQueries({ queryKey: ["shipments"] });
    } catch (err) {
      toast.warning(
        onShipment
          ? `The Master B/L's seal was not put on the shipment's container: ${apiErrorMessage(err)}. Write it on the shipment.`
          : `The shipment was not put on its container of ${job.mczNumber}: ${apiErrorMessage(err)}. Assign it on the master job's Containers.`,
      );
    }
  };

  // A pre-alert with a Master B/L and no House B/Ls: the MBL alone is filed to the master job -
  // the one picked, or a new one created for it.
  const [filingMblOnly, setFilingMblOnly] = useState(false);
  const fileMblOnly = async () => {
    if (masterMode === "existing" && !currentMasterJob) return toast.warning(`Master job ${activeMcz || ""} was not found.`);
    if (bolHolds || mblDocNameMissing) return;
    setFilingMblOnly(true);
    try {
      // By its Master B/L: the master job that has it already is the one filed to.
      const job = masterMode === "existing" ? currentMasterJob! : (batchJob ?? (await newBatchJob()));
      if (await fileMblToMasterJob(job, true)) {
        madeEmpty.current = null;
        setStep("committed");
      }
    } catch (err) {
      toast.error(`The master job could not be created: ${apiErrorMessage(err)}`);
    } finally {
      setFilingMblOnly(false);
    }
  };
  // Every House B/L was made before, skipped, or the filing failed: the Master B/L's ticked details went nowhere.
  const detailsToFile = !mblFiled && !!mblInfo && Object.values(mblTicked).some(Boolean);
  const mblToFile = detailsToFile || !!housesBolToFile || !!mblDocToSave;
  // What the houses share is no master job's until a shipment of them was made - or it has them already (MJ31-3389).
  const mblNotFiled = destination === "masterjob" && (mblToFile || !!mblDocAtEnd) && (!!mblRead || masterCreatedJobs.length > 0 || !!batchJob?.viaHouses);
  // What each house's table says of a value the master job writes over it (MJ30 #195).
  const filing = mblFiled || !mblInfo ? {} : Object.fromEntries(Object.entries(mblInfo).filter(([label]) => mblTicked[label]));
  const housesBolShown: Record<string, string> = housesMblInUse ? { [MASTER_BOL]: housesMblInUse } : {};
  const masterJobNote = (label: string): string => {
    const value = masterJobValueOver(label, masterFields.find((f) => f.column === label)?.extractedValue ?? "", currentMasterJob, { ...housesBolShown, ...filing });
    return value ? `The master job has ${value}: the shipment takes that` : "";
  };
  const housesLeftOut = masterShipments.filter((_, i) => houseChoice[i] === false).map((h) => `${h[HOUSE_BOL] || "one without a number"}${h[MASTER_BOL] ? ` (Master B/L ${h[MASTER_BOL]})` : ""}`);
  const mblLeftOut = destination === "masterjob" ? mblChanged.filter((label) => !mblTicked[label]) : [];
  // Said from the analysis to the summary: a House B/L no shipment is made of must not go unnoticed.
  const pipelineNotes = [
    ...skippedFiles.map((f) => `${f.fileName} was not read: ${f.reason}.`),
    ...(unreadHouses.length > 0 ? [`Nothing could be read from House B/L ${unreadHouses.join(", ")}: no shipment is made of ${unreadHouses.length === 1 ? "it" : "them"}.`] : []),
    ...(missingHouses.length > 0 ? [`The manifest lists House B/L ${missingHouses.join(", ")}, which ${missingHouses.length === 1 ? "is" : "are"} not among the pages: no shipment is made of ${missingHouses.length === 1 ? "it" : "them"}.`] : []),
    ...mblNotes,
    ...(leftFoundJob ? [leftFoundJob] : []),
    ...new Set(sealsKept.map((s) => `Seal ${s.read} was not saved: ${s.containerNumber} has seal ${s.onFile} on file.`)),
    ...(housesLeftOut.length > 0 ? [`Left out, as you chose: House B/L ${housesLeftOut.join(", ")}. Read ${housesLeftOut.length === 1 ? "it" : "them"} again for another master job.`] : []),
    ...(step === "committed" && hblBatchIndex < hblTotalBatches ? ["The last House B/Ls of this pre-alert were not loaded: read it again to make their shipments."] : []),
  ];
  const mblOnly =
    destination === "masterjob" && pipelineStep === "ready" && masterShipments.length === 0 && hblBatchIndex >= hblTotalBatches && !!mblInfo;

  const refreshMasterJobs = () => {
    queryClient.invalidateQueries({ queryKey: ["master-jobs"] });
    queryClient.invalidateQueries({ queryKey: ["master-job-tracking"] });
  };

  // A House B/L whose shipment was made before and is on no master job: put on this one, on the user's word.
  const [linkingHouse, setLinkingHouse] = useState(false);
  const [askLinkCancelled, setAskLinkCancelled] = useState(false);
  // It did not sail in the master job's container, as the server says; `cancelledConfirmed`: what was said yes to before.
  const [askLinkShortShipped, setAskLinkShortShipped] = useState<{ cancelledConfirmed: boolean } | null>(null);
  // `cancelledConfirmed`, `confirmShortShipped`: the user said to add it although it is so.
  const linkMadeHouse = async (cancelledConfirmed = false, confirmShortShipped = false) => {
    if (!existingHouse) return;
    if (masterMode === "existing" && !currentMasterJob) return toast.warning(`Master job ${activeMcz || ""} was not found.`);
    setLinkingHouse(true);
    let mczNumber = "";
    try {
      const job = masterMode === "existing" ? currentMasterJob! : (batchJob ?? (await newBatchJob()));
      mczNumber = job.mczNumber;
      await api.shipments.masterJobShipmentsLink(job.id, {
        shipmentIds: [existingHouse.id],
        ...(cancelledConfirmed ? { cancelledConfirmed } : {}),
        ...(confirmShortShipped ? { confirmShortShipped } : {}),
      });
      invalidateAfterMasterJobLink(queryClient);
      // One that did not sail in the container is not put in it.
      if (!confirmShortShipped) await fileForHouse(job, existingHouse.id, masterFields.find((f) => f.column === "Container Number")?.extractedValue ?? "");
      madeEmpty.current = null;
      toast.success(`${existingHouse.number} was added to ${job.mczNumber}.`);
    } catch (err) {
      await dropEmptyJob();
      if (letGoOfDeletedJob(err, mczNumber)) return;
      // Refused for the shipment itself: it is shown as it is now. Cancelled since it was shown: asked about.
      if (notLinkedReason(err)) invalidateAfterMasterJobLink(queryClient);
      if (notLinkedReason(err) === "cancelled") return setAskLinkCancelled(true);
      if (notLinkedReason(err) === "short_shipped") return setAskLinkShortShipped({ cancelledConfirmed });
      toast.error(`${existingHouse.number} was not added to the master job: ${apiErrorMessage(err)}`);
    } finally {
      setLinkingHouse(false);
    }
  };

  // The House B/L read, saved to its shipment made before: only on the user's word, as it may be there already.
  const [houseDocSaved, setHouseDocSaved] = useState<ReadonlySet<string>>(new Set());
  const [savingHouseDoc, setSavingHouseDoc] = useState(false);
  const saveHouseDoc = async () => {
    if (!existingHouse || !docToSave) return;
    setSavingHouseDoc(true);
    if (await saveReadDocument(existingHouse.id, existingHouse.number, { ...docToSave, name: docName.trim() || docToSave.name, documentType: docType }, false)) {
      setHouseDocSaved((prev) => new Set(prev).add(existingHouse.id));
      setMasterDocsSaved((n) => n + 1);
      toast.success(`The document is in ${existingHouse.number}'s documents.`);
    }
    setSavingHouseDoc(false);
  };

  // A write of the reading goes out in several calls (the shipment, its containers, its document; the invoice, then
  // its document on each job): closing or reloading the page meanwhile left it half-written without a word, so the
  // browser asks first while one is on its way - and signing out or changing the company asks too.
  const writingNow = writing || splitSaving || bookingSaving || filingMblOnly || linkingHouse || savingHouseDoc || quoteReading.writing;
  useAskWhileWriting(writingNow, "document-reading-write");

  // A master job made for a shipment that was then refused is taken back. The server deletes only an empty one
  // nobody changed since: a shipment made after all, its answer lost, or a colleague's values keep it.
  const dropEmptyJob = async () => {
    const made = madeEmpty.current;
    madeEmpty.current = null;
    if (!made) return;
    try {
      await deleteMasterJob.mutateAsync(made);
      setBatchJob(null);
    } catch {
      // It has something on it: it stays, and the next shipment goes under it.
    }
  };

  // The master job this reading made or found was deleted by somebody since: let go, so the next try makes or finds another.
  const letGoOfDeletedJob = (err: unknown, mczNumber: string): boolean => {
    if (!mczNumber || !masterJobGone(err)) return false;
    const gone = `${mczNumber} was deleted meanwhile, so nothing was written.`;
    if (masterMode === "existing") {
      toast.warning(`${gone} Go back and choose another master job.`);
      return true;
    }
    setBatchJob(null);
    setMblFiled(false);
    setHousesBolFiled("");
    setHousesFiled(null);
    toast.warning(`${gone} Click again: another master job is used.`);
    return true;
  };

  const validateAndCreate = async () => {
    if (masterMode === "existing" && !currentMasterJob) return toast.warning(`Master job ${activeMcz || ""} was not found.`);
    const approved = review.values;
    if (Object.keys(approved).length === 0) return toast.warning("No fields approved.");
    if (reviewHolds || bolHolds || toChoose.length > 0) return;
    if (docNameMissing || mblDocNameMissing) return toast.warning("Enter a file name for the document, or untick saving it.");
    const house = masterIdx;
    if (masterExisting[house]) return advanceMaster();
    let mczNumber = "";
    try {
      // By its Master B/L: a pre-alert read again goes under the master job that has it already.
      const job = masterMode === "existing" ? currentMasterJob! : (batchJob ?? (await newBatchJob()));
      mczNumber = job.mczNumber;
      // Created on its master job with everything read, in one write: refused, nothing half-made is left. Named by
      // its House B/L, the server refuses a second shipment of it (409), also for two clicks at once.
      // By sea when the reading says nothing of it; a mode read and unticked is left out, not guessed (MJ30 #196).
      const modeWhenUnread = masterFields.some((f) => f.column === "Freight Mode") ? "" : "Sea Freight";
      const request = { ...(await newShipmentOf(masterFields, approved, modeWhenUnread)), fromHouseBol: approved["House BoL Number"] || undefined, masterJobId: job.id };
      const { shipment } = await createOrSay(() => createShipment(request), "the shipment", LOOK_FOR_SHIPMENT);
      madeEmpty.current = null;
      refreshMasterJobs();
      await fileForHouse(job, shipment.id);
      setHousesReviewed((prev) => ({ ...prev, [house]: approved }));
      const jobNumber = shipment.jobNumber;
      const filled = partyFilled(null, shipment).map((note) => `${jobNumber}: ${note}`);
      if (filled.length > 0) setWriteNotes((prev) => [...prev, ...filled]);
      if (await saveReadDocument(shipment.id, jobNumber)) setMasterDocsSaved((n) => n + 1);
      setMasterCreatedJobs((prev) => [...prev, jobNumber]);
      advanceMaster();
    } catch (err) {
      await dropEmptyJob();
      const refusedAsMade = houseRefusedAsMade(err);
      if (refusedAsMade) {
        // Created meanwhile (another reading, another tab): shown as created, nothing made here.
        setMasterExisting((prev) => Object.assign([...prev], { [house]: refusedAsMade }));
        return toast.warning(apiErrorMessage(err));
      }
      if (letGoOfDeletedJob(err, mczNumber)) return;
      if (err instanceof WriteUnclearError) {
        queryClient.invalidateQueries({ queryKey: ["shipments"] });
        return toast.warning(err.message);
      }
      toast.error(`The shipment was not created: ${apiErrorMessage(err)}`);
    }
  };

  const toggleMasterField = (i: number) =>
    setMasterFields((prev) => prev.map((f, idx) => (idx === i ? { ...f, approved: !f.approved } : f)));
  const editMasterField = (i: number, value: string) =>
    setMasterFields((prev) => prev.map((f, idx) => (idx === i ? { ...f, extractedValue: value } : f)));

  // ─── Reset ───────────────────────────────────────────────────────
  const reset = () => {
    setStep("upload");
    setInputMode("file");
    setError(null);
    setFileBase64("");
    setFileName("");
    setFileMeta({ type: "", size: 0 });
    setSaveDocument(true);
    setDocNameEdit(null);
    setDocTypeEdit(null);
    setSavedDocNames([]);
    setMasterFiles([]);
    setShipmentFiles([]);
    setShipmentDocs([]);
    shipmentReads.current = new Map();
    setShipmentReadFailures([]);
    setRefusedFiles([]);
    setInvoiceFiles([]);
    setInvoiceFilesDone(new Set());
    setInvoiceFileUid("");
    setTextInput("");
    setFields([]);
    setExtractionMethod("");
    setShipmentMode("existing");
    setTargetShipment(null);
    setHouseBolMatch(null);
    setNewJobForHouseBol("");
    setHouseBolUnchecked(null);
    setShipmentWritten({ fields: 0, blDetails: false });
    setWriteNotes([]);
    setCommittedJobNumber("");
    quoteReading.reset();
    setCustomsShipment(null);
    setBookingMode("new");
    setBookingMcz("");
    setInvoiceData({});
    setInvoiceLines([]);
    setInvoiceLinesSkipped(false);
    setLinesPreview(null);
    setAllowedRepeat("");
    setInvoiceSupplierId(null);
    setInvoiceCategory("");
    setInvoiceShipment(null);
    setInvoiceTarget("shipment");
    setInvoiceMcz("");
    setInvoiceChosen(new Map());
    setSplitMethod(null);
    setMasterAnswer(null);
    setOntoChosen(null);
    setSplitError("");
    setSplitDone(null);
    setMasterMode("new");
    setMasterMczExisting("");
    setInvoiceCreditNote(false);
    setSwitchedToCreditNote(false);
    setWholeAmountFor("");
    setConfirmedValues("");
    resetPipeline();
  };

  const madeCancelled = madeHouse?.status === CANCELLED_STATUS;
  const foundJobNote = mblMasterJob && onFoundJob && (
    <p className={`mt-0 mb-3 ${HINT}`}>
      {batchJob?.viaHouses ? "Shipments of this pre-alert are" : "This Master B/L is"} on {mblMasterJob.number} already (read before): its shipments are added to it, not to a new master job.
      {offersNewForRest && (
        <Button type="link" size="small" className="max-w-full !h-auto !whitespace-normal" onClick={() => chooseHouses(new Set(), true)}>
          Put the ones not created yet on a new master job
        </Button>
      )}
    </p>
  );
  const mblDocSaveBox = mblDoc && !mblFiled && (
    <div className="mb-3">
      <SaveDocumentBox
        title="Save the Master B/L to the master job's documents"
        checked={mblDocBox.save}
        onCheck={(save) => setMblDocBox((box) => ({ ...box, save, leftAtEnd: !save && step === "committed" }))}
        name={mblDocBox.name}
        onName={(name) => setMblDocBox((box) => ({ ...box, name }))}
        hint={`${mblDoc.pages.length === 1 ? "Page" : "Pages"} ${mblDoc.pages.join(", ")} of ${mblDoc.sourceFileName}, saved when the details above are filed.`}
        type={mblDocBox.type}
        onType={(type) => setMblDocBox((box) => ({ ...box, type }))}
      />
    </div>
  );

  const stepIndex = { upload: 0, extracting: 1, review: 2, committed: 3 }[step];

  const linesSkippedAlert = invoiceLinesSkipped && (
    <Alert
      className="mb-3"
      type="info"
      showIcon
      message={`This ${docWord.toLowerCase()} lists more charge rows than one reading holds`}
      description="Only its total, number and vendor were read, so it is posted by its total. Check them before posting."
    />
  );

  // A repeat on these shipments, or the same supplier's invoice booked on another job (Accounts Payable):
  // either is posted only once the user ticks it.
  const repeatedAlert = linesNeedAllow && (
    <Alert
      className="mb-3"
      type="warning"
      showIcon
      message={
        <>
          {linesRepeated && <div>{`${docWord} ${invoiceData.invoice_number ?? ""} is already on these shipments under the same charge`}</div>}
          {linesBookedElsewhere && <div>{`This supplier's ${docWord.toLowerCase()} ${invoiceData.invoice_number ?? ""} is booked already: on another job, on a Master Job or under another charge`}</div>}
          {masterRepeated && <div>{`Invoice ${invoiceData.invoice_number ?? ""} is already on this master job under the same charge`}</div>}
        </>
      }
      description={
        <Checkbox checked={allowRepeat} onChange={(e) => setAllowedRepeat(e.target.checked ? repeatKey : "")}>
          {linesRepeated || masterRepeated ? "Post it again anyway (it would count twice)" : "Post it anyway (it is another invoice, or it is shared by the jobs)"}
        </Checkbox>
      }
    />
  );

  // The shipments the master job's invoice goes to: by its lines once they are placed, else the ticked ones.
  const postedTo = new Set(postsLines ? (linesPreview ?? []).map((l) => l.shipmentId) : masterTicked);
  // Said before the document is read and again on the review.
  const closedNote = detailsClosed && (
    <Alert
      className="my-3"
      type="warning"
      showIcon
      message={`You can write only ${destination === "customs" ? "the MRN Number" : "the Commercial Invoice Value"} to ${writeTarget.jobNumber}`}
      description="Its other details are changed by the user in its Handled By or Holiday Cover, or by a manager. They are shown on the review and left out of the write."
    />
  );
  const invoiceHoldAlerts = (
    <>
      <ReadingNotes notes={notes} />
      {readAsInvoice && (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          message="This looks like a credit note: its amount is a minus"
          description="As an invoice it is not posted. Correct the amount if it was read wrong."
          action={
            <Button size="small" onClick={switchToCreditNote}>
              Treat as a Credit Note
            </Button>
          }
        />
      )}
      {!!otherBlsKey && (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          message={`This ${docWord.toLowerCase()} names other House B/Ls: ${otherBls.join(", ")}`}
          description={
            <Checkbox checked={wholeAmountFor === otherBlsKey} onChange={(e) => setWholeAmountFor(e.target.checked ? otherBlsKey : "")}>
              Put the whole amount on {invoiceShipment?.jobNumber} anyway. To share it out, go Back and choose Master Job.
            </Checkbox>
          }
        />
      )}
    </>
  );

  return (
    <div className="max-w-5xl mx-auto">
      <div className="mb-4">
        <Steps
          size="small"
          current={stepIndex}
          items={[{ title: "Upload" }, { title: "Extract" }, { title: "Review" }, { title: "Done" }]}
        />
      </div>

      {/* ─── STEP: Upload ─── */}
      {step === "upload" && (
        <AppCard>
          <div className="mb-4">
            <div className={`${LABEL_TEXT} mb-2`}>Extract to</div>
            <Segmented
              // On a phone the destinations go onto further lines: all of them stay in reach.
              className="[&_.ant-segmented-group]:flex-wrap"
              value={destination}
              onChange={(v) => {
                setDestination(v as Destination);
                setError(null);
                setRefusedFiles([]);
                setBatchJob(null);
                          }}
              options={DESTINATION_OPTIONS as unknown as { value: string; label: string }[]}
            />
            <p className={`mt-2 mb-0 ${HINT}`}>{DESTINATION_HINT[destination]}</p>
          </div>

          {/* Target selectors */}
          {destination === "shipment" && (
            <div className="mb-4">
              <Radio.Group
                value={shipmentMode}
                onChange={(e) => setShipmentMode(e.target.value)}
                className="mb-2"
              >
                <Radio value="existing">Add to existing shipment</Radio>
                <Radio value="new">Create new shipment</Radio>
              </Radio.Group>
              {shipmentMode === "existing" ? (
                <>
                  <ShipmentPicker value={targetShipment} onChange={setTargetShipment} />
                  <CancelledNote jobs={cancelledOf(targetShipment)} />
                  {closedNote}
                </>
              ) : (
                // No number shown: the server gives it when the job is stored, and it can still change with
                // the mode / load type until a booking or an invoice freezes it (owner's answer Q33).
                <Pill tone="slate">A new job (its number is given when it is saved)</Pill>
              )}
            </div>
          )}

          {destination === "invoicing" && (
            <div className="mb-4">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mb-3">
                <Radio.Group value={invoiceTarget} onChange={(e) => setInvoiceTarget(e.target.value)}>
                  <Radio value="shipment">One shipment</Radio>
                  <Radio value="masterjob">Master Job</Radio>
                </Radio.Group>
                <button type="button" aria-pressed={invoiceCreditNote} className={invoiceCreditNote ? BTN_PRIMARY : BTN} onClick={() => setInvoiceCreditNote((on) => !on)}>
                  Credit Note
                </button>
              </div>
              {invoiceCreditNote && (
                <p className={`mt-0 mb-3 ${HINT}`}>Read and placed like an invoice, but deducted from buying: each shipment gets a new row with the minus amount, and what it has stays.</p>
              )}
              {invoiceTarget === "shipment" ? (
                <>
                  <div className={`${LABEL_TEXT} mb-1.5`}>Target shipment for invoice costs</div>
                  <ShipmentPicker value={invoiceShipment} onChange={setInvoiceShipment} />
                  <CancelledNote jobs={cancelledOf(invoiceShipment)} />
                </>
              ) : (
                <>
                  <div className={`${LABEL_TEXT} mb-1.5`}>Master Job Number</div>
                  {existingMcz.length === 0 ? (
                    <div className={`${HINT} italic`}>No existing MCZ numbers found.</div>
                  ) : (
                    <Select
                      showSearch
                      optionFilterProp="label"
                      className="w-full !mb-4"
                      placeholder="Select master job…"
                      value={invoiceMcz || undefined}
                      onChange={(v) => {
                        setInvoiceMcz(v || "");
                        setInvoiceChosen(new Map());
                      }}
                      options={mczOptions}
                    />
                  )}
                  {invoiceMcz && (
                    <MasterInvoiceShipments
                      rows={invoiceRows}
                      ticked={invoiceTicked}
                      onTick={tickInvoiceShipment}
                      onTickAll={tickAllInvoiceShipments}
                      method={splitMethod}
                      onMethod={setSplitMethod}
                      byChargeableWeight={invoiceByWeight}
                      loading={invoiceHousesLoading}
                      costStays={!creditNote}
                    />
                  )}
                </>
              )}
            </div>
          )}

          {destination === "customs" && (
            <div className="mb-4">
              <div className={`${LABEL_TEXT} mb-1.5`}>Internal Reference (required)</div>
              <ShipmentPicker value={customsShipment} onChange={setCustomsShipment} />
              <CancelledNote jobs={cancelledOf(customsShipment)} />
              {closedNote}
            </div>
          )}

          {destination === "quote" && <QuoteTarget reading={quoteReading} />}

          {destination === "booking" && (
            <div className="mb-4">
              <div className={`${LABEL_TEXT} mb-1.5`}>Master Job Number</div>
              <Radio.Group
                value={bookingMode}
                onChange={(e) => {
                  setBookingMode(e.target.value);
                              }}
                className="mb-2"
              >
                <Radio value="new">Create new Master Job</Radio>
                <Radio value="existing">Add to existing</Radio>
              </Radio.Group>
              {bookingMode === "new" ? (
                <Pill tone="slate">
                  <span>
                    It gets its number, <span className={REF}>MCZ…</span>, when it is created
                  </span>
                </Pill>
              ) : existingMcz.length === 0 ? (
                <div className={`${HINT} italic`}>No existing MCZ numbers found.</div>
              ) : (
                <Select
                  showSearch
                  optionFilterProp="label"
                  className="w-full"
                  placeholder="Select existing MCZ…"
                  value={bookingMcz || undefined}
                  onChange={(v) => setBookingMcz(v || "")}
                  options={mczOptions}
                />
              )}
            </div>
          )}

          {destination === "masterjob" && (
            <div className="mb-4">
              <div className={`${LABEL_TEXT} mb-1.5`}>Master Job Number</div>
              <Radio.Group
                value={masterMode}
                onChange={(e) => {
                  setMasterMode(e.target.value);
                  setBatchJob(null);
                }}
                className="mb-2"
              >
                <Radio value="new">Create new Master Job</Radio>
                <Radio value="existing">Add to existing</Radio>
              </Radio.Group>
              {masterMode === "new" ? (
                <Pill tone="slate">
                  <span>
                    It gets its number, <span className={REF}>MCZ…</span>, when it is created
                  </span>
                </Pill>
              ) : existingMcz.length === 0 ? (
                <div className={`${HINT} italic`}>No existing MCZ numbers found.</div>
              ) : (
                <Select
                  showSearch
                  optionFilterProp="label"
                  className="w-full"
                  placeholder="Select existing MCZ…"
                  value={masterMczExisting || undefined}
                  onChange={(v) => setMasterMczExisting(v || "")}
                  options={mczOptions}
                />
              )}
            </div>
          )}

          {/* Input mode */}
          {destination !== "masterjob" && (
            <div className="mb-3">
              <Segmented
                size="small"
                value={inputMode}
                onChange={(v) => {
                  setInputMode(v as InputMode);
                  setError(null);
                }}
                options={[
                  { value: "file", label: "Upload File" },
                  { value: "text", label: "Paste Text" },
                ]}
              />
            </div>
          )}

          {inputMode === "file" || destination === "masterjob" ? (
            <Upload.Dragger
              accept=".pdf,.jpg,.jpeg,.png"
              beforeUpload={beforeUpload}
              onDrop={nameUnreadableDrops}
              showUploadList={false}
              multiple={severalFiles}
              maxCount={severalFiles ? undefined : 1}
            >
              <p className="ant-upload-drag-icon">
                <InboxOutlined />
              </p>
              <p className="ant-upload-text">
                {destination === "invoicing"
                  ? "Click or drag files (PDF, JPG, PNG) — several invoices are read and posted one after another"
                  : severalFiles
                  ? "Click or drag files (PDF, JPG, PNG) — you can add several"
                  : fileName || "Click or drag a file (PDF, JPG, PNG)"}
              </p>
              <p className="ant-upload-hint">
                {destination === "invoicing"
                  ? invoiceCreditNote
                    ? "Credit Note"
                    : "Invoice, Debit Note, Freight Bill, Customs Declaration…"
                  : destination === "quote"
                    ? "Inquiry email saved as PDF, rate request, packing list…"
                  : destination === "customs"
                    ? "Export / import declaration, transit document (T1), customs release…"
                    : destination === "masterjob"
                    ? "Pre-alert / manifest with multiple Bills of Lading. All files go under one master job."
                    : destination === "booking"
                    ? "Booking confirmation, booking note, release order…"
                    : "Bill of Lading, Sea Waybill, Booking Confirmation… Several files are read together into one shipment."}
              </p>
            </Upload.Dragger>
          ) : (
            <Input.TextArea
              rows={6}
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder="Paste shipping data, email content, or any text with relevant details…"
              maxLength={textMaxLength}
              showCount
            />
          )}

          {destination === "masterjob" && masterFiles.length > 0 && (
            <UploadedFileList files={masterFiles} onRemove={(uid) => setMasterFiles((prev) => prev.filter((f) => f.uid !== uid))} />
          )}
          {destination === "invoicing" && inputMode === "file" && invoiceFiles.length > 0 && (
            <UploadedFileList
              files={invoiceFiles}
              done={invoiceFilesDone}
              onRemove={(uid) => setInvoiceFiles((prev) => prev.filter((f) => f.uid !== uid))}
            />
          )}
          {destination === "shipment" && inputMode === "file" && shipmentFiles.length > 0 && (
            <UploadedFileList files={shipmentFiles} onRemove={(uid) => setShipmentFiles((prev) => prev.filter((f) => f.uid !== uid))} />
          )}
          {destination === "masterjob" && masterFilesTooLarge && (
            <Alert
              className="mt-3"
              type="warning"
              showIcon
              message={`The files add up to ${formatFileSize(masterFilesSize)}; at most ${formatFileSize(MASTER_FILES_MAX_BYTES)} can be read in one go. Remove some and read them as a second batch with "Add to existing".`}
            />
          )}

          {error && <Alert className="mt-3" type="error" showIcon message={error} />}

          {refusedFiles.length > 0 && (
            <Alert
              className="mt-3"
              type="warning"
              showIcon
              message={refusedFiles.length === 1 ? "A file was not added" : `${refusedFiles.length} files were not added`}
              description={refusedFiles.map((text) => (
                <div key={text}>{text}</div>
              ))}
            />
          )}

          <Button type="primary" className="mt-4" disabled={!canExtract} onClick={() => handleExtract()}>
            {destination === "masterjob" ? "Extract Pre-Alert" : "Extract Data"}
          </Button>
        </AppCard>
      )}

      {/* ─── STEP: Extracting ─── */}
      {step === "extracting" && (
        <AppCard>
          <div className="text-center py-10">
            <Spin size="large" />
            <p className="mt-4 mb-0 text-slate-500">Analyzing document and extracting data…</p>
            {destination === "masterjob" ? (
              <p className={`mt-1 mb-0 ${HINT}`}>
                {masterFiles.length} file{masterFiles.length === 1 ? "" : "s"}: {masterFiles.map((f) => f.name).join(", ")}
              </p>
            ) : destination === "shipment" ? (
              inputMode === "file" && (
                <p className={`mt-1 mb-0 ${HINT}`}>
                  {shipmentFiles.length} file{shipmentFiles.length === 1 ? "" : "s"}: {shipmentFiles.map((f) => f.name).join(", ")}
                </p>
              )
            ) : (
              fileName && <p className={`mt-1 mb-0 ${HINT}`}>{fileName}</p>
            )}
          </div>
        </AppCard>
      )}

      {/* ─── STEP: Review — shipment / customs / booking ─── */}
      {step === "review" && (destination === "shipment" || destination === "customs" || destination === "booking") && (
        <SectionCard
          title={`${fields.length} field${fields.length !== 1 ? "s" : ""} extracted`}
          extra={
            <>
              {extractionMethod && <Pill tone="slate">{extractionMethod}</Pill>}
              {conflictCount > 0 && <Pill tone="amber">{conflictCount} conflict{conflictCount > 1 ? "s" : ""}</Pill>}
              {differCount > 0 && (
                <Pill tone="amber">
                  Files differ on {differCount} field{differCount > 1 ? "s" : ""} — pick a value
                </Pill>
              )}
              <Button size="small" onClick={() => setAll(true)}>Approve All</Button>
              <Button size="small" onClick={() => setAll(false)}>Reject All</Button>
            </>
          }
        >
          {error && <Alert className="mb-3" type="error" showIcon message={error} />}
          {houseBolMatchShown && (
            <HouseBolMatchCard
              houseBol={houseBolMatchShown.houseBol}
              shipment={houseBolMatchShown.shipment}
              disabled={writing}
              onApprove={approveHouseBolMatch}
              onCreateNew={createNewJobAnyway}
            />
          )}
          {houseBolUncheckedShown && (
            <Alert
              className="mb-3"
              type="error"
              showIcon
              message={`Could not check whether House B/L ${houseBolUncheckedShown.houseBol} is on a shipment already: ${houseBolUncheckedShown.error}`}
              description="No new job was created. Write again to check again, or create a new job anyway — it may then be a second shipment with this House B/L."
              action={
                <Button size="small" disabled={writing} onClick={createNewJobUnchecked}>
                  Create new job anyway
                </Button>
              }
            />
          )}
          <ReadingNotes notes={notes} />
          {destination === "booking" && bookingOn.length > 0 && (
            <BookingOnMasterJobAlert
              booking={bookingRead}
              numbers={bookingOn.map((m) => m.mczNumber)}
              disabled={bookingSaving}
              onUse={takeBookingJob}
              onCreateNew={() => setNewJobForBooking(bolKey(bookingRead))}
            />
          )}
          {bookingBolOn.length > 0 && (
            <SharedMasterBolAlert
              masterBol={bookingBol}
              numbers={bookingBolOn}
              target={bookingMasterJob?.mczNumber ?? bookingMcz}
              confirmed={!bookingHolds}
              onConfirm={(on) => setSharedBolConfirmed(on ? bolKey(bookingBol) : "")}
            />
          )}
          <CancelledNote jobs={destination === "customs" ? cancelledOf(customsShipment) : destination === "shipment" && shipmentMode === "existing" ? cancelledOf(targetShipment) : []} />
          {closedNote}
          {destination === "customs" && customsShipment && <ReadingNotes notes={[customsNotRead(customsShipment)]} tone="info" />}
          {blOfTarget && (
            <Alert
              className="mb-3"
              type="info"
              showIcon
              message={`House B/L ${houseBolOf(fields)} is ${targetShipment?.jobNumber}'s own`}
              description={`Its COLLI, Total Weight and Total Volume are not written onto the shipment, which keeps its own: they go to its Warehouse tab as its Bill Of Lading Details, compared there beside the warehouse's remeasured figures.`}
            />
          )}
          {destination === "shipment" && shipmentReadFailures.length > 0 && (
            <Alert
              className="mb-3"
              type="warning"
              showIcon
              message={`${shipmentReadFailures.map((f) => f.file.name).join(", ")} could not be read`}
              description={
                <>
                  {shipmentReadFailures.map((f) => (
                    <div key={f.file.uid}>
                      {f.file.name}: {apiErrorMessage(f.error)}
                    </div>
                  ))}
                  <div className="mt-1">
                    The fields below are from the other files, and only they are saved to the documents. Retry reads only{" "}
                    {shipmentReadFailures.length === 1 ? "this file" : "these files"} and sets the review up again.
                  </div>
                </>
              }
              action={
                <Button size="small" disabled={writing} onClick={() => handleExtract({ retryFailed: true })}>
                  Retry
                </Button>
              }
            />
          )}
          <FieldReviewTable
            fields={shownFields}
            onToggle={toggleField}
            editable
            onEdit={editField}
            onPick={pickField}
            containersOnFile={shipmentMode === "existing" ? containerNumbersOnFile(targetShipment?.containers ?? []) : []}
            // A booking read onto a master job names no Freight Mode: the master job's (mock council R18).
            freightMode={destination === "booking" && bookingMasterJob ? masterJobModeOf(bookingMasterJob) : undefined}
            closed={detailsClosed ? isDetailLabel : undefined}
            // The figures of the shipment's own House B/L go to its Warehouse tab, and there they show.
            noteFor={writeTarget && !detailsClosed && !blOfTarget ? (label) => shownFromLines(writeTarget, label) : undefined}
          />
          {shipmentDocViews.map((d) => (
            <SaveDocumentBox
              key={d.file.uid}
              title={shipmentDocViews.length > 1 ? `Save ${d.file.name} to the shipment's documents` : undefined}
              checked={d.save}
              onCheck={(save) => editShipmentDoc(d.file.uid, { save })}
              name={d.name}
              onName={(nameEdit) => editShipmentDoc(d.file.uid, { nameEdit })}
              hint={d.hint}
              type={d.type}
              onType={(typeEdit) => editShipmentDoc(d.file.uid, { typeEdit })}
            />
          ))}
          {docToSave && (
            <SaveDocumentBox
              title={destination === "booking" ? "Save the document to the master job's documents" : undefined}
              checked={saveDocument}
              onCheck={setSaveDocument}
              name={docName}
              onName={setDocNameEdit}
              hint={docHint}
              type={docType}
              onType={setDocTypeEdit}
            />
          )}
          {reviewAlerts}
          <div className="flex flex-wrap gap-2 mt-4">
            <Button disabled={writing || bookingSaving} onClick={() => setStep("upload")}>Back</Button>
            <Button
              type="primary"
              className="max-w-full !h-auto !whitespace-normal"
              disabled={approvedCount === 0 || docNameMissing || !!houseBolMatchShown || reviewHolds || bookingHolds}
              onClick={destination === "customs" ? whileWriting(commitCustoms) : destination === "booking" ? handleCommitBooking : whileWriting(commitShipment)}
              loading={destination === "booking" ? bookingSaving : writing}
            >
              Write {approvedCount} field{approvedCount !== 1 ? "s" : ""} to{" "}
              {destination === "booking"
                ? bookingMasterJob?.mczNumber ?? (bookingMode === "existing" ? bookingMcz : "a new master job")
                : destination === "customs"
                  ? customsShipment?.jobNumber || "shipment"
                  : shipmentMode === "new"
                    ? "a new job"
                    : "shipment"}
            </Button>
          </div>
        </SectionCard>
      )}

      {/* ─── STEP: Review — quote ─── */}
      {step === "review" && destination === "quote" && (
        <QuoteReview reading={quoteReading} onBack={() => setStep("upload")} onWritten={() => setStep("committed")} />
      )}

      {/* ─── STEP: Review — invoicing ─── */}
      {step === "review" && destination === "invoicing" && invoiceFiles.length > 1 && invoiceAt >= 0 && (
        <Alert
          className="mb-3"
          type="info"
          showIcon
          message={`${docWord} ${invoiceAt + 1} of ${invoiceFiles.length}: ${invoiceFiles[invoiceAt]!.name}`}
          description={nextInvoice ? `Next: ${nextInvoice.name}, read once this one is posted or skipped.` : "The last one of this upload."}
          action={
            nextInvoice && (
              <Button size="small" disabled={splitSaving} onClick={() => readNextInvoice(nextInvoice)}>
                Skip to the next
              </Button>
            )
          }
        />
      )}
      {step === "review" && invoiceToMaster && (
        <SectionCard title={`${docWord} for master job ${invoiceMcz}`}>
          {error && <Alert className="mb-3" type="error" showIcon message={error} />}
          {linesSkippedAlert}
          {invoiceHoldAlerts}
          <CancelledNote jobs={cancelledJobs.filter((s) => postedTo.has(s.shipmentId)).map((s) => s.jobNumber)} />
          <InvoiceHeaderFields
            docWord={docWord}
            data={invoiceData}
            onChange={editInvoiceData}
            totalValid={invoiceTotalValid}
            netProblem={invoiceNetProblem}
            className="mb-4"
            supplier={{ supplierCustomerId: invoiceSupplierId, onChange: pickSupplier }}
          />
          {invoiceByBl ? (
            <>
              <InvoiceLinesTable
                lines={invoiceLines}
                matches={lineMatches}
                shipments={blShipments}
                currency={invoiceCurrency}
                total={creditNote ? -Math.abs(invoiceTotal) : invoiceTotal}
                withVat={linesWithVat}
                creditNote={creditNote}
                onLine={(index, patch) => setInvoiceLines((all) => all.map((l, i) => (i === index ? { ...l, ...patch } : l)))}
              />
              {linesToSplit && (
                <div className="mb-4">
                  <MasterInvoiceShipments
                    rows={invoiceRows}
                    ticked={invoiceTicked}
                    onTick={tickInvoiceShipment}
                    onTickAll={tickAllInvoiceShipments}
                    method={splitMethod}
                    onMethod={setSplitMethod}
                    byChargeableWeight={invoiceByWeight}
                    loading={invoiceHousesLoading}
                  />
                  <p className={`mt-1.5 mb-0 ${HINT}`}>This is only for the lines going to the split. A line matched by its B/L goes to its shipment, ticked or not.</p>
                </div>
              )}
              {linesPreview && <InvoiceLinesPreview rows={linesPreview} jobOf={jobOf} />}
              {repeatedAlert}
            </>
          ) : (
            <>
          <div className="mb-4">
            <div className={`${LABEL_TEXT} mb-1.5`}>
              Cost Category <span className="text-red-500">*</span>
            </div>
            <SearchSelect
              className="w-full max-w-72"
              placeholder="Select category…"
              // Every mode's charges: typing finds one.
              optionFilterProp="label"
              value={invoiceCategory || undefined}
              onChange={setInvoiceCategory}
              options={chargeOptions().map((c) => ({
                value: c.value,
                label: c.value === toChargeCode(invoiceData.service_type || "") ? `${c.label} (suggested)` : c.label,
              }))}
            />
          </div>
          {!creditNote && masterResult && (
            <MasterInvoiceOnto
              result={masterResult}
              asking={!masterAnswered}
              onChoose={(lineId) => setOntoChosen({ of: ontoOf, lineId })}
              notes={
                splitMethod
                  ? ontoNotes(masterResult, {
                      total: invoiceTotal,
                      currency: invoiceCurrency,
                      splitMethod,
                      excluded: new Set(masterAsk?.invoice.excludedShipmentIds),
                      cancelled: new Set(cancelledJobs.map((s) => s.shipmentId)),
                      words: splitWeightWords(invoiceByWeight),
                      jobOf,
                    })
                  : []
              }
            />
          )}
          <MasterInvoiceShipments
            rows={invoiceRows}
            ticked={creditNote ? invoiceTicked : masterTicked}
            onTick={tickInvoiceShipment}
            onTickAll={tickAllInvoiceShipments}
            method={splitMethod}
            onMethod={setSplitMethod}
            byChargeableWeight={invoiceByWeight}
            loading={invoiceHousesLoading}
            parts={creditNote ? Object.fromEntries((linesPreview ?? []).map((r) => [r.shipmentId, r.amount])) : undefined}
            onMasterJob={creditNote ? undefined : (masterResult?.parts ?? [])}
            costStays={!creditNote}
            currency={invoiceCurrency}
          />
          {repeatedAlert && <div className="mt-3">{repeatedAlert}</div>}
            </>
          )}
          {splitError && <Alert className="mt-3" type="error" showIcon message={splitError} />}
          {docToSave && masterEmpty && !postsLines && (
            <p className={`m-0 mt-3 ${HINT}`}>The document itself is not kept: {invoiceMcz} has no shipment whose documents it could go to. Keep your file, and add it once a shipment is linked.</p>
          )}
          {docToSave && !(masterEmpty && !postsLines) && (
            <SaveDocumentBox
              checked={saveDocument}
              onCheck={setSaveDocument}
              name={docName}
              onName={setDocNameEdit}
              hint={docHint}
              type={docType}
              onType={setDocTypeEdit}
            />
          )}
          <div className="flex flex-wrap gap-2 mt-4">
            <Button disabled={splitSaving} onClick={() => setStep("upload")}>Back</Button>
            {postsLines ? (
              <Button
                type="primary"
                disabled={!linesReady || !linesPreview?.length || !!splitError || docNameMissing || supplierMissing || (linesNeedAllow && !allowRepeat) || invoiceHolds}
                loading={splitSaving}
                onClick={commitInvoiceLines}
              >
                {postShipments
                  ? `${creditNote ? "Deduct from" : "Post to"} ${postShipments} shipment${postShipments !== 1 ? "s" : ""} (Real Cost)`
                  : creditNote
                    ? "Deduct (Real Cost)"
                    : "Post (Real Cost)"}
              </Button>
            ) : (
              <Button
                type="primary"
                disabled={!masterAnswered || !!masterResult?.choose || !!splitError || docNameMissing || supplierMissing || (linesNeedAllow && !allowRepeat) || invoiceHolds}
                loading={splitSaving}
                onClick={commitMasterInvoice}
              >
                Post to {invoiceMcz}&apos;s costs (Real Cost)
              </Button>
            )}
          </div>
        </SectionCard>
      )}

      {step === "review" && invoiceToShipment && (
        <SectionCard title={creditNote ? "Credit note data extracted" : "Invoice data extracted"}>
          {error && <Alert className="mb-3" type="error" showIcon message={error} />}
          {linesSkippedAlert}
          {invoiceHoldAlerts}
          <CancelledNote jobs={cancelledOf(invoiceShipment)} />
          {invoiceReadOnly.length > 0 && <Descriptions bordered size="small" column={2} className="mb-4" items={invoiceReadOnly} />}
          <InvoiceHeaderFields
            docWord={docWord}
            data={invoiceData}
            onChange={editInvoiceData}
            totalValid={invoiceTotalValid}
            netProblem={invoiceNetProblem}
            supplier={{ supplierCustomerId: invoiceSupplierId, onChange: pickSupplier }}
          />
          {creditNote && <p className={`mt-1.5 mb-0 ${HINT}`}>Deducted from buying as a minus, however it is printed.</p>}
          <div className="mt-4">
            <div className={`${LABEL_TEXT} mb-1.5`}>
              Cost Category <span className="text-red-500">*</span>
            </div>
            <SearchSelect
              className="w-full max-w-72"
              placeholder="Select category…"
              // Every mode's charges: typing finds one.
              optionFilterProp="label"
              value={invoiceCategory || undefined}
              onChange={setInvoiceCategory}
              options={chargeOptions().map((c) => ({
                value: c.value,
                label: c.value === toChargeCode(invoiceData.service_type || "") ? `${c.label} (suggested)` : c.label,
              }))}
            />
          </div>
          <div className="mt-4">
            {linesPreview && <InvoiceLinesPreview rows={linesPreview} jobOf={jobOf} />}
            {repeatedAlert}
            {splitError && <Alert className="mb-3" type="error" showIcon message={splitError} />}
          </div>
          {docToSave && (
            <SaveDocumentBox
              checked={saveDocument}
              onCheck={setSaveDocument}
              name={docName}
              onName={setDocNameEdit}
              hint={docHint}
              type={docType}
              onType={setDocTypeEdit}
            />
          )}
          <div className="flex flex-wrap gap-2 mt-4">
            <Button disabled={splitSaving} onClick={() => setStep("upload")}>Back</Button>
            <Button
              type="primary"
              disabled={!linesReady || !linesPreview?.length || !!splitError || docNameMissing || supplierMissing || (linesNeedAllow && !allowRepeat) || invoiceHolds}
              loading={splitSaving}
              onClick={commitInvoiceLines}
            >
              {creditNote ? "Deduct from buying (Real Cost)" : "Book supplier invoice (Real Cost)"}
            </Button>
          </div>
        </SectionCard>
      )}

      {/* ─── STEP: Review — master job ─── */}
      {step === "review" && destination === "masterjob" && (
        <div className={`${CARD} overflow-hidden`}>
          {pipelineStep === "classified" && (
            <div>
              <div className={CARD_BAR}>
                <BarChartOutlined className={CARD_ICON} />
                <h3 className={CARD_TITLE}>Document Analysis Complete</h3>
              </div>
              <div className="p-4">
                <p className={`mt-0 mb-3 ${HINT}`}>
                  {Object.values(classification).reduce((sum, n) => sum + (n || 0), 0)}{" "}
                  pages scanned from {preparedFiles.length} file{preparedFiles.length === 1 ? "" : "s"}:
                </p>
                <ReadingNotes notes={pipelineNotes} />
                {preparedFiles.length > 0 && (
                  <ul className="mb-3 pl-0 list-none flex flex-col gap-1">
                    {preparedFiles.map((f) => (
                      <li key={f.fileName} className="flex items-center gap-2 text-xs text-slate-700">
                        <FileOutlined className="text-slate-400" />
                        <span className="truncate">{f.fileName}</span>
                        <span className="ml-auto shrink-0 text-slate-400">
                          {f.pageCount} page{f.pageCount === 1 ? "" : "s"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="grid grid-cols-2 gap-2 mb-4">
                  {[
                    { label: "Manifest pages", val: classification.MANIFEST || 0 },
                    { label: "House BL pages", val: classification.HBL || 0 },
                    { label: "Master BL pages", val: classification.MBL || 0 },
                    { label: "Commercial invoice pages", val: classification.INVOICE || 0, muted: true },
                    { label: "Packing list pages", val: classification.PACKING_LIST || 0, muted: true },
                    { label: "Skipped", val: classification.SKIP || 0, muted: true },
                  ].map((c) => (
                    <div
                      key={c.label}
                      className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 border border-slate-200"
                    >
                      <span className="text-xs text-slate-500">{c.label}</span>
                      <span className={`text-sm font-semibold ${c.muted ? "text-slate-400" : "text-amber-600"}`}>{c.val}</span>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between px-3 py-2.5 mb-4 rounded-lg bg-indigo-50 border border-indigo-100">
                  <span className="text-xs font-semibold text-indigo-700">
                    House Bills of Lading found — one shipment each
                  </span>
                  <span className="text-base font-bold text-indigo-700">{hblCount}</span>
                </div>
                {papers.length > 0 && (
                  <p className={`-mt-2 mb-4 ${HINT}`}>
                    {papers.length === 1 ? `1 ${papers[0]!.documentType.toLowerCase()} was found: you say whose it is` : `${papers.length} invoices and packing lists were found: you say whose they are`} once the shipments are made.
                  </p>
                )}
                {error && <Alert className="mb-3" type="error" showIcon message={error} />}
                {mblReadError && (
                  <Alert
                    className="mb-3"
                    type="error"
                    showIcon
                    message={mblReadError}
                    description={hblCount > 0 ? "Its details (vessel, ports, containers…) go onto the master job and its shipments. Retry, or read the House B/Ls without them." : undefined}
                    action={
                      <Space direction="vertical" size={4}>
                        <Button size="small" onClick={() => startMasterExtraction()}>
                          Retry
                        </Button>
                        {hblCount > 0 && (
                          <Button size="small" type="text" onClick={() => startMasterExtraction(true)}>
                            Go on without it
                          </Button>
                        )}
                      </Space>
                    }
                  />
                )}
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => setStep("upload")}>Back</Button>
                  <Button type="primary" onClick={() => startMasterExtraction()}>
                    {hblCount === 0 && (classification.MBL || 0) > 0 ? "Read the Master Bill of Lading" : "Extract Shipments from Bills of Lading"}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {pipelineStep === "extracting" && (
            <div className="text-center py-10">
              <Spin size="large" />
              <p className="mt-4 mb-0 text-slate-500">Extracting MBL shared info and Bills of Lading…</p>
            </div>
          )}

          {mblOnly && (
            <div>
              <div className={CARD_BAR}>
                <h3 className={CARD_TITLE}>Master Bill of Lading</h3>
                <Pill tone="slate" className={REF}>{masterJobShown}</Pill>
                <span className={HINT}>No House B/Ls in this upload — the MBL alone is filed</span>
              </div>
              <div className="p-4">
                <ReadingNotes notes={pipelineNotes} />
                <MblDetailsBox
                  info={mblInfo!}
                  ticked={mblTicked}
                  onToggle={toggleMbl}
                  filed={mblFiled}
                  mcz={activeMcz || "the new master job"}
                  masterJob={currentMasterJob}
                  loadTypeLocked={mblLoadTypeLocked}
                  doubts={doubts}
                  sealClashes={sealClashes}
                  alone
                  onSealChange={setMblSeals}
                />
                {foundJobNote}
                {sharedBolAlert}
                {mblDocSaveBox}
                {error && <Alert className="mb-3" type="error" showIcon message={error} />}
                <div className="flex flex-wrap gap-2 mt-4">
                  <Button disabled={filingMblOnly} onClick={() => setStep("upload")}>Back</Button>
                  <Button type="primary" loading={filingMblOnly} disabled={!mblToFile || bolHolds || mblDocNameMissing} onClick={fileMblOnly}>
                    File to {masterJobNamed ? activeMcz : "a new master job"}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {pipelineStep === "ready" && !mblOnly && (
            <div>
              <div className={CARD_BAR}>
                <h3 className={CARD_TITLE}>
                  Shipment {Math.min(masterIdx + 1, masterShipments.length)} of {masterShipments.length}
                  {hblBatchIndex < hblTotalBatches ? "+" : ""}
                </h3>
                <Pill tone="slate" className={REF}>{masterJobShown}</Pill>
                <span className={HINT}>{masterCreatedJobs.length} created</span>
              </div>
              <div className="p-4">
                <ReadingNotes notes={pipelineNotes} />
                {mblInfo && Object.keys(mblInfo).length > 0 && (
                  <MblDetailsBox
                    title={mblRead ? undefined : "Shared by the House B/Ls (no Master B/L was read)"}
                    info={mblInfo}
                    ticked={mblTicked}
                    onToggle={toggleMbl}
                    filed={mblFiled}
                    mcz={activeMcz || "the new master job"}
                    masterJob={currentMasterJob}
                    loadTypeLocked={mblLoadTypeLocked}
                    doubts={doubts}
                    sealClashes={sealClashes}
                    onSealChange={setMblSeals}
                  />
                )}

                {housesMbl && (
                  <div className={`mb-3 ${CARD} overflow-hidden`}>
                    <div className="flex items-start gap-2 px-3 py-2 text-[13px]">
                      <span className="w-5 shrink-0 pt-0.5">
                        <Checkbox
                          checked={housesMblTicked}
                          disabled={housesMblLocked}
                          onChange={toggleHousesMbl}
                          aria-label="File the Master B/L from the houses to the master job"
                        />
                      </span>
                      <span className={`w-[150px] shrink-0 pt-0.5 ${LABEL_TEXT}`}>Master B/L from the houses</span>
                      <span className="flex-1 min-w-0">
                        <span className="text-slate-900 font-medium break-words">{housesMbl}</span>
                        <span className={`block ${HINT}`}>
                          {housesMblTicked
                            ? `No Master B/L page was read: every House B/L${hblTotalBatches > 1 ? " of the first batch" : ""} names this one, and it is filed to the master job`
                            : `Not filed: the master job ${batchJob?.viaHouses || pickedEmpty ? "stays" : "is made"} without a Master B/L`}
                        </span>
                      </span>
                    </div>
                  </div>
                )}

                {foundJobNote}
                {sharedBolAlert}
                {mblDocSaveBox}

                {error && <Alert className="mb-3" type="error" showIcon message={error} />}

                {batchError && (
                  <Alert
                    className="mb-3"
                    type="error"
                    showIcon
                    message={`The next House B/Ls could not be loaded: ${batchError}`}
                    description={`${masterShipments.length} loaded so far; they can be created meanwhile.`}
                    action={
                      <Button size="small" onClick={() => void loadNextBatch()}>
                        Retry
                      </Button>
                    }
                  />
                )}

                {waitingForBatch && batchError ? (
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={() => setStep("upload")}>Back</Button>
                    <Button
                      onClick={() => {
                        setWaitingForBatch(false);
                        setStep("committed");
                      }}
                    >
                      Finish without them
                    </Button>
                  </div>
                ) : waitingForBatch ? (
                  <div className="text-center py-10">
                    <Spin />
                    <p className="mt-3 mb-0 text-sm text-slate-500">Loading the next shipments…</p>
                  </div>
                ) : toChoose.length > 0 ? (
                  <HouseChoiceCard
                    key={`${housesTarget} ${toChoose.join(",")}`}
                    houses={toChoose.map((index) => ({ index, house: masterShipments[index]! }))}
                    target={housesTarget}
                    masterJob={masterJobNamed ? activeMcz : "the new master job"}
                    needsOne={!masterJobNamed}
                    offersNew={offersNewJob}
                    onBack={() => setStep("upload")}
                    onChoose={chooseHouses}
                  />
                ) : existingHouse ? (
                  <>
                    <Alert
                      type="warning"
                      showIcon
                      message={`House B/L ${masterShipments[masterIdx]?.["House BoL Number"] ?? ""} was created before${madeCancelled ? " and is cancelled" : ""}`}
                      description={
                        <>
                          It is shipment{" "}
                          {/* By its id: the shipment page is found by id, not by job number (mock test S18-141). */}
                          <Link href={`/shipments/${encodeURIComponent(existingHouse.id)}`} className={`${LINK} ${REF}`}>
                            {existingHouse.number}
                          </Link>
                          , so it is not created again.
                          {madeHouse && !madeHouse.masterJobId && " It is on no master job."}
                          {madeHouse?.masterJobId && madeHouse.masterJobMczNumber && ` It is on master job ${madeHouse.masterJobMczNumber}.`} This reading writes nothing to it, but the container when it is added to the master job and has none: check its values, containers and documents.
                        </>
                      }
                    />
                    <div className="flex flex-wrap gap-2 mt-4">
                      <Button disabled={linkingHouse || savingHouseDoc} onClick={() => setStep("upload")}>Back</Button>
                      {madeHouse && !madeHouse.masterJobId && (
                        <Button loading={linkingHouse} disabled={justAdvanced || bolHolds || mblDocNameMissing} onClick={() => (madeCancelled ? setAskLinkCancelled(true) : void linkMadeHouse())}>
                          Add it to {batchJob || masterMode === "existing" ? activeMcz : "the new master job"}
                        </Button>
                      )}
                      {docToSave && !houseDocSaved.has(existingHouse.id) && (
                        <Button loading={savingHouseDoc} onClick={saveHouseDoc}>
                          Save this House B/L to its documents
                        </Button>
                      )}
                      <Button type="primary" disabled={linkingHouse || savingHouseDoc || justAdvanced} onClick={() => advanceMaster()}>
                        {masterIdx < masterShipments.length - 1 || hblBatchIndex < hblTotalBatches ? "Next" : "Finish"}
                      </Button>
                    </div>
                    <ConfirmModal
                      open={askLinkCancelled}
                      title={`${existingHouse.number} is cancelled`}
                      description={`Add it to ${masterJobNamed ? activeMcz : "the new master job"} all the same? It is not counted there.`}
                      confirmLabel="Add it"
                      onClose={() => setAskLinkCancelled(false)}
                      onConfirm={() => {
                        setAskLinkCancelled(false);
                        void linkMadeHouse(true);
                      }}
                    />
                    <LinkShortShippedConfirm
                      jobNumbers={askLinkShortShipped ? [existingHouse.number] : null}
                      target={activeMcz}
                      onClose={() => setAskLinkShortShipped(null)}
                      onConfirm={() => {
                        const { cancelledConfirmed = false } = askLinkShortShipped ?? {};
                        setAskLinkShortShipped(null);
                        void linkMadeHouse(cancelledConfirmed, true);
                      }}
                    />
                  </>
                ) : (
                  <>
                    <ReadingNotes notes={houseNotes[masterIdx] ?? []} />
                    <FieldReviewTable
                      fields={masterFields}
                      onToggle={toggleMasterField}
                      editable
                      onEdit={editMasterField}
                      showExisting={false}
                      freightMode={currentMasterJob ? masterJobModeOf(currentMasterJob) : undefined}
                      accent="amber"
                      noteFor={masterJobNote}
                    />
                    {docToSave && (
                      <SaveDocumentBox
                        checked={saveDocument}
                        onCheck={setSaveDocument}
                        name={docName}
                        onName={setDocNameEdit}
                        hint={docHint}
                        type={docType}
                        onType={setDocTypeEdit}
                      />
                    )}
                    {reviewAlerts}
                    <div className="flex flex-wrap gap-2 mt-4">
                      <Button disabled={writing} onClick={() => setStep("upload")}>Back</Button>
                      <Button disabled={writing || justAdvanced} onClick={skipHouse}>Skip</Button>
                      <Button
                        type="primary"
                        disabled={!masterFields.some(isWritten) || docNameMissing || mblDocNameMissing || reviewHolds || bolHolds || justAdvanced}
                        loading={writing}
                        onClick={whileWriting(validateAndCreate)}
                      >
                        Validate &amp; Create
                        {masterIdx < masterShipments.length - 1 || hblBatchIndex < hblTotalBatches ? " → Next" : ""}
                      </Button>
                    </div>
                  </>
                )}

                {hblTotalBatches > 1 && (
                  <div className="flex items-center justify-between mt-3 px-3 py-2 rounded-lg bg-slate-50 text-xs">
                    <span className="text-slate-500">
                      Batch {Math.min(hblBatchIndex, hblTotalBatches)} of {hblTotalBatches} · {masterShipments.length}{" "}
                      shipments loaded
                      {laterHousesMbls.length > 0 && (
                        <span className="text-amber-600">
                          {" "}
                          · House B/Ls loaded later name Master B/L {laterHousesMbls.join(", ")}, not {housesMblInUse}
                        </span>
                      )}
                    </span>
                    {hblBatchIndex < hblTotalBatches && !batchError && (
                      <span className="flex items-center gap-1.5 text-slate-400">
                        <Spin size="small" /> loading next batch…
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <ConfirmModal
        open={!!askSharedBol}
        title={`Master B/L ${askSharedBol?.masterBol ?? ""} is on ${askSharedBol?.on ?? ""} already`}
        description={`Save it to ${askSharedBol?.target ?? ""} as well? Otherwise none of these details is saved to it.`}
        confirmLabel="Save it as well"
        onClose={() => askSharedBol?.answer(false)}
        onConfirm={() => askSharedBol?.answer(true)}
      />

      {/* ─── STEP: Committed ─── */}
      {step === "committed" && (
        <AppCard>
          <Result
            status="success"
            title={successTitle}
            subTitle={
              <>
                {successSubtitle}
                <ReadingNotes notes={writeNotes} tone="info" />
                {destination === "masterjob" && <ReadingNotes notes={pipelineNotes} />}
                {mblLeftOut.length > 0 && batchJobShown && (
                  <Alert
                    className="mt-3 text-left"
                    type="warning"
                    showIcon
                    message={`Not filed, as somebody changed it on the master job meanwhile: ${mblLeftOut.map(fieldName).join(", ")}`}
                    description={
                      <Link href={`/master-jobs?open=${batchJobShown.id}`} className={LINK}>
                        Open {activeMcz}
                      </Link>
                    }
                  />
                )}
                {mblNotFiled && (
                  <Alert
                    className="mt-3 text-left"
                    type="warning"
                    showIcon
                    message={
                      mblRead
                        ? "The ticked Master B/L details were not filed to the master job"
                        : detailsToFile
                          ? "The ticked details shared by the House B/Ls were not filed to the master job"
                          : `${housesBolToFile ? `Master B/L ${housesBolToFile} from the House B/Ls` : "The Master B/L's document"} was not filed to the master job`
                    }
                    description={
                      sharedBolAlert || mblDocAtEnd ? (
                        <>
                          {sharedBolAlert}
                          {mblDocAtEnd && mblDocSaveBox}
                        </>
                      ) : undefined
                    }
                    action={
                      <Button size="small" loading={filingMblOnly} disabled={!mblToFile || bolHolds || mblDocNameMissing} onClick={fileMblOnly}>
                        File {mblRead || detailsToFile ? "them" : "it"} to {masterJobNamed ? activeMcz : "a new master job"}
                      </Button>
                    }
                  />
                )}
              </>
            }
            extra={
              <Space wrap>
                {destination === "invoicing" && nextInvoice && (
                  <Button type="primary" onClick={() => readNextInvoice(nextInvoice)}>
                    Read the next {docWord.toLowerCase()} ({invoiceFiles.indexOf(nextInvoice) + 1} of {invoiceFiles.length}): {nextInvoice.name}
                  </Button>
                )}
                <Button
                  type={(destination === "invoicing" && nextInvoice) || splitDone?.masterJob?.toProcess ? "default" : "primary"}
                  icon={<ReloadOutlined />}
                  disabled={filingMblOnly}
                  onClick={() => {
                    // The pre-alert's invoices and packing lists may not be saved yet.
                    if (confirmLeave()) reset();
                  }}
                >
                  New Extraction
                </Button>
                {destination === "quote" && quoteReading.written && <QuoteOpenButton quoteNumber={quoteReading.written.quoteNumber} />}
                {splitDone?.masterJob?.toProcess && <ProcessSplitButton masterJobId={splitDone.masterJob.id} primary={!nextInvoice} />}
                {splitDone?.masterJob && <Button onClick={() => router.push(`/master-jobs?open=${splitDone.masterJob!.id}&tab=costs`)}>Open {invoiceMcz}&apos;s costs</Button>}
                {destination === "invoicing" && splitDone?.supplierInvoiceId && (
                  <Button onClick={() => router.push(apInvoiceHref(splitDone.supplierInvoiceId!))}>
                    Open in Accounts Payable
                  </Button>
                )}
              </Space>
            }
          />
          {destination === "masterjob" &&
            papers.length > 0 &&
            (filedToId ? (
              <PreAlertPapers key={pipelineSessionId} papers={papers} files={paperFiles} onRetry={() => void fetchPapersAgain()} retrying={papersFetching} masterJobId={filedToId} />
            ) : (
              <Alert
                type="warning"
                showIcon
                message={`Not saved: ${papers.map(paperName).join(", ")}`}
                description="No master job was made, so there is no shipment to put them on. Add them on the shipment's Documents tab."
              />
            ))}
        </AppCard>
      )}
    </div>
  );
}

// The fields of an invoice its review lets the user correct (InvoiceHeaderFields).
const INVOICE_EDITED_FIELDS = new Set(["total_amount", "total_net", "currency", "invoice_number", "vendor", "invoice_date", "due_date"]);

// The server accepts 100 MB per request and the files travel base64-encoded
// (a third larger), so this is the most one batch can carry.
const MASTER_FILES_MAX_BYTES = 70 * 1024 * 1024;

// What became of a House B/L's figures going to the Warehouse tab: written, none to write, or refused (or failed).
type BlDetailsWrite = "written" | "none" | "refused";

// What one file of a Shipments read gave.
interface ShipmentRead {
  values: Record<string, string>;
  method: string;
  notes: string[];
}

/** What an invoice for a whole master job asks the server, to see where it goes and then to post it. */
interface MasterAsk {
  masterJobId: string;
  invoice: controllers.PostMasterJobInvoiceRequest;
}

interface UploadedFile {
  uid: string;
  name: string;
  size: number;
  type: string;
  base64: string;
}

// A file read into Shipments, with its own fields (it is named after its own document
// number) and the name and type the user approved for it (null: as read).
interface ShipmentDoc {
  file: UploadedFile;
  fields: ExtractedField[];
  save: boolean;
  nameEdit: string | null;
  typeEdit: string | null;
}

interface UploadedFileListProps {
  files: UploadedFile[];
  onRemove: (uid: string) => void;
  /** Files already read and posted or skipped, marked as done. */
  done?: ReadonlySet<string>;
}

// The files picked for one read, so it is clear exactly what will be read.
function UploadedFileList({ files, onRemove, done }: UploadedFileListProps) {
  // Shown from the bytes already in the page: nothing is uploaded to look at a file.
  const filePreview = useFilePreview();
  const openPreview = (f: UploadedFile) => {
    void filePreview.open({
      fileName: f.name,
      fileType: f.type,
      load: async () => new Blob([Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0))], { type: f.type }),
    });
  };

  return (
    <div className="mt-3 border border-slate-200 rounded-lg">
      <div className={`px-3 py-2 border-b border-slate-100 ${LABEL_TEXT}`}>
        Uploaded files ({files.length}) · {formatFileSize(files.reduce((sum, f) => sum + f.size, 0))}
      </div>
      <ul className="m-0 p-0 list-none">
        {files.map((f) => (
          <li key={f.uid} className="flex items-center gap-2 px-3 py-2 border-b border-slate-100 last:border-b-0 text-xs">
            <FileOutlined className="text-indigo-400" />
            <span className="flex-1 min-w-0 truncate text-slate-900 font-medium">{f.name}</span>
            {done?.has(f.uid) && <Pill tone="slate">Done</Pill>}
            <span className="shrink-0 text-slate-400">{formatFileSize(f.size)}</span>
            <PreviewButton fileName={f.name} onClick={() => openPreview(f)} />
            <Tooltip title="Remove">
              <Button
                size="small"
                type="text"
                icon={<DeleteOutlined />}
                aria-label={`Remove ${f.name}`}
                onClick={() => onRemove(f.uid)}
              />
            </Tooltip>
          </li>
        ))}
      </ul>

      {filePreview.modal}
    </div>
  );
}

// An invoice's reading as a credit note's: its totals as a minus.
const asCreditNote = (d: InvoiceExtracted): InvoiceExtracted => ({
  ...d,
  total_amount: creditAmount(d.total_amount),
  ...(d.total_net?.trim() ? { total_net: creditAmount(d.total_net) } : {}),
});

// The Master B/L details ticked to start with: none that needs a person first, or that the master job holds otherwise.
function untickedDoubts(info: Record<string, string>, masterJob: interfaces.MasterJobItem | undefined): Record<string, boolean> {
  const ticks = mblDefaultTicks(info, masterJob);
  for (const label of Object.keys(mblDoubts(info))) if (label in ticks) ticks[label] = false;
  return ticks;
}

const cancelledOf = (shipment: ShipmentItem | null): string[] => (shipment?.status === CANCELLED_STATUS ? [shipment.jobNumber] : []);

// A cancelled shipment can still be written to and take late costs (owner's answer 23 Dec), but never unnoticed.
function CancelledNote({ jobs }: { jobs: string[] }) {
  if (jobs.length === 0) return null;
  return (
    <Alert
      className="my-3"
      type="warning"
      showIcon
      message={`${jobs.join(", ")} ${jobs.length === 1 ? "is" : "are"} cancelled. You can still go on; check that this is the right shipment.`}
    />
  );
}

interface SaveDocumentBoxProps {
  checked: boolean;
  onCheck: (checked: boolean) => void;
  name: string;
  onName: (name: string) => void;
  /** Where the file comes from and what it is named after. */
  hint: string;
  type: string;
  onType: (type: string) => void;
  /** Names the file when several are saved; by default "Save the document …". */
  title?: string;
}

// The read file, to be saved to the shipment's documents under its document number. The user
// approves the name and the document type here; both are saved with the fields on Write.
function SaveDocumentBox({ checked, onCheck, name, onName, hint, type, onType, title }: SaveDocumentBoxProps) {
  const nameId = useId();
  return (
    <div className="mt-4 border border-slate-200 rounded-lg px-3 py-3">
      <Checkbox checked={checked} onChange={(e) => onCheck(e.target.checked)}>
        <span className="text-sm font-semibold text-slate-900">{title ?? "Save the document to the shipment's documents"}</span>
      </Checkbox>
      {checked && (
        <div className="mt-3 grid grid-cols-1 lg:grid-cols-[1fr_220px] gap-3">
          <div>
            <label htmlFor={nameId} className={`${LABEL_TEXT} mb-1.5 block`}>
              File name <span className="text-red-500">*</span>
            </label>
            <Input id={nameId} value={name} onChange={(e) => onName(e.target.value)} status={name.trim() ? undefined : "error"} />
            <p className={`mt-1 mb-0 ${HINT}`}>{hint}</p>
          </div>
          <div>
            <div className={`${LABEL_TEXT} mb-1.5`}>Document type</div>
            <Select
              className="w-full"
              value={type}
              onChange={onType}
              options={DOCUMENT_TYPES.map((t) => ({ value: t, label: t }))}
            />
            {isReviewedDocumentType(type) && (
              <p className="mt-1 mb-0 text-[12px] text-amber-600">Customs reviews this type of document.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface MblDetailsBoxProps {
  /** Where the details come from, when not from a Master B/L page. */
  title?: string;
  info: Record<string, string>;
  ticked: Record<string, boolean>;
  onToggle: (label: string) => void;
  /** Already filed to the master job — the ticks are shown but locked. */
  filed: boolean;
  mcz: string;
  masterJob?: interfaces.MasterJobItem;
  loadTypeLocked: boolean;
  /** What needs a person before it is filed, by label. */
  doubts: Record<string, string>;
  /** The master job's containers that have another seal than the one read. */
  sealClashes: SealClash[];
  /** The MBL is filed on its own (no House B/Ls), not with the first shipment. */
  alone?: boolean;
  /** The seals typed or corrected by the user, in place of what was read. */
  onSealChange: (seals: string) => void;
}

// The MBL details read from the pre-alert, each with a tick: ticked ones are filed to the
// master job (once, with the batch's first shipment). When the master job already holds a
// different value, it is shown so the overwrite is visible before saving.
function MblDetailsBox({ title = "MBL shared info", info, ticked, onToggle, filed, mcz, masterJob, loadTypeLocked, doubts, sealClashes, alone = false, onSealChange }: MblDetailsBoxProps) {
  // The seals sit next to the container numbers and show even when none was read, so a seal the
  // reading missed can be typed in; they are filed with the containers.
  // A seal read without container numbers still shows, with the warning that it has none to go on.
  const rows = Object.entries(info).filter(([label, value]) => value && label !== MBL_SEALS_LABEL);
  const containersAt = rows.findIndex(([label]) => label === MBL_CONTAINERS_LABEL);
  const seals = info[MBL_SEALS_LABEL] ?? "";
  if (containersAt >= 0) rows.splice(containersAt + 1, 0, [MBL_SEALS_LABEL, seals]);
  else if (seals) rows.push([MBL_SEALS_LABEL, seals]);
  const tickedCount = rows.filter(([label]) => ticked[label]).length;
  // A Full Load master job reads its containers from its shipments, so MBL containers aren't added.
  const fullLoad = (masterJob?.loadType || (ticked["Load Type"] ? info["Load Type"] : "")) === FULL_LOAD;

  return (
    <div className={`mb-3 ${CARD} overflow-hidden`}>
      <div className={CARD_BAR}>
        <h3 className={CARD_TITLE}>{title}</h3>
        <span className={HINT}>
          {filed
            ? `Filed to ${mcz}`
            : alone
              ? `${tickedCount} ticked — filed to ${mcz}`
              : `${tickedCount} ticked — filed to ${mcz} with the first shipment`}
        </span>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2">
        {rows.map(([label, value]) => {
          const cntrDetail = isMblContainerDetail(label);
          // Seals go with their containers; a tick of their own only to replace others.
          const sealClash = label === MBL_SEALS_LABEL && !filed && sealClashes.length > 0;
          const fileable = sealClash || (!cntrDetail && (label in MBL_TO_MASTER_JOB || label === MBL_CONTAINERS_LABEL));
          const locked = label === "Load Type" && loadTypeLocked;
          const existing = sealClash
            ? sealClashes.map((s) => (sealClashes.length > 1 ? `${s.containerNumber}: ${s.onFile}` : s.onFile)).join(" · ")
            : mblExistingValue(masterJob, label);
          const otherwise = !filed && writtenOtherwise(label, value, existing);
          const conflict = sealClash || (!filed && !otherwise && conflictsWithFile(label, value, existing));
          // A date that can be read two ways, a weight that is no clear number: not filed as it is. Seals without their containers neither.
          const unfileable = sealClash ? !ticked[MBL_CONTAINERS_LABEL] : !!doubts[label] && !checkReview([{ column: label, extractedValue: value, approved: true }]).values[label];
          return (
            <div key={label} className="flex items-start gap-2 px-3 py-2 border-b border-slate-100 text-[13px] max-sm:flex-wrap">
              <span className="w-5 shrink-0 pt-0.5">
                {fileable && !locked && (
                  <Checkbox
                    checked={!!ticked[label]}
                    disabled={filed || unfileable}
                    onChange={() => onToggle(label)}
                    aria-label={`File ${fieldName(label)} to the master job`}
                  />
                )}
              </span>
              {/* On a phone the value goes under its label: beside it there was room for a few letters. */}
              <span className={`w-[150px] shrink-0 pt-0.5 max-sm:w-auto max-sm:flex-1 ${LABEL_TEXT}`}>{fieldName(label)}</span>
              <span className="flex-1 min-w-0 max-sm:basis-full max-sm:pl-7">
                {label === MBL_SEALS_LABEL && !filed ? (
                  <Input
                    size="small"
                    value={value}
                    placeholder="Type the seal"
                    onChange={(e) => onSealChange(e.target.value)}
                    aria-label="Seal Number"
                  />
                ) : (
                  <span className="text-slate-900 font-medium break-words">{value}</span>
                )}
                {conflict && <Pill tone="amber" className="ml-2">Conflict</Pill>}
                {label === "Load Type" && !filed && !masterJob?.loadType && ticked[label] && (
                  <span className={`block ${HINT}`}>Once filed, the master job&apos;s Load Type can&apos;t be changed</span>
                )}
                {doubts[label] && (
                  <span className="block text-[12px] text-amber-600">
                    {doubts[label]} {unfileable ? "Not filed: write it on the master job." : "Tick it if it is right."}
                  </span>
                )}
                {cntrDetail && <span className={`block ${HINT}`}>Used for the container type</span>}
                {label === MBL_SEALS_LABEL &&
                  (() => {
                    if (!value.trim()) {
                      return <span className={`block ${HINT}`}>{filed ? "No seal" : "Not read from the B/L: a seal typed here is filed with the container"}</span>;
                    }
                    const note = sealNote(sealContainers(info[MBL_CONTAINERS_LABEL]), value);
                    return (
                      <span className={`block ${note?.warn ? "text-[12px] text-amber-600" : HINT}`}>
                        {note?.warn ? note.text : sealClash && !ticked[label] ? "The seal on file is kept: tick this one to replace it" : "Filed with the containers, one seal each"}
                        {note && !note.warn && <span className="block">{note.text}</span>}
                      </span>
                    );
                  })()}
                {label === MBL_CONTAINERS_LABEL && fullLoad && (
                  <span className={`block ${HINT}`}>Full Load: the containers come from the shipments</span>
                )}
                {locked && (
                  <span className="block text-[12px] text-amber-600">
                    Master job is already {masterJob?.loadType}; Load Type can&apos;t be changed
                  </span>
                )}
                {otherwise && <span className={`block ${HINT}`}>The same number as on the master job, which keeps it as {existing}</span>}
                {!locked && conflict && fileable && (
                  <span className={`block ${HINT}`}>On master job now: {existing}</span>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
