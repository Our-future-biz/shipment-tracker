import { beforeEach, describe, expect, it, vi } from "vitest";

// A POD from the customer's tracking link (Owl Council 3, S5), as the raw endpoint hands it out: the link's token and
// the POD's id are read from the path, a POD the service does not hand out answers 404, and a file always goes as a
// download - a PDF too, which a browser would else open inline. The Encore runtime isn't loaded under vitest: api()
// and api.raw() hand back the handler.
const links = vi.hoisted(() => ({ podContent: vi.fn() }));
vi.mock("encore.dev/api", async () => ({
  ...(await import("../../../lib/tests/encoreApi.stub")),
  api: Object.assign((_opts: unknown, handler: unknown) => handler, { raw: (_opts: unknown, handler: unknown) => handler }),
}));
vi.mock("~encore/auth", () => ({ getAuthData: vi.fn() }));
vi.mock("../services/customerLink.service", () => ({ customerLinkService: links }));

import { APIError } from "encore.dev/api";
import { publicShipmentPod } from "../controllers/customerLink.controller";

const TOKEN = "Zr4tK2-token";
const POD = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c11";
type Raw = (req: { url?: string }, resp: unknown) => Promise<void>;
const fakeResponse = () => {
  const sent = { status: 0, headers: {} as Record<string, unknown>, body: undefined as unknown };
  return {
    sent,
    resp: {
      writeHead: (status: number, headers: Record<string, unknown>) => {
        sent.status = status;
        sent.headers = headers;
      },
      end: (body?: unknown) => {
        sent.body = body;
      },
    },
  };
};
const ask = async (url: string) => {
  const { sent, resp } = fakeResponse();
  await (publicShipmentPod as unknown as Raw)({ url }, resp);
  return sent;
};

beforeEach(() => vi.clearAllMocks());

describe("a POD from the customer's tracking link", () => {
  it("reads the token and the POD's id from the path, and hands the file out as a download, a PDF too", async () => {
    const pdf = { fileName: "POD TCZ2026000017.pdf", fileType: "application/pdf", buffer: Buffer.from("%PDF-1.7") };
    links.podContent.mockResolvedValue(pdf);
    const sent = await ask(`/public/shipment-status/${TOKEN}/pods/${POD}?x=1`);
    expect(links.podContent).toHaveBeenCalledWith(TOKEN, POD);
    expect(sent.status).toBe(200);
    expect(sent.headers).toMatchObject({ "Content-Type": "application/octet-stream", "Content-Disposition": "attachment; filename*=UTF-8''POD%20TCZ2026000017.pdf", "X-Content-Type-Options": "nosniff" });
    expect(sent.body).toBe(pdf.buffer);
  });

  it("answers 404 for a POD the link does not hand out, or a link that is invalid, revoked or expired", async () => {
    links.podContent.mockResolvedValue(null);
    const sent = await ask(`/public/shipment-status/${TOKEN}/pods/${POD}`);
    expect(sent).toMatchObject({ status: 404, body: "Not found" });
  });

  it("answers 429 with a plain sentence for a link asked too often, and lets any other failure through", async () => {
    links.podContent.mockRejectedValue(APIError.resourceExhausted("Please wait a minute"));
    expect(await ask(`/public/shipment-status/${TOKEN}/pods/${POD}`)).toMatchObject({ status: 429, body: "Please wait a minute" });
    links.podContent.mockRejectedValue(new Error("database is down"));
    await expect(ask(`/public/shipment-status/${TOKEN}/pods/${POD}`)).rejects.toThrow("database is down");
  });

  it("asks with nothing for what the path does not carry, and answers 404", async () => {
    links.podContent.mockResolvedValue(null);
    expect(await ask("/public/shipment-status")).toMatchObject({ status: 404 });
    expect(links.podContent).toHaveBeenCalledWith("", "");
  });
});
