import type { MinLen } from "encore.dev/validate";

/** One charge row of an invoice, as read. */
export interface InvoiceLineRead {
  /** The B/L number on the row; empty when it names none */
  bl: string;
  item: string;
  /** The row's final amount as a decimal ("399.60"); a credit is negative */
  amount: string;
  /** The row's own currency; empty when it is the invoice's */
  currency: string;
  /** The charge suggested for the row; empty when none fits */
  serviceType: string;
}

/** A value read that a person must look at, in words for the screen. */
export interface ReadingWarning {
  /** The label the value was read under ("Total Weight In Tons"). */
  field: string;
  text: string;
}

export interface ExtractionResult {
  extracted: Record<string, string>;
  fieldCount: number;
  method: "text" | "vision";
  fileName: string;
  /** An invoice's charge rows, when it lists them */
  invoiceLines?: InvoiceLineRead[];
  /** The invoice's charge rows ran past what one reading holds: only its header fields were read */
  invoiceLinesSkipped?: boolean;
  /** The document's text was longer than one reading takes: its end was not read */
  textCut?: boolean;
  /** The labels in `extracted` whose date could be read two ways ("05/04/2027"): kept as printed. Every other date is YYYY-MM-DD */
  ambiguousDates?: string[];
  /** Weights, volumes and the like that were unclear (kept as printed) or refused (left out) */
  warnings?: ReadingWarning[];
}

/** A file of a pre-alert that could not be read; the others were. */
export interface SkippedFile {
  fileName: string;
  /** Why, in words for the screen ("it is a picture, not a PDF"). */
  reason: string;
}

/** One uploaded file of a pre-alert. */
export interface PipelineFile {
  fileBase64: string & MinLen<1>;
  fileName: string & MinLen<1>;
}

export interface PrepareResult {
  sessionId: string;
  pageCount: number;
  classification: Record<string, number>;
  pages: Array<{ pageNum: number; fileName: string; type: string }>;
  /** Every uploaded file with the number of pages it contributed. */
  files: Array<{ fileName: string; pageCount: number }>;
  /** Distinct House B/Ls found — the number of shipments the batch will create. */
  hblCount: number;
  /** All file names, comma separated. */
  fileName: string;
  /** Files left out because they could not be opened; absent when every file was read. */
  skippedFiles?: SkippedFile[];
  /** House B/L numbers a manifest names that no House B/L page was found for; absent when none. */
  missingHouseBols?: string[];
  /** The invoices and packing lists among the pages; absent when there are none. */
  papers?: PreAlertPaper[];
}

/** An invoice or packing list of a pre-alert: whose it is, a person says. Its pages are read by pipelinePaper. */
export interface PreAlertPaper {
  /** Its place in the list, to ask for its pages */
  index: number;
  /** The document type it is saved under: "Invoice" or "Packing list" */
  documentType: string;
  /** As printed; "" when none was read */
  number: string;
  seller: string;
  buyer: string;
  /** A House B/L number printed on it; "" for none */
  houseBol: string;
  /** The House B/L whose pages come before it in the same file; "" for none, or where all papers follow the last of several */
  afterHouseBol: string;
  sourceFileName: string;
  /** Page numbers in that file */
  pages: number[];
}

/** A shipment or master job of the company that a reading's B/L is on already. */
export interface ReadingMadeAlready {
  id: string;
  /** The shipment's job number, or the master job's MCZ number. */
  number: string;
  /** The live master job a shipment is on, with its Master B/L ("" when it has none); absent when it is on none. */
  masterJob?: ReadingMasterJob;
  /** The shipment is cancelled; absent when it is not. */
  cancelled?: boolean;
}

/** The master job a house read before is on. */
export interface ReadingMasterJob {
  id: string;
  number: string;
  masterBol: string;
}

export interface ExtractMblResult {
  mblInfo: Record<string, string> | null;
  message?: string;
  /** The company's live master job that has this Master B/L already: the pre-alert's houses go to it. */
  existingMasterJob?: ReadingMadeAlready | null;
  /** The Master B/L's own pages as a file, to be saved to the master job; absent when they couldn't be cut out. */
  document?: HblDocument;
  /** Master B/L pages past what one reading takes, which were not read; absent when all were. */
  unreadPages?: number;
  /** The labels in `mblInfo` whose date could be read two ways: kept as printed. */
  ambiguousDates?: string[];
  /** Weights and volumes that were unclear (kept as printed) or refused (left out). */
  warnings?: ReadingWarning[];
}

/** What of one House B/L's reading a person must look at (the same as in ExtractionResult). */
export interface HblReadingNotes {
  ambiguousDates?: string[];
  warnings?: ReadingWarning[];
}

/** The pages of one House B/L, cut out of the pre-alert as its own file. */
export interface HblDocument {
  /** Suggested name: the House B/L number as printed (characters a file name can't hold become "-"). */
  fileName: string;
  fileType: string;
  fileSize: number;
  fileBase64: string;
  /** The uploaded file the pages came from, and their page numbers in it. */
  sourceFileName: string;
  pages: number[];
}

export interface ExtractHblResult {
  shipments: Record<string, string>[];
  /** The House B/L's own pages for each shipment, in the same order; null when they couldn't be cut out. */
  documents: (HblDocument | null)[];
  /**
   * For each shipment, in the same order: the company's live shipment that has its House B/L
   * already (it is not created again), or null. Looked up on every answer, so a house created
   * since the batch was read shows too.
   */
  existing?: (ReadingMadeAlready | null)[];
  /**
   * When no Master B/L number was read (no Master B/L page): the company's live master job of the
   * Master B/L every house of this batch names, or null (one naming none, or two differing). The
   * pre-alert's houses go to the one batch 0 names.
   */
  existingMasterJob?: ReadingMadeAlready | null;
  /**
   * For each shipment, in the same order: the labels filled in from the Master B/L's page, or worked out from what was
   * (the Trade Direction), each with what the House B/L itself gave ("" when nothing); {} when none. Absent when no
   * shipment has any.
   */
  filledFromMbl?: Record<string, string>[];
  /** What to look at in each shipment, in the same order; {} when nothing. */
  notes?: HblReadingNotes[];
  /** House B/Ls of this batch nothing could be read from: their number, or their file and pages. No shipment is made of them. */
  unreadHouseBols?: string[];
  /** House B/L numbers a manifest names that no House B/L was found for among those read so far or still to be read. */
  missingHouseBols?: string[];
  batchIndex: number;
  totalBatches: number;
  totalExtracted: number;
  done: boolean;
}
