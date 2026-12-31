import { api } from "encore.dev/api";
import type { MaxLen, MinLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { authService } from "../services/auth.service";

/** A handling agent changes its own password; every other session of it ends, and `token` goes on here. */
export const ownPassword = api(
  { expose: true, auth: true, method: "POST", path: "/auth/me/password", sensitive: true },
  async ({ current, next }: { current: string & MinLen<1> & MaxLen<1000>; next: string & MaxLen<1000> }): Promise<{ token: string }> => {
    const { userID, homeCompanyID, companyID } = getAuthData()!;
    return { token: await authService.changeOwnPassword(userID, homeCompanyID ?? companyID, current, next) };
  },
);
