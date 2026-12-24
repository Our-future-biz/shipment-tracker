import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { readOneFile } from "../lib/readableFile";
import type { MinLen } from "encore.dev/validate";
import { extractQuoteFromFile } from "../services/extraction.service";
import type { ExtractionResult } from "../interfaces/interfaces";

interface ExtractQuoteRequest {
  fileBase64: string & MinLen<1>;
  fileName: string & MinLen<1>;
}

export const extractQuote = api(
  { expose: true, auth: true, method: "POST", path: "/extraction/quote", bodyLimit: 50 * 1024 * 1024 },
  async (req: ExtractQuoteRequest): Promise<ExtractionResult> => {
    return readOneFile(getAuthData()!.userID, req, extractQuoteFromFile);
  },
);
