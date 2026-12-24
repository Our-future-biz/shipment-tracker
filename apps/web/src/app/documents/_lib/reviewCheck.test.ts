import { describe, expect, it } from "vitest";
import { plainFigure, type ExtractedField } from "./extraction";
import { changedSinceReview, checkReview, mblDoubts, valuesSeen } from "./reviewCheck";

const field = (column: string, extractedValue: string, more: Partial<ExtractedField> = {}): ExtractedField => ({
  column,
  extractedValue,
  existingValue: "",
  hasConflict: false,
  approved: true,
  ...more,
});

describe("checkReview", () => {
  it("writes a day with dots as day, month, year (DR30-0660)", () => {
    expect(checkReview([field("Estimated Arrival", "05.04.2027")]).values).toEqual({ "Estimated Arrival": "2027-04-05" });
  });

  it("says a date that is none, a year misread included (DR30-2896)", () => {
    expect(checkReview([field("ETS", "22.01.0027")]).problems).toHaveLength(1);
    expect(checkReview([field("Estimated Departure", "31.02.2027")]).problems).toHaveLength(1);
  });

  it("trims, and never writes only spaces (DR30-2554, DR30-3175)", () => {
    const { values, problems } = checkReview([field("House BoL Number", "  TSTH1 "), field("MRN Number", "   ")]);
    expect(values).toEqual({ "House BoL Number": "TSTH1" });
    expect(problems).toEqual([]);
  });

  it("takes a decimal comma, refuses minus and no number (DR30-0874, DR30-3138)", () => {
    expect(checkReview([field("Total Weight In Tons", "8,45")]).values["Total Weight In Tons"]).toBe("8.45");
    expect(checkReview([field("Total Weight In Tons", "-8.45")]).problems).toHaveLength(1);
    expect(checkReview([field("Total Volume In CBM", "abc")]).problems).toHaveLength(1);
    expect(checkReview([field("Total Weight In Tons", "1,250")]).problems).toHaveLength(1);
  });

  it("asks about kilograms typed as tons (DR30-3137, DR30-3297)", () => {
    expect(checkReview([field("Total Weight In Tons", "8450")]).toConfirm[0]).toContain("write 8.45");
    expect(checkReview([field("Total Weight In Tons", "26.5")]).toConfirm).toEqual([]);
  });

  it("says a container number that is none before anything is created (DR30-3355)", () => {
    expect(checkReview([field("Container Number", "MSKU9O55139")]).problems).toHaveLength(1);
    expect(checkReview([field("Container Number", "MSMU 272727-7, MSKU9O55139")]).problems).toHaveLength(1);
    expect(checkReview([field("Container Number", "MSMU 272727-7, TGHU7712046")]).problems).toEqual([]);
  });

  it("asks which is the day of 05/04/2027, and never writes it", () => {
    const { values, problems } = checkReview([field("Estimated Arrival", "05/04/2027")]);
    expect(problems[0]).toContain("two ways");
    expect(values).toEqual({});
    expect(checkReview([field("Estimated Arrival", "25/04/2027")]).values).toEqual({ "Estimated Arrival": "2027-04-25" });
  });

  it("asks about a closing's hour it can't read, instead of dropping it", () => {
    for (const text of ["11.01.2027 14.30", "11.01.2027 2pm", "2027-01-11 2:00 PM", "11.01.2027 25:00"]) expect(checkReview([field("VGM Closing", text)]).problems[0]).toContain("hour");
    for (const text of ["11.01.2027", "2027-01-11 14:30", "11 Jan 2027, 14:30", "11.01.2027 14:30:00"]) expect(checkReview([field("VGM Closing", text)]).problems).toEqual([]);
  });

  it("keeps a closing's hour beside its day (DR30, fault 27)", () => {
    expect(checkReview([field("VGM Closing", "20.11.2026 9:30"), field("ETS", "20.11.2026 9:30")]).values).toEqual({ "VGM Closing": "2026-11-20 09:30", ETS: "2026-11-20" });
  });

  it("holds an MRN to its form, blanks inside it aside", () => {
    expect(checkReview([field("MRN Number", "26cz 5100 0012 3456 78")]).values).toEqual({ "MRN Number": "26CZ51000012345678" });
    expect(checkReview([field("MRN Number", "ABC")]).problems).toHaveLength(1);
    expect(checkReview([field("MRN Number", "26CZ51000012345678, 26CZ51000012345679")]).problems[0]).toContain("A shipment has one MRN and this names 2");
  });

  it("names the Master B/L details that need a person", () => {
    expect(Object.keys(mblDoubts({ Vessel: "AURORA", "Estimated Arrival": "05/04/2027", "Total Weight In Tons": "8450" }))).toEqual(["Estimated Arrival", "Total Weight In Tons"]);
  });

  it("leaves an unticked field out", () => {
    expect(checkReview([field("Total Weight In Tons", "abc", { approved: false })])).toEqual({ values: {}, problems: [], toConfirm: [] });
  });
});

