import { describe, expect, it } from "vitest";
import { cityMatches, cityOption, cityRank, savedCityOption } from "./citySearch";

const place = (id: number, code: string, name: string, subdivisionName: string | null = null, englishNames?: string[]) =>
  cityOption({ id, code, name, nameAscii: name.normalize("NFD").replace(/[\u0300-\u036f]/g, ""), subdivisionName, englishNames });
const CITIES = [
  place(1, "CZHPZ", "Hodkovice Praha Zapad", "Praha-západ"),
  place(2, "CZPLZ", "Plzen", "Plzeňský kraj", ["Pilsen"]),
  place(3, "CZPRG", "Praha", "Praha, hlavní město", ["Prague"]),
  place(4, "CZPVI", "Prague-Vinohrady"),
  place(5, "USSPI", "Springfield", "Illinois"),
];
const found = (query: string) =>
  CITIES.filter((c) => cityMatches(c, query))
    .sort((a, b) => cityRank(a, query) - cityRank(b, query))
    .map((c) => c.value);

describe("the branch dialog's city search", () => {
  it("finds a name and a region with or without accents", () => {
    expect(found("Plzeň")).toEqual([2]);
    expect(found("plzen")).toEqual([2]);
    expect(found("plzensky")).toEqual([2]);
  });

  it("finds the whole label, and a name with its region", () => {
    expect(found("Springfield, Illinois (USSPI)")).toEqual([5]);
    expect(found("springfield illinois")).toEqual([5]);
    expect(found("Praha (CZPRG)")).toEqual([3]);
  });

  it("lists the city of that very name or code first, by its English name too", () => {
    expect(found("praha")).toEqual([3, 1]);
    expect(found("prague")).toEqual([3, 4]);
    expect(found("czprg")).toEqual([3]);
    expect(found("Munich")).toEqual([]);
  });

  it("keeps the list's order until something is typed", () => {
    expect(found(" ")).toEqual([1, 2, 3, 4, 5]);
  });

  it("shows a branch's saved city by its name", () => {
    expect(savedCityOption(22449, "Brno")).toMatchObject({ value: 22449, label: "Brno" });
    expect(cityMatches(savedCityOption(1, "Plzeň"), "plzen")).toBe(true);
  });
});
