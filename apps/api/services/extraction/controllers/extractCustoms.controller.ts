import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { readOneFile } from "../lib/readableFile";
import type { MinLen } from "encore.dev/validate";
import { extractCustomsFromFile } from "../services/extraction.service";
import type { ExtractionResult } from "../interfaces/interfaces";

interface ExtractCustomsRequest {
  fileBase64: string & MinLen<1>;
  fileName: string & MinLen<1>;
}

export const extractCustoms = api(
  { expose: true, auth: true, method: "POST", path: "/extraction/customs", bodyLimit: 50 * 1024 * 1024 },
  async (req: ExtractCustomsRequest): Promise<ExtractionResult> => {
    return readOneFile(getAuthData()!.userID, req, extractCustomsFromFile);
  },
);
