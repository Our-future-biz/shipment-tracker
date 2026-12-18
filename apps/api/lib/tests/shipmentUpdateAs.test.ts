import { beforeEach, describe, expect, it, vi } from "vitest";

// The identity an outbox row is sent with: its acting user as they are now.
vi.mock("encore.dev/api", () => import("./encoreApi.stub"));
vi.mock("~encore/clients", () => ({ auth: { userLookup: vi.fn() }, shipments: { shipmentUpdate: vi.fn() } }));

import { auth } from "~encore/clients";
import { actingAuthNow } from "../outbox/shipmentUpdateAs";

const lookup = vi.mocked(auth.userLookup);
const row = (actingUserId: string) => ({ companyId: "c1", actingUserId, actingRole: "user" });

beforeEach(() => vi.clearAllMocks());

describe("who an owed call is made as", () => {
  it("is the acting user with the role they have now", async () => {
    lookup.mockResolvedValue({ users: [{ id: "jan", role: "manager" }] } as never);
    await expect(actingAuthNow(row("jan"))).resolves.toEqual({ userID: "jan", companyID: "c1", role: "manager" });
  });

  it("is refused for a user who is gone", async () => {
    lookup.mockResolvedValue({ users: [] } as never);
    await expect(actingAuthNow(row("jan"))).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("is refused the same way for a row that names nobody, without looking an empty id up", async () => {
    await expect(actingAuthNow(row(""))).rejects.toMatchObject({ code: "permission_denied" });
    expect(lookup).not.toHaveBeenCalled();
  });
});
