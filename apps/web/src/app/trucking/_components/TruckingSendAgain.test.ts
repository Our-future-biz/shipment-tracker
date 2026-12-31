import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { APIError, ErrCode } from "@/lib/api";

const refusal = new APIError(400, { code: ErrCode.InvalidArgument, message: "Pick a company", details: null });
vi.mock("@/hooks/useSendAgain", () => ({ useTruckingUnsent: () => ({ updates: [], readFailed: true, readError: refusal, readAgain: vi.fn(), sendAgain: { isPending: false } }) }));
vi.mock("@/lib/toast", () => ({ useToast: () => ({}) }));

import { TruckingSendAgain } from "./TruckingSendAgain";

const html = (manager: boolean) => renderToStaticMarkup(createElement(TruckingSendAgain, { consignmentId: "c1", manager })).replaceAll("<!-- -->", "");

describe("a consignment's updates that were not sent", () => {
  it("are said to a manager as not read, with Retry, when they could not be read", () => {
    expect(html(true)).toMatch(/Could not load the updates that were not sent - Pick a company.*Retry/);
    expect(html(false)).toBe("");
  });
});
