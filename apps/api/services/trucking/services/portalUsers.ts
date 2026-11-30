import { portalRepository } from "../repositories/portal.repository";

/**
 * Whether the haulier has a portal user who can log in: it then answers in the portal, and its orders
 * carry no link (D27). One who never used the invitation has no password and cannot (Test Council
 * S10-08: adding such a user took the link off every later order, and the haulier could neither
 * confirm nor upload a POD). The trip page says so with the same rule (TripDetail.haulierUsesPortal).
 */
export async function hasPortalUsers(companyId: string, haulierCustomerId: string): Promise<boolean> {
  return (await portalRepository.usersOf(companyId, haulierCustomerId)).some((u) => u.status === "ACTIVE" && !!u.passwordHash);
}
