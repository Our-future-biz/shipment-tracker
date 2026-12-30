import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { MasterJobReadingKept, MasterJobReadingPreview } from "../interfaces/interfaces";
import { masterJobReadingService as service } from "../services/masterJobReading.service";

interface MasterJobReadingPreviewRequest {
  masterJobId: string;
  /** What document reading got from the notice. */
  extracted: Record<string, string>;
}

/** What a carrier's notice says about a master job and its containers, for a person to tick. Nothing is kept yet. */
export const masterJobReadingPreview = api(
  { expose: true, auth: true, method: "POST", path: "/master-jobs/:masterJobId/reading/preview" },
  async ({ masterJobId, extracted }: MasterJobReadingPreviewRequest): Promise<MasterJobReadingPreview> => service.preview(masterJobId, getAuthData()!, extracted),
);

interface NoticeFile {
  fileName: string;
  fileType: string;
  contentBase64: string;
}

interface MasterJobReadingKeepRequest extends MasterJobReadingPreviewRequest {
  /** The keys of the items ticked, as the preview gave them: one that has changed since refuses it all (aborted). */
  keys: string[] & MaxLen<500>;
  /** The notice itself, when it was a file: filed once, on the master job, as a Carrier notice. */
  file?: NoticeFile;
}

/** Keeps the ticked items on the master job, its containers and their shipments. */
export const masterJobReadingKeep = api(
  { expose: true, auth: true, method: "POST", path: "/master-jobs/:masterJobId/reading/keep", bodyLimit: 50 * 1024 * 1024 },
  async ({ masterJobId, ...input }: MasterJobReadingKeepRequest): Promise<MasterJobReadingKept> => service.keep(masterJobId, getAuthData()!, input),
);
