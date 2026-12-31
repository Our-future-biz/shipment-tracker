import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { APIError, ErrCode } from "@/lib/api";

const refusal = new APIError(400, { code: ErrCode.InvalidArgument, message: "Pick a company", details: null });
vi.mock("@/hooks/useSendAgain", () => ({ useGateUnsent: () => ({ unsent: null, readFailed: true, readError: refusal, readAgain: vi.fn(), sendAgain: { isPending: false } }) }));
vi.mock("@/lib/toast", () => ({ useToast: () => ({}) }));

import { GateSendAgain } from "./GateSendAgain";

const html = (manager: boolean) => renderToStaticMarkup(createElement(GateSendAgain, { movementId: "m1", manager })).replaceAll("<!-- -->", "");

describe("what a gate record could not send", () => {
  it("is said to a manager as not read, with Retry, when it could not be read", () => {
    expect(html(true)).toMatch(/Could not load what was not sent - Pick a company.*Retry/);
    expect(html(false)).toBe("");
  });
});
