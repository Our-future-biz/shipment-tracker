import { describe, expect, it } from "vitest";
import { APIError, ErrCode } from "./api";
import { sendHeld as sendHeldOf, type HeldRequest } from "./heldSaves";

type Request = HeldRequest & Record<string, unknown>;
type Send = (request: Request) => Promise<Record<string, string>>;
const sendHeld = (id: string, request: Request, send: Send) => sendHeldOf(id, request, send, (record) => record);

/** A server with one record: refuses a comma and a save held to another value than it has, and stores with no spaces. */
function serverWith(stored: Record<string, string>) {
  return async ({ expected = {}, ...data }: Request) => {
    const changed = Object.keys(expected).filter((f) => f in data && expected[f] !== stored[f]).map((field) => ({ field, now: stored[field] }));
    if (changed.length > 0) throw new APIError(409, { code: ErrCode.Aborted, message: "changed meanwhile", details: { changed } });
    if (Object.values(data).some((v) => String(v).includes(","))) throw new APIError(400, { code: ErrCode.InvalidArgument, message: "no number" });
    for (const [k, v] of Object.entries(data)) stored[k] = v == null ? "" : String(v).replace(/\s/g, "");
    return { ...stored };
  };
}

describe("a value typed over one the server saved in other words", () => {
  const save = (from: string, to: string): Request => ({ pcs: to, expected: { pcs: from } });

  it("is saved, three in a row", async () => {
    const stored = { pcs: "" };
    const send = serverWith(stored);
    await sendHeld("f", save("", "1 000"), send);
    await sendHeld("f", save("1 000", "1 200"), send);
    await sendHeld("f", save("1 200", "1 300"), send);
    expect(stored.pcs).toBe("1300");
    // Opened again on the value as it is stored.
    await sendHeld("f", save("1300", "1400"), send);
    expect(stored.pcs).toBe("1400");
  });

  it("is saved after a refused one between them", async () => {
    const stored = { pcs: "" };
    const send = serverWith(stored);
    await sendHeld("g", save("", "1 000"), send);
    await expect(sendHeld("g", save("1 000", "1,2"), send)).rejects.toThrow("no number");
    await sendHeld("g", save("1,2", "1200"), send);
    expect(stored.pcs).toBe("1200");
  });

  it("is still refused when a colleague changed it in between, and taken once their value was seen", async () => {
    const stored = { pcs: "" };
    const send = serverWith(stored);
    await sendHeld("h", save("", "1 000"), send);
    stored.pcs = "77";
    await expect(sendHeld("h", save("1 000", "1200"), send)).rejects.toThrow("changed meanwhile");
    expect(stored.pcs).toBe("77");
    await sendHeld("h", save("77", "1200"), send);
    expect(stored.pcs).toBe("1200");
  });

  it("counts a field emptied along with it, but not one a colleague changed", async () => {
    const answers = [{ procedure: "Import", office: "" }, { procedure: "Export", office: "Brno" }];
    const seen: Request[] = [];
    const send: Send = async (request) => {
      seen.push(request);
      return answers[seen.length - 1] ?? {};
    };
    await sendHeld("i", { procedure: "Import", expected: { procedure: "T1", office: "Praha" } }, send);
    await sendHeld("i", { procedure: "Export", expected: { procedure: "Import", office: "Praha" } }, send);
    expect(seen[1]!.expected).toEqual({ procedure: "Import", office: "" });
    await sendHeld("i", { office: "Plzen", expected: { office: "Praha" } }, send);
    expect(seen[2]!.expected).not.toEqual({ office: "Brno" });
  });
});

describe("a value corrected after the person's own refused save", () => {
  it("is saved, also after two refused ones", async () => {
    const stored = { volume: "10" };
    const send = serverWith(stored);
    await expect(sendHeld("a", { volume: "12,5", expected: { volume: "10" } } as Request, send)).rejects.toThrow("no number");
    await expect(sendHeld("a", { volume: "12,6", expected: { volume: "12,5" } } as Request, send)).rejects.toThrow("no number");
    await sendHeld("a", { volume: "12.6", expected: { volume: "12,6" } } as Request, send);
    expect(stored.volume).toBe("12.6");
    await sendHeld("a", { volume: "13", expected: { volume: "12.6" } } as Request, send);
    expect(stored.volume).toBe("13");
  });

  it("is still refused when a colleague changed the field meanwhile", async () => {
    const stored = { volume: "10" };
    const send = serverWith(stored);
    await expect(sendHeld("b", { volume: "12,5", expected: { volume: "10" } } as Request, send)).rejects.toThrow("no number");
    stored.volume = "99";
    await expect(sendHeld("b", { volume: "12.5", expected: { volume: "12,5" } } as Request, send)).rejects.toThrow("changed meanwhile");
    expect(stored.volume).toBe("99");
  });

  it("does not forget a refused field over a save of another one", async () => {
    const stored = { volume: "10", vessel: "" };
    const send = serverWith(stored);
    await expect(sendHeld("c", { volume: "1,5", expected: { volume: "10" } } as Request, send)).rejects.toThrow("no number");
    await sendHeld("c", { vessel: "ALFA", expected: { vessel: "" } } as Request, send);
    await sendHeld("c", { volume: "1.5", expected: { volume: "1,5" } } as Request, send);
    expect(stored).toEqual({ volume: "1.5", vessel: "ALFA" });
  });

  it("goes back to the company the field was linked to", async () => {
    const stored = { shipper: "Alfa", shipperId: "c1" };
    const send = serverWith(stored);
    await expect(sendHeld("d", { shipper: "Be,ta", shipperId: null, expected: { shipperId: "c1" } } as Request, send)).rejects.toThrow("no number");
    await sendHeld("d", { shipper: "Beta", shipperId: null, expected: { shipperId: "", shipper: "Be,ta" } } as Request, send);
    expect(stored).toEqual({ shipper: "Beta", shipperId: "" });
  });

  it("tells the caller what the save was held to, for the same asked again", async () => {
    const send = serverWith({ bol: "OLD" });
    await expect(sendHeld("e", { bol: "X,1", expected: { bol: "OLD" } } as Request, send)).rejects.toThrow();
    const request = { bol: "X,2", expected: { bol: "X,1" } } as Request;
    await expect(sendHeld("e", request, send)).rejects.toThrow("no number");
    expect(request.expected).toEqual({ bol: "OLD" });
  });
});

describe("a save whose answer was lost", () => {
  it("lets the next edit through when the server had stored it, and only then", async () => {
    const stored = { vessel: "A" };
    const send = serverWith(stored);
    const lost: Send = async (request) => {
      await send(request);
      throw new TypeError("Failed to fetch");
    };
    await expect(sendHeld("lost", { vessel: "B", expected: { vessel: "A" } }, lost)).rejects.toThrow("Failed to fetch");
    // Read again, the page shows B: C typed over it is nobody else's change.
    await sendHeld("lost", { vessel: "C", expected: { vessel: "B" } }, send);
    expect(stored.vessel).toBe("C");

    await expect(sendHeld("lost", { vessel: "D", expected: { vessel: "C" } }, lost)).rejects.toThrow("Failed to fetch");
    stored.vessel = "COLLEAGUE";
    await expect(sendHeld("lost", { vessel: "E", expected: { vessel: "D" } }, send)).rejects.toThrow("changed meanwhile");
    expect(stored.vessel).toBe("COLLEAGUE");
  });
});
