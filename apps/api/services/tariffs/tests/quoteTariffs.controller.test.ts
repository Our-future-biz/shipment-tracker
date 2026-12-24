import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_: unknown, handler: unknown) => handler }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ companyID: "company-1" }) }));
vi.mock("../services/oceanTariff.service", () => ({ oceanTariffService: { offers: vi.fn() } }));
vi.mock("../services/railTariff.service", () => ({ railTariffService: { offers: vi.fn() } }));
vi.mock("../services/collectionTariff.service", () => ({ collectionTariffService: { offers: vi.fn() } }));
// The versions and rates a check reads: each select answers with the next list.
const db = vi.hoisted(() => ({ returned: [] as unknown[][] }));
vi.mock("../db/db", () => {
  const chain: Record<string, unknown> = {};
  for (const step of ["select", "from", "innerJoin"]) chain[step] = () => chain;
  chain.where = async () => db.returned.shift() ?? [];
  return { db: chain };
});

import { APIError } from "encore.dev/api";
import { _quoteTariffOffers, _quoteTariffRefs } from "../controllers/_quoteTariffs.controller";
import { collectionTariffService } from "../services/collectionTariff.service";
import { railTariffService } from "../services/railTariff.service";

const V1 = "11111111-1111-4111-8111-111111111111";
const V2 = "22222222-2222-4222-8222-222222222222";
const R1 = "33333333-3333-4333-8333-333333333333";
const tariff = { deletedAt: null, ports: ["DEHAM"], directions: ["import"], freightModes: [] };
const version = (id: string, over: object = {}) => ({ version: { id, tariffId: "t1", status: "active", validFrom: "2026-01-01", validTo: "2026-12-31", ...over }, tariff });

beforeEach(() => {
  db.returned = [];
});

describe("the tariffs of a quote's lines overnight", () => {
  const check = async (refs: string[]) => (await _quoteTariffRefs({ date: "2026-12-24", refs })).checks;

  it("hold when they start later than the day, and say so", async () => {
    db.returned = [[version(V1, { validFrom: "2027-01-01", validTo: "2027-12-31" }), version(V2)]];
    const [later, now] = await check([`ocean:${V1}:${R1}`, `ocean:${V2}:${R1}`]);
    expect(later).toMatchObject({ valid: true, startsLater: true, validFrom: "2027-01-01", validTo: "2027-12-31" });
    expect(now).toMatchObject({ valid: true, startsLater: false });
  });

  it("do not hold once their last day has passed, or when replaced or gone", async () => {
    db.returned = [[version(V1, { validTo: "2026-12-23" }), version(V2, { status: "superseded" })]];
    const [ended, replaced, gone] = await check([`collection:${V1}`, `collection:${V2}`, `collection:${R1}`]);
    expect([ended!.valid, replaced!.valid, gone!.valid]).toEqual([false, false, false]);
    expect(gone).toMatchObject({ tariffId: null, ports: [], directions: [], freightModes: [] });
  });

  it("say what the tariff is for now, and a rail rate's own dates", async () => {
    db.returned = [[version(V1)], [{ id: R1, validFrom: "2026-12-28", validTo: "2026-12-30" }]];
    expect(await check([`rail:${V1}:${R1}`])).toEqual([
      { ref: `rail:${V1}:${R1}`, tariffId: "t1", valid: true, startsLater: true, validFrom: "2026-12-28", validTo: "2026-12-30", ports: ["DEHAM"], directions: ["import"], freightModes: [] },
    ]);
  });
});

describe("the offers of a quote's route overnight", () => {
  it("tell which tariffs gave none and why", async () => {
    const refusals = [{ tariffId: "t1", reason: "our hub for Air is not set in Tariffs" }];
    vi.mocked(collectionTariffService.offers).mockResolvedValue({ offers: [], refused: refusals[0]!.reason, refusals } as never);
    await expect(_quoteTariffOffers({ collection: {} as never })).resolves.toEqual({ offers: [], refused: refusals[0]!.reason, refusals });
    vi.mocked(railTariffService.offers).mockResolvedValue({ offers: [] } as never);
    await expect(_quoteTariffOffers({ rail: {} as never })).resolves.toEqual({ offers: [], refused: null, refusals: [] });
    vi.mocked(railTariffService.offers).mockRejectedValue(APIError.invalidArgument("This port has no rail tariffs"));
    await expect(_quoteTariffOffers({ rail: {} as never })).resolves.toEqual({ offers: [], refused: "This port has no rail tariffs", refusals: [] });
  });
});
