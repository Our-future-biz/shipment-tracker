import type { interfaces } from "@/lib/api/client";
import type { PillTone } from "@/components/Pill";

// The papers between us and a handling agent (Council Outlay 18, step 10; the server's rules: shipments lib/coLoadingAgentFile). Pure.

type Kind = interfaces.AgentFileKind;

/** What a file may be, as the server's AGENT_FILE_KINDS. */
export const FILE_KINDS: Record<"shipment" | "box", { value: Kind; label: string }[]> = {
  shipment: [
    { value: "hbl", label: "House B/L or its draft" },
    { value: "invoice", label: "Commercial Invoice" },
    { value: "packing", label: "Packing list" },
    { value: "dgd", label: "Dangerous Goods Declaration" },
    { value: "msds", label: "MSDS" },
    { value: "origin", label: "Certificate of origin" },
    { value: "cargo_photo", label: "Photo of the cargo" },
    { value: "other", label: "Other" },
  ],
  box: [
    { value: "mbl", label: "Master B/L copy" },
    { value: "manifest", label: "Manifest" },
    { value: "stuffing", label: "Stuffing photo" },
    { value: "box_other", label: "Other" },
  ],
};

export const FILE_NOTE_MAX = 300;
export const FILE_MAX_BYTES = 15 * 1024 * 1024;
const MAX_WORDS = "15 MB";
/** What the file picker offers; the server looks at the bytes. */
export const FILE_ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,.xlsx,.docx";
export const FILE_WORDS = `PDF, photo, Excel (.xlsx) or Word (.docx), at most ${MAX_WORDS} each.`;

/** Why a picked file is not sent, or null. */
export function fileProblem(file: { name: string; size: number }): string | null {
  if (file.size === 0) return "the file is empty";
  if (file.size > FILE_MAX_BYTES) return `the file is larger than ${MAX_WORDS}`;
  const ext = /\.[a-z0-9]+$/i.exec(file.name)?.[0].toLowerCase() ?? "";
  return FILE_ACCEPT.split(",").includes(ext) ? null : "only a PDF, a photo, .xlsx or .docx can be sent";
}

export const FILE_STATUS: Record<interfaces.AgentFile["status"], { text: string; tone: PillTone }> = {
  waiting: { text: "Waiting for our answer", tone: "amber" },
  accepted: { text: "Accepted", tone: "green" },
  refused: { text: "Refused", tone: "red" },
};

/** What a file is of: "CZLCL00000191", "The box"; with `named`, for a page of several sailings, "The box of WEEK 2". */
export function filePlace(f: { shipmentId: string | null; jobNumber: string; sailing: { name: string } | null }, named = false): string {
  if (f.shipmentId) return f.jobNumber || "(no number yet)";
  return named && f.sailing ? `The box of ${f.sailing.name}` : "The box";
}

/** Photos are many and need no questions: they are accepted as they are, several at once. */
export const isPhoto = (kind: Kind): boolean => kind === "cargo_photo" || kind === "stuffing";

/** Whether a file belongs on this sailing's page: it is of the box, or of a shipment in it. */
export const isOfSailing = (f: { shipmentId: string | null; sailing: { id: string } | null }, sailingId: string, shipmentIds: readonly string[]): boolean =>
  f.shipmentId ? shipmentIds.includes(f.shipmentId) : f.sailing?.id === sailingId;
