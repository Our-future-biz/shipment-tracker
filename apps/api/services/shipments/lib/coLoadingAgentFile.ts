import type { AgentFileKind } from "../interfaces/interfaces";
import { DOCUMENT_TYPES, documentTypeLabel } from "./requiredDocuments";
import { sniffFileType } from "../../../lib/fileType";
import { openZip } from "../../../lib/zipSize";

// The papers between us and a handling agent (Council Outlay 18, B7; owner's answers, 31 Dec 2026). The agent sends files of a
// fixed list of kinds, for its own shipments and for the box; each waits until one of us accepts it into our documents or refuses
// it. Of our own documents the agent sees those one of us switched on, and no other. Pure.

/** The largest file an agent may send: a scan or a photo, not an archive. */
export const AGENT_FILE_MAX_BYTES = 15 * 1024 * 1024;
export const AGENT_FILE_NOTE_MAX = 300;
const NAME_MAX = 200;

/** What a file may be, of a shipment and of the box, and the document type it is filed under unless we pick another. */
export const AGENT_FILE_KINDS: Record<AgentFileKind, { label: string; of: "shipment" | "box"; documentType: string }> = {
  hbl: { label: "House B/L or its draft", of: "shipment", documentType: "Bill of Lading" },
  invoice: { label: "Commercial Invoice", of: "shipment", documentType: "Invoice" },
  packing: { label: "Packing list", of: "shipment", documentType: "Packing list" },
  dgd: { label: "Dangerous Goods Declaration", of: "shipment", documentType: "Dangerous Goods Declaration" },
  msds: { label: "MSDS", of: "shipment", documentType: "MSDS" },
  origin: { label: "Certificate of origin", of: "shipment", documentType: "Certificate of origin" },
  cargo_photo: { label: "Photo of the cargo", of: "shipment", documentType: "Other" },
  other: { label: "Other", of: "shipment", documentType: "Other" },
  mbl: { label: "Master B/L copy", of: "box", documentType: "Master Bill of Lading" },
  manifest: { label: "Manifest", of: "box", documentType: "Other" },
  stuffing: { label: "Stuffing photo", of: "box", documentType: "Other" },
  box_other: { label: "Other", of: "box", documentType: "Other" },
};

/** The kinds a newer file may take the place of: a paper, not one photo of many. */
export const isReplaceable = (kind: string): boolean => isAgentFileKind(kind) && (AGENT_FILE_KINDS[kind].documentType !== "Other" || kind === "manifest");

export const isAgentFileKind = (v: string): v is AgentFileKind => Object.hasOwn(AGENT_FILE_KINDS, v);

/** Why a kind cannot be sent for this place, or null. */
export const kindProblem = (kind: string, of: "shipment" | "box"): string | null => (isAgentFileKind(kind) && AGENT_FILE_KINDS[kind].of === of ? null : "Pick what the file is.");