describe("plainFigure", () => {
  it("reads plain decimals and thousands beside a decimal point", () => {
    expect(["10.8", "0,125", "1 250.5", "1,250.5"].map(plainFigure)).toEqual(["10.8", "0.125", "1250.5", "1250.5"]);
    expect(["12.500 kg", "1,250", "1.250,5"].map(plainFigure)).toEqual([null, null, null]);
  });
});

describe("changedSinceReview", () => {
  it("is null while the record holds what the review shows", () => {
    expect(changedSinceReview([field("Voyage", "126E", { existingValue: "125E" })], () => "125E")).toBeNull();
  });

  it("shows a colleague's newer value and unticks the field (DR30-0400, DR30-3215)", () => {
    const answer = changedSinceReview([field("Voyage", "126E"), field("Vessel", "AURORA")], (label) => (label === "Voyage" ? "999X" : ""));
    expect(answer?.changed).toEqual(["Voyage"]);
    expect(answer?.fields[0]).toMatchObject({ existingValue: "999X", hasConflict: true, approved: false });
    expect(answer?.fields[1]!.approved).toBe(true);
  });

  it("ignores a change of a field that is not written", () => {
    expect(changedSinceReview([field("Voyage", "126E", { approved: false })], () => "999X")).toBeNull();
  });
});

describe("valuesSeen", () => {
  it("gives the text values on file of the fields sent, an empty one too, and no lists", () => {
    expect(valuesSeen({ vessel: "B", voyage: "2", containers: [], estimatedArrival: "2027-01-02" }, { vessel: "A", voyage: "", containers: [], estimatedArrival: null, pol: "Hamburg" })).toEqual({ vessel: "A", voyage: "", estimatedArrival: "" });
  });
});

describe("a closing's hour that was not clear to the reader", () => {
  it("comes as printed and is asked for, never dropped", () => {
    for (const text of ["20.11.2026 17.00", "20.11.2026 1700", "20-NOV-2026 5 PM", "2026-11-20 25:00", "20.11.2026 noon"]) {
      const { values, problems } = checkReview([{ column: "Cargo Closing", extractedValue: text, approved: true }]);
      expect(values, text).toEqual({});
      expect(problems[0], text).toContain("The hour in");
    }
  });
});

describe("a container number that is not whole beside one that is (CU30-2428)", () => {
  const problems = (value: string) => checkReview([field("Container Number", value)]).problems;

  it("is said, never left out without a word", () => {
    expect(problems("MSKU1234565; MSKU12345")[0]).toContain('"MSKU12345"');
    for (const value of ["MSKU1234565 MSKU12345", "MSKU12345, MSKU1234565", "1234567", "ML12345678", "MSKU12345651", "MSKU1234565/MSKU1O345"]) expect(problems(value), value).toHaveLength(1);
  });

  it("is not a size, a seal or a mark beside the number", () => {
    for (const value of ["MSKU1234565, ML12345678", "MSKU1234565, 40HC, 24500", "SML1234567; MSKU1234565", "MSKU1234565 40HC", "MSKU1234565/SEAL12345", "MSKU1234565/1234567", "MSKU 123456-5, 40' HC", "MSKU1234565;"]) expect(problems(value), value).toEqual([]);
  });
});

it("does not hold a write whose values are on the record meanwhile: its own, the answer lost (CU30 screen test 16)", () => {
  const fields = [field("MRN Number", "26CZ51000087654321"), field("Total Weight In Tons", "12,5", { existingValue: "3" })];
  const now: Record<string, string> = { "MRN Number": "26CZ51000087654321", "Total Weight In Tons": "12.5" };
  expect(changedSinceReview(fields, (label) => now[label] ?? "")).toBeNull();
  expect(changedSinceReview(fields, (label) => ({ ...now, "MRN Number": "26CZ51000011111111" })[label] ?? "")?.changed).toHaveLength(1);
});
