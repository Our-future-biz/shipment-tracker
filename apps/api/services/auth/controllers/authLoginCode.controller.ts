import { api } from "encore.dev/api";
import type { MaxLen, MinLen } from "encore.dev/validate";
import { authService, type SessionUser } from "../services/auth.service";

/**
 * The second half of a handling agent's sign-in: the code e-mailed after the right password. Public, like the first:
 * it checks the token that answered the password, and the code.
 */
export const authLoginCode = api(
  { expose: true, auth: false, method: "POST", path: "/auth/login/code", sensitive: true },
  async ({ token, code }: { token: string & MinLen<1> & MaxLen<100>; code: string & MinLen<1> & MaxLen<20> }): Promise<{ token: string; user: SessionUser }> => authService.loginWithCode(token, code),
);
