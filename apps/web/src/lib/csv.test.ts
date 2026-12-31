import { afterEach, describe, expect, it, vi } from "vitest";
import { csvNumber, csvTable, csvText, downloadCsv } from "./csv";

describe("csvTable", () => {
  interface Row { name: string; cost: number | null; pcs: string }
  const cols = [
    { title: "Name", text: (r: Row) => r.name },
    { title: "Cost", align: "right", text: (r: Row) => (r.cost === null ? "—" : `${r.cost.toLocaleString("en-US")} CZK`), money: (r: Row) => (r.cost === null ? null : { amount: r.cost, currency: "CZK" }) },
    { title: "Weight", align: "right", text: (r: Row) => r.pcs },
  ];

  it("writes an amount as a number a spreadsheet can add up, its currency in the next column", () => {
    expect(csvTable([{ name: "8471.30", cost: 12500, pcs: "1.5" }, { name: "B", cost: -1200.456, pcs: "" }], cols)).toEqual([
      ["Name", "Cost", "Currency (Cost)", "Weight"],
      ["8471.30", "12500,00", "CZK", "1,5"],
      ["B", "-1200,46", "CZK", ""],
    ]);
  });

  it("writes the text of a money column in a row with no amount", () => {
    expect(csvTable([{ name: "A", cost: null, pcs: "1" }], cols)[1]).toEqual(["A", "—", "", "1"]);
  });
});

describe("csvText", () => {
  it("quotes every cell and doubles its quotes", () => {
    expect(csvText([["a", 'say "hi"']])).toBe('"a";"say ""hi"""');
  });

  it("escapes text a spreadsheet would run as a formula", () => {
    expect(csvText([["=HYPERLINK(\"x\")", "+cmd", "@SUM(A1)", "\tx", "-x"]])).toBe(
      '"\'=HYPERLINK(""x"")";"\'+cmd";"\'@SUM(A1)";"\'\tx";"\'-x"',
    );
  });

  it("leaves numbers, negative ones included, and phone numbers readable", () => {
    expect(csvText([["-5,00", "-5.00", "12", "+420777123456"]])).toBe('"-5,00";"-5.00";"12";"\'+420777123456"');
  });

  // MJ31 fault 15: Czech Excel read the booking 0012345678 as the number 12345678.
  it("keeps digits that are no number whole: those starting with 0, and those too long for a number", () => {
    expect(csvText([["0012345678", "0101.21", "123456789012"]])).toBe('"=""0012345678""";"=""0101.21""";"=""123456789012"""');
    // Numbers, days and times stay what they are.
    const others = ["0", "0,50", "0.50", "-0,5", "1210,5", "12345678901", "01.02.2026", "01.02.2026 08:30", "08:30", "007 BOND", "00-12"];
    expect(csvText([others])).toBe(others.map((t) => `"${t}"`).join(";"));
  });

  it("writes one line per row", () => {
    expect(csvText([["h1", "h2"], ["a", "b"]])).toBe('"h1";"h2"\n"a";"b"');
  });
});

describe("csvNumber", () => {
  it("writes a number with a decimal comma and leaves any other text as it is", () => {
    expect([1210.5, 12, -5, "-5.00", "1000.00", ""].map(csvNumber)).toEqual(["1210,5", "12", "-5", "-5,00", "1000,00", ""]);
    for (const text of ["1,234.50 CZK", "1.2.2026", "Not known", "8471.30.00"]) expect(csvNumber(text)).toBe(text);
  });

  it("is said by whoever writes the cell: a text like an HS code keeps its point", () => {
    expect(csvText([["8471.30", csvNumber("400.50")]])).toBe('"8471.30";"400,50"');
  });
});

describe("downloadCsv", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keeps the file's link until the browser has taken the download over, instead of freeing it at the click", () => {
    vi.useFakeTimers();
    const link = { href: "", download: "", click: vi.fn(), remove: vi.fn() };
    vi.stubGlobal("document", { createElement: () => link, body: { appendChild: vi.fn() } });
    vi.stubGlobal("window", { setTimeout: (run: () => void, ms: number) => setTimeout(run, ms) });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:shipments");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    downloadCsv("shipments.csv", [["Job"], ["SCZ1"]]);
    expect(link.click).toHaveBeenCalled();
    expect(link.download).toBe("shipments.csv");
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(30_000);
    expect(revoke).toHaveBeenCalledWith("blob:shipments");
  });
});
