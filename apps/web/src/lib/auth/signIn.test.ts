import { afterEach, describe, expect, it, vi } from "vitest";
import { SIGN_IN_UNREACHABLE, signIn } from "./signIn";

const answer = (status: number, body: string) => vi.stubGlobal("fetch", async () => new Response(body, { status }));
const attempt = () => signIn("http://api.test/auth/login", { email: "a@b.cz", password: "x" });

describe("signing in", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("gives the API's answer, and its own sentence when it refuses", async () => {
    answer(200, '{"token":"t"}');
    await expect(attempt()).resolves.toEqual({ token: "t" });
    answer(401, '{"code":"unauthenticated","message":"Invalid email or password"}');
    await expect(attempt()).rejects.toThrow("Invalid email or password");
  });

  it("says the server could not be reached when nothing, or nothing of the API's, answered", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(attempt()).rejects.toThrow(SIGN_IN_UNREACHABLE);
    answer(502, "<html>Bad gateway</html>");
    await expect(attempt()).rejects.toThrow(SIGN_IN_UNREACHABLE);
  });
});
