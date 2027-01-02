import { describe, expect, it } from "vitest";
import { APIError, ErrCode } from "@/lib/api/client";
import { missingContainers } from "./missingContainers";

const refused = (details?: unknown) => new APIError(400, { code: ErrCode.FailedPrecondition, message: "refused", details });

describe("missingContainers", () => {
  it("reads the containers a Full Load asks about, and nothing of any other refusal", () => {
    const missing = [{ containerNumber: "MSCU1234566", jobNumber: "CZFCL00000001" }];
    expect(missingContainers(refused({ missingOnShipments: missing }))).toEqual(missing);
    expect(missingContainers(refused({ missingOnShipments: [] }))).toBeNull();
    expect(missingContainers(refused())).toBeNull();
    expect(missingContainers(new Error("network"))).toBeNull();
  });
});