const OFFICE: Record<string, { type: string; part: string }> = {
  xlsx: { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", part: "xl/workbook.xml" },
  docx: { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", part: "word/document.xml" },
};
const EXTENSIONS: Record<string, readonly string[]> = {
  "application/pdf": ["pdf"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/webp": ["webp"],
  "image/heic": ["heic", "heif"],
};
export const ALLOWED_WORDS = "Send a PDF, a photo (JPG, PNG, WebP, HEIC), or an Excel or Word file (.xlsx, .docx).";

/** A file's name as it is kept: no folders, nothing a name should not hold. */
export function cleanFileName(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? "")
    // Control characters, and those that turn the direction of text: "exe.pdf" may read "fdp.exe" with them.
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/[<>:"|?*]/g, "_")
    .trim()
    // Our own mark of a paper a newer one replaced: only we put it there.
    .replace(/^(?:REPLACED\s*[-–—]\s*)+/i, "");
  if (base.length <= NAME_MAX) return base;
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 ? base.slice(dot).slice(0, 10) : "";
  return base.slice(0, NAME_MAX - ext.length) + ext;
}

/** What an agent's file is by its own bytes, or why it is not taken: another kind of file, one whose name says something else, one with macros. */
export function agentFileType(name: string, bytes: Buffer): { type: string } | { error: string } {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  const sniffed = sniffFileType(bytes);
  if (sniffed) {
    const named = EXTENSIONS[sniffed];
    if (!named) return { error: ALLOWED_WORDS };
    return named.includes(ext) ? { type: sniffed } : { error: `The file's name does not say what it is: it should end in .${named[0]}.` };
  }
  const office = OFFICE[ext];
  if (!office) return { error: ALLOWED_WORDS };
  // Excel and Word keep a file with a password in the wrapping of their old formats.
  if (bytes.subarray(0, 8).equals(OLD_OFFICE)) return { error: "The file has a password, or is of an old Excel or Word: save it without a password as .xlsx or .docx, or as a PDF." };
  const problem = officeProblem(bytes, office.part);
  return problem ? { error: problem } : { type: office.type };
}

const OLD_OFFICE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
/** No paper needs more, and more is how a small file fills a computer that opens it. */
const OFFICE_LIMITS = { maxEntries: 5000, maxBytes: 200 * 1024 * 1024 };
const CONTENT_TYPES = "[content_types].xml";
const UNREADABLE = "The file could not be read as an Excel or Word file: save it again, or send it as a PDF.";
const MACROS = "The file holds macros: save it without them, or as a PDF.";
const HOLDS_MORE = "Another file or a small program is put inside this one: take it out, or send it as a PDF.";

/** What is wrong with an Excel or Word file, by its own list of parts and what that list says they are; null when nothing. A chart's own workbook inside a Word file is no harm. */
function officeProblem(bytes: Buffer, main: string): string | null {
  const zip = openZip(bytes, OFFICE_LIMITS);
  const names = zip?.names.map((n) => n.toLowerCase()) ?? [];
  // Two parts of one name: the one checked need not be the one that opens.
  if (!zip || new Set(names).size !== names.length || !names.includes(main)) return UNREADABLE;
  const types = zip.read(zip.names[names.indexOf(CONTENT_TYPES)] ?? "")?.toString("utf8").toLowerCase() ?? "";
  // Written in another way than Excel and Word do, it could say something else than is read here.
  if (!types.includes("<types") || types.includes("&#")) return UNREADABLE;
  if (names.some((n) => /vbaproject|vbadata|(^|\/)(macrosheets|dialogsheets)\//.test(n)) || /macroenabled|vbaproject|macrosheet/.test(types)) return MACROS;
  if (names.some((n) => /(^|\/)activex\//.test(n) || (/(^|\/)embeddings\//.test(n) && !n.endsWith(".xlsx"))) || /oleobject|activex/.test(types)) return HOLDS_MORE;
  return null;
}

/** Whether a document of this type may be shown to an agent: what others charge us is ours, and one with no type nobody looked at. */
export function shareProblem(documentType: string): string | null {
  if (!documentType) return "Choose the document's type first.";
  return PRIVATE_TYPES.includes(documentType) ? `A document of the type ${documentTypeLabel(documentType)} shows what we pay: it is never shown to an agent.` : null;
}
export const PRIVATE_TYPES: readonly string[] = DOCUMENT_TYPES.filter((t) => t.endsWith("Charges"));

/** Where a file's bytes are kept: by the day first, so that the job that clears storage reads a few days and not all of it. */
export const agentFileKey = (day: string, agentCustomerId: string, id: string): string => `${day}/${agentCustomerId}/${id}`;

/** Which paper a public link names, and its token: /co-loading/agent-papers/<kind>/<id>/content?t=<token>[&download=1]. Null when it names none. */
export function paperAddress(requestUrl: string | undefined): { kind: "sent" | "shown"; id: string; token: string | null; download: boolean } | null {
  const url = new URL(requestUrl ?? "", "http://localhost");
  const [, , kind, id = ""] = url.pathname.split("/").filter(Boolean);
  return kind === "sent" || kind === "shown" ? { kind, id, token: url.searchParams.get("t"), download: url.searchParams.get("download") === "1" } : null;
}

/** The source_ref of the document an agent's file became. */
export const agentFileRef = (id: string): string => `agent:${id}`;

/** The name a file is filed under: one whose document type does not say what it is starts with it. */
export const filedName = (kind: string, fileName: string): string => (isAgentFileKind(kind) && AGENT_FILE_KINDS[kind].documentType === "Other" && !AGENT_FILE_KINDS[kind].label.startsWith("Other") ? `${AGENT_FILE_KINDS[kind].label} - ${fileName}` : fileName);
