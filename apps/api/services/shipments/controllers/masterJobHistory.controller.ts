import { api, type Query } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { MasterJobHistoryPage, MasterJobNote } from "../interfaces/interfaces";
import { masterJobHistoryService } from "../services/masterJobHistory.service";

interface MasterJobHistoryRequest {
  masterJobId: string;
  /** The `nextBefore` of the page before: the entries older than that one. */
  before?: Query<string>;
  /** Entries a page, 1-100; 50 when not given. */
  limit?: Query<number>;
}

/** A master job's history, a deleted one's too, the newest first. Everyone reads it; its cost lines only managers. */
export const masterJobHistory = api(
  { expose: true, auth: true, method: "GET", path: "/master-jobs/:masterJobId/history" },
  async ({ masterJobId, before, limit }: MasterJobHistoryRequest): Promise<MasterJobHistoryPage> => masterJobHistoryService.page(masterJobId, getAuthData()!, { before, limit }),
);

interface MasterJobNoteRequest {
  masterJobId: string;
  /** "" clears it. The limit in characters is the service's; MaxLen counts bytes. */
  note: string & MaxLen<8000>;
  /** The note the page showed: one a colleague changed since is not written over (code aborted). */
  expected: string & MaxLen<8000>;
}

/** Writes the hand-over note, on the Co-Loading sailing when the master job is one's. */
export const masterJobNoteSet = api(
  { expose: true, auth: true, method: "PUT", path: "/master-jobs/:masterJobId/note" },
  async ({ masterJobId, note, expected }: MasterJobNoteRequest): Promise<MasterJobNote> => masterJobHistoryService.setNote(masterJobId, note, expected, getAuthData()!),
);
