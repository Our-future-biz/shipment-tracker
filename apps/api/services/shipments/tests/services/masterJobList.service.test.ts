import { beforeEach, describe, expect, it, vi } from "vitest";

// The list of master jobs (MJ30-0283, MJ30-0284): it held the 1,000 newest and said nothing of the rest, so an older
// one was in neither the list, its search nor its export. Run against stand-ins for the repositories.
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("~encore/clients", () => ({ customers: {}, invoicing: {} }));
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ serviceActor: vi.fn() }));
vi.mock("../../../../lib/companyUsers", () => ({ companyUsers: vi.fn(), userEmailOf: vi.fn() }));
vi.mock("../../db/db", () => ({ db: {} }));
vi.mock("../../services/shipment.service", () => ({ shipmentService: {} }));
vi.mock("../../repositories/masterJob.repository", () => ({ masterJobRepository: { listAll: vi.fn() } }));
vi.mock("../../repositories/masterJobHouseKinds.repository", () => ({ masterJobHouseKindsRepository: { ofCompany: vi.fn() } }));
vi.mock("../../services/masterJobState.service", () => {
  const standing = { state: { stage: "booked", reached: 0, of: 0 }, marks: [], containerNumbers: [], houseNumbers: [], sailing: null };
  return { standingOfNew: () => standing, masterJobStandings: async (rows: { id: string }[]) => new Map(rows.map((r) => [r.id, standing])) };
});

import { masterJobRepository } from "../../repositories/masterJob.repository";
import { masterJobHouseKindsRepository } from "../../repositories/masterJobHouseKinds.repository";
import { masterJobService } from "../../services/masterJob.service";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const at = new Date("2026-12-25T10:00:00Z");
const row = (n: number) => ({ id: `m${n}`, companyId: COMPANY, mczNumber: `MCZ${String(n).padStart(8, "0")}`, freightMode: "", pol: "", pod: "", createdAt: at, updatedAt: at, deletedAt: null });

beforeEach(() => {
  vi.mocked(masterJobRepository.listAll).mockResolvedValue([]);
  vi.mocked(masterJobHouseKindsRepository.ofCompany).mockResolvedValue(new Map());
});

describe("the list of master jobs", () => {
  it("holds every one of them, past the first thousand, in the order read", async () => {
    vi.mocked(masterJobRepository.listAll).mockResolvedValue(Array.from({ length: 3000 }, (_, i) => row(3000 - i)) as never);
    const list = await masterJobService.list(COMPANY);
    expect(list).toHaveLength(3000);
    expect(list[0]!.mczNumber).toBe("MCZ00003000");
    expect(list.at(-1)!.mczNumber).toBe("MCZ00000001");
    expect(masterJobRepository.listAll).toHaveBeenCalledWith(COMPANY);
    expect(masterJobHouseKindsRepository.ofCompany).toHaveBeenCalledWith(COMPANY);
  });

  it("counts the shipments of every kind on a master job, and tells their Load Types and mode", async () => {
    vi.mocked(masterJobRepository.listAll).mockResolvedValue([row(2), row(1)] as never);
    vi.mocked(masterJobHouseKindsRepository.ofCompany).mockResolvedValue(
      new Map([
        [
          "m2",
          [
            { loadType: "Consolidation", freightMode: "Sea Freight", tradeDirection: "Domestic", status: "Booked", shipments: 3 },
            { loadType: "Consolidation", freightMode: "Sea Freight", tradeDirection: "Domestic", status: "Arrived", shipments: 2 },
          ],
        ],
      ]),
    );
    const [two, one] = await masterJobService.list(COMPANY);
    expect(two).toMatchObject({ shipmentCount: 5, houseLoadTypes: ["Consolidation"], houseFreightMode: "Sea Freight", houseTradeDirection: "Domestic" });
    expect(one).toMatchObject({ shipmentCount: 0, houseLoadTypes: [], houseFreightMode: "", houseTradeDirection: "" });
  });
});
