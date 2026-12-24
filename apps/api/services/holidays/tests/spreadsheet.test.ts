import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { UnreadableFileError, parseCsv, readTables, readWorkbook, textOfFile } from "../lib/spreadsheet";

const HEADERS = [
  "Country", "Country code", "National holiday", "National start date", "National end date",
  "Regional holiday", "Regional start date", "Regional end date", "Region(s) / subdivision(s)",
];

describe("World Holidays spreadsheet", () => {
  it("reads an .xlsx with the holiday columns directly, below a title row", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Holidays");
    ws.addRow(["World public holidays 2026"]);
    ws.addRow(HEADERS);
    ws.addRow(["Austria", "AT", "Epiphany", new Date(Date.UTC(2026, 0, 6)), new Date(Date.UTC(2026, 0, 6)), "", "", "", ""]);
    ws.addRow(["Germany", "DE", "", "", "", "Corpus Christi", "04.06.2026", "", "Bavaria, Hesse"]);
    ws.addRow(["", "", "", "", "", "", "", "", ""]);
    const tables = await readWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(readTables(tables)?.rows).toEqual([
      {
        country: "Austria", countryCode: "AT", nationalHoliday: "Epiphany", nationalStart: "2026-01-06", nationalEnd: "2026-01-06",
        regionalHoliday: "", regionalStart: "", regionalEnd: "", regions: "", notes: [],
      },
      {
        country: "Germany", countryCode: "DE", nationalHoliday: "", nationalStart: "", nationalEnd: "",
        regionalHoliday: "Corpus Christi", regionalStart: "2026-06-04", regionalEnd: "2026-06-04", regions: "Bavaria, Hesse", notes: [],
      },
    ]);
  });

  it("reads a semicolon CSV with quoted values", () => {
    const table = parseCsv(`${HEADERS.join(";")}\nSlovakia;SK;"Epiphany; Three Kings";06.01.2026;;;;;`);
    expect(readTables([table])?.rows[0]).toMatchObject({ country: "Slovakia", nationalHoliday: "Epiphany; Three Kings", nationalEnd: "2026-01-06" });
  });

  it("leaves other sheets to the AI", () => {
    expect(readTables([parseCsv("Date,Name\n2026-01-01,New Year")])).toBeNull();
  });

  it("says which rows and sheets were not read", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("2027");
    ws.addRow(HEADERS);
    ws.addRow(["Austria", "AT", "Epiphany", "06.01.2027"]);
    ws.addRow(["Austria", "AT", "Whit Monday", "Monday 17 May"]);
    ws.addRow(["", "", "Assumption", "15.08.2027"]);
    ws.addRow(["Austria", "AT", { error: "#N/A" } as never, "26.10.2027"]);
    ws.getRow(2).hidden = true;
    wb.addWorksheet("Notes").addRow(["Do not forget"]);
    const old = wb.addWorksheet("Old");
    old.addRow(HEADERS);
    old.addRow(["Austria", "AT", "Epiphany", "06.01.2020"]);
    old.state = "hidden";
    const read = readTables(await readWorkbook(Buffer.from(await wb.xlsx.writeBuffer())))!;
    expect(read.rows.map((r) => [r.nationalHoliday, r.notes])).toEqual([["Epiphany", ["This row is hidden in the file."]]]);
    expect(read.leftOut).toEqual([
      { place: "row 3", holiday: "Austria · Whit Monday", reason: "the start date “Monday 17 May” could not be read" },
      { place: "row 4", holiday: "Assumption", reason: "no country" },
      { place: "row 5", holiday: "Austria", reason: "no holiday name" },
    ]);
    expect(read.warnings.join(" ")).toMatch(/Not read: “Notes”.*Hidden in the file and not read: “Old”.*1 row hidden in the file was read too/);
  });
});

describe("workbooks the reader fails on", () => {
  it("opens one whose comments another program wrote", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Holidays");
    ws.addRow(HEADERS);
    ws.addRow(["Austria", "AT", "Epiphany", "06.01.2027"]);
    ws.getCell("A2").note = "checked";
    const files = unzipSync(new Uint8Array(await wb.xlsx.writeBuffer()));
    // As openpyxl names them: from the root of the file.
    for (const name of Object.keys(files)) if (name.includes("worksheets/_rels/")) files[name] = strToU8(strFromU8(files[name]!).replaceAll('Target="../', 'Target="/xl/'));
    expect(readTables(await readWorkbook(Buffer.from(zipSync(files))))?.rows).toHaveLength(1);
  });

  it("says what to do with a damaged, locked or renamed one", async () => {
    await expect(readWorkbook(Buffer.from("not a workbook"))).rejects.toThrow(UnreadableFileError);
    await expect(readWorkbook(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0]))).rejects.toThrow("password");
  });
});

describe("CSV", () => {
  const read = (text: string) => readTables([parseCsv(text)])?.rows.map((r) => [r.nationalHoliday, r.regions]);
  const head = "Country,Country code,National holiday,National start date,Regions";

  it("keeps a line break and doubled quotes inside quotes, and a lone quote as a letter", () => {
    expect(read(`${head}\nAustria,AT,"Epi ""big"" day",06.01.2027,"Tyrol,\nVienna"\nAustria,AT,The "day,07.01.2027,\nAustria,AT,"open,08.01.2027,`)).toEqual([
      ['Epi "big" day', "Tyrol, Vienna"],
      ['The "day', ""],
      ['"open', ""],
    ]);
  });

  it("does not let a quote nobody closed take the next line into its value", () => {
    expect(read(`${head}\nAustria,AT,"open,08.01.2027,\nAustria,AT,"Epiphany",06.01.2027,"Tyrol"`)).toEqual([
      ['"open', ""],
      ["Epiphany", "Tyrol"],
    ]);
    expect(read(`${head}\nAustria,AT,"Big" day,08.01.2027,\nAustria,AT,"Epiphany",06.01.2027,`)).toEqual([
      ['"Big" day', ""],
      ["Epiphany", ""],
    ]);
  });

  it("finds the separator under a title row, tabs and old Mac line ends too", () => {
    const row = "Austria,AT,Epiphany,06.01.2027,";
    expect(read(`Holidays, all of them\n${head}\n${row}`.replace(`${head}\n${row}`, `${head}\n${row}`.replaceAll(",", ";")))).toEqual([["Epiphany", ""]]);
    expect(read(`${head}\r${row}`.replaceAll(",", "\t"))).toEqual([["Epiphany", ""]]);
  });

  it("reads windows-1250, as a Czech Excel saves it", () => {
    expect(textOfFile(Buffer.from([0xc8, 0x65, 0x73, 0x6b, 0x6f]))).toBe("Česko");
    expect(textOfFile(Buffer.from("Česko", "utf8"))).toBe("Česko");
  });
});
