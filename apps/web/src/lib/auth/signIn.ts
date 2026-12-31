/** Said when no answer of the API came: no connection, or a page of something in between (a gateway). */
export const SIGN_IN_UNREACHABLE = "Not signed in: the server could not be reached. Check your connection and try again.";

/**
 * Asks the API to sign in: with e-mail and password, or with the code a handling agent was e-mailed after those. Throws an Error whose message is for the user: the API's own sentence when it
 * refused, else that it could not be reached - never the browser's words, nor a guess about the password.
 */
export async function signIn<Answer>(url: string, given: { email: string; password: string } | { token: string; code: string }): Promise<Answer> {
  let ok: boolean;
  let data: unknown;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(given),
    });
    ok = res.ok;
    data = await res.json();
  } catch {
    throw new Error(SIGN_IN_UNREACHABLE);
  }
  if (ok) return data as Answer;
  const message = (data as { message?: unknown } | null)?.message;
  throw new Error(typeof message === "string" && message ? message : SIGN_IN_UNREACHABLE);
}
