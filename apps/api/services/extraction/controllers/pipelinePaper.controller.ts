import { api } from "encore.dev/api";
import type { Min, MinLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { readPaper } from "../services/pipeline.service";
import type { HblDocument } from "../interfaces/interfaces";

interface PipelinePaperRequest {
  sessionId: string & MinLen<1>;
  /** Its place among the pre-alert's papers (PrepareResult.papers) */
  index: number & Min<0>;
}

/** The pages of one invoice or packing list of a pre-alert, as a file. */
export const pipelinePaper = api(
  { expose: true, auth: true, method: "POST", path: "/extraction/pipeline/paper" },
  async (req: PipelinePaperRequest): Promise<HblDocument> => {
    const { companyID, userID } = getAuthData()!;
    return readPaper(req.sessionId, req.index, { companyId: companyID, userId: userID });
  },
);
