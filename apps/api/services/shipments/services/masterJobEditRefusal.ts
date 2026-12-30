import { APIError, ErrCode } from "encore.dev/api";
import { masterJobService, type MasterJobEditor } from "./masterJob.service";

/** Why the person can't change what is every shipment's of the master job, in words; "" when they may (D21). */
export async function masterJobEditRefusal(masterJobId: string, companyId: string, editor: MasterJobEditor): Promise<string> {
  try {
    await masterJobService.assertMayChangeEveryHouse(masterJobId, companyId, editor);
    return "";
  } catch (err) {
    if (err instanceof APIError && err.code === ErrCode.PermissionDenied) return err.message;
    throw err;
  }
}
