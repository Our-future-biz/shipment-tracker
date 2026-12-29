import type { Branch } from "@/hooks/useOrgUnits";
import { isAgentAccount } from "@/lib/agentAccount";
import { isWarehouseHand } from "@/lib/warehouseHand";

/** Whom a new notice is for, each list empty for "All". */
export interface NoticeAudienceLists {
  countryCodes: string[];
  branchIds: string[];
  departmentIds: string[];
}

interface Colleague {
  id: string;
  role: string;
  departmentId: string | null;
  branchId: string | null;
}

export interface NoticeReach {
  /** No colleague is addressed at all. */
  nobody: boolean;
  /** The chosen countries, branches and departments through which nobody is addressed (their codes and ids). */
  empty: string[];
}

const anyOrAll = (wanted: readonly string[], own: string | null) => !wanted.length || (!!own && wanted.includes(own));

/**
 * Whom a notice would reach among the company's users, by the server's rule (isAddressedTo and readReceipts
 * in apps/api/services/auth): a user's country is their branch's, the author is not counted, and neither is
 * a warehouse or an agent's account, which has no noticeboard. Only told to the author; nothing is refused for it.
 */
export function noticeReach(audience: NoticeAudienceLists, authorId: string | undefined, users: readonly Colleague[], branches: readonly Branch[]): NoticeReach {
  const addressed = users
    .filter((u) => u.id !== authorId && !isWarehouseHand(u) && !isAgentAccount(u))
    .map((u) => {
      const branch = branches.find((b) => b.id === u.branchId);
      return { departmentId: u.departmentId, branchId: branch?.id ?? null, countryCode: branch?.countryCode ?? null };
    })
    .filter((p) => anyOrAll(audience.countryCodes, p.countryCode) && anyOrAll(audience.branchIds, p.branchId) && anyOrAll(audience.departmentIds, p.departmentId));
  return {
    nobody: !addressed.length,
    empty: [
      ...audience.countryCodes.filter((code) => !addressed.some((p) => p.countryCode === code)),
      ...audience.branchIds.filter((id) => !addressed.some((p) => p.branchId === id)),
      ...audience.departmentIds.filter((id) => !addressed.some((p) => p.departmentId === id)),
    ],
  };
}
