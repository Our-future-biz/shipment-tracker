import { api } from "encore.dev/api";
import type { MaxLen, MinLen } from "encore.dev/validate";
import { requireRole } from "../../../lib/rbac";
import type { PasswordLinkInfo, PasswordLinkMade } from "../interfaces/interfaces";
import { authService } from "../services/auth.service";

// How a handling agent gets a password only it knows (Council Outlay 18, S1): one of us makes a one-time link and
// sends it on; the page it opens sets the password.

/** Managers and admins, for an agent's account of their own company: the password it had stops working. */
export const userPasswordLink = api(
  { expose: true, auth: true, method: "POST", path: "/auth/users/:id/password-link", sensitive: true },
  async ({ id }: { id: string }): Promise<PasswordLinkMade> => {
    const actor = requireRole("admin", "manager");
    return authService.newPasswordLink(id, actor.companyID, actor);
  },
);

// The two calls of the link's page are public: the token in the body (32 random bytes, 72 hours, used once) is the
// check. It is sent in the body, not the address, so no log of addresses holds it.
type LinkToken = string & MinLen<1> & MaxLen<100>;

export const passwordLinkRead = api(
  { expose: true, auth: false, method: "POST", path: "/auth/password-link", sensitive: true },
  async ({ token }: { token: LinkToken }): Promise<PasswordLinkInfo> => authService.passwordLinkInfo(token),
);

export const passwordLinkUse = api(
  { expose: true, auth: false, method: "POST", path: "/auth/password-link/use", sensitive: true },
  async ({ token, password }: { token: LinkToken; password: string & MaxLen<1000> }): Promise<{ ok: boolean }> => {
    await authService.setPasswordByLink(token, password);
    return { ok: true };
  },
);
