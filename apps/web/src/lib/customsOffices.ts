// The customs offices a T1 shipment can name: the 49 the company works with (sheet Active of
// czech_customs_offices_CELUTVAR CZ atual.numbers, from the Czech Customs Administration's code list
// CELUTVAR, updated 29.10.2026). Each is its code and official name, kept on the shipment as this
// one text, so a shipment still says what was picked after the list changes.
export const CUSTOMS_OFFICES: readonly string[] = [
  "CZ100000 Celní úřad v Brně, Brno",
  "CZ121010 Oddělení CÚ celní I, Střítež",
  "CZ121020 Oddělení CÚ celní - letiště, Brno",
  "CZ121030 Oddělení CÚ celní Brno I, Brno",
  "CZ121040 Oddělení CÚ celní Brno II, Brno",
  "CZ121050 Oddělení CÚ celní Střítež, Střítež u Jihlavy",
  "CZ121060 Oddělení CÚ celní Lanžhot, Lanžhot",
  "CZ200000 Celní úřad v Liberci, Liberec",
  "CZ221010 Oddělení CÚ celní I, Pardubice",
  "CZ221020 Oddělení CÚ celní - letiště, Pardubice",
  "CZ221030 Oddělení CÚ celní Ústí n/L, Ústí nad Labem",
  "CZ221040 Oddělení CÚ celní Liberec, Liberec",
  "CZ221050 Oddělení CÚ celní Hradec Králové, Hradec Králové",
  "CZ221060 Oddělení CÚ celní Pardubice, Pardubice",
  "CZ221061 Referát CÚ celní Česká Třebová, Česká Třebová",
  "CZ300000 Celní úřad v Ostravě, Ostrava - Přívoz",
  "CZ321010 Oddělení CÚ celní I, Opava",
  "CZ321020 Oddělení CÚ celní - letiště, Mošnov",
  "CZ321030 Oddělení CÚ celní Mošnov, Mošnov",
  "CZ321040 Oddělení CÚ celní Paskov, Paskov",
  "CZ321041 Referát CÚ celní Opava, Opava",
  "CZ321050 Oddělení CÚ celní Olomouc, Olomouc",
  "CZ321051 Referát CÚ celní Šumperk, Šumperk",
  "CZ321060 Oddělení CÚ celní Lípa, Lípa",
  "CZ321061 Referát CÚ celní Uherské Hradiště, Uherské Hradiště",
  "CZ400000 Celní úřad v Plzni, Plzeň",
  "CZ421010 Oddělení CÚ celní I, České Budějovice",
  "CZ421020 Oddělení CÚ celní - letiště, Karlovy Vary",
  "CZ421030 Oddělení CÚ celní České Budějovice, České Budějovice",
  "CZ421040 Oddělení CÚ celní Plzeň, Plzeň",
  "CZ421041 Referát CÚ celní Karlovy Vary, Karlovy Vary",
  "CZ500000 Celní úřad v Praze, Praha 1",
  "CZ521010 Oddělení CÚ celní I, Praha 1",
  "CZ521020 Oddělení CÚ celní - letiště, Praha 6",
  "CZ521030 Oddělení CÚ celní Hostivař, Praha 10",
  "CZ521040 Oddělení CÚ celní pošta Hostivař, Praha 10",
  "CZ521050 Oddělení CÚ celní Uhříněves, Praha 10",
  "CZ521060 Oddělení CÚ celní Ruzyně, Praha 6",
  "CZ600000 Celní úřad pro Středočeský kraj, Praha 1",
  "CZ621010 Oddělení CÚ celní I, Mělník",
  "CZ621020 Oddělení CÚ celní Mělník, Mělník",
  "CZ621021 Referát CÚ celní Kosmonosy, Kosmonosy",
  "CZ621030 Oddělení CÚ celní Kolín, Kolín",
  "CZ621031 Referát CÚ celní Benešov, Benešov",
  "CZ621040 Oddělení CÚ celní Rudná, Rudná",
  "CZ621050 Oddělení CÚ celní Zdiby, Zdiby",
  "CZ621060 Oddělení CÚ celní Kladno, Kladno",
  "CZ621070 Oddělení CÚ celní Říčany, Říčany - Jažlovice",
  "CZ900000 GENERÁLNÍ ŘEDITELSTVÍ CEL, Praha 4",
];

/** Only the T1 procedure names a customs office. */
export const namesCustomsOffice = (procedure: string | null | undefined): boolean => (procedure ?? "").trim().toUpperCase() === "T1";

/**
 * Whether the Customs Procedure is fixed for this user: a T1 shipment whose Customs Office is chosen,
 * for someone who may not change a chosen office (leaving T1 would clear it). The server refuses the
 * same (its lib/customsOffice customsOfficeLockRefusal); the shipment's cards and the grids hold to this.
 */
export const customsProcedureLocked = (
  procedure: string | null | undefined,
  office: string | null | undefined,
  canChangeOffice: boolean,
): boolean => namesCustomsOffice(procedure) && !!(office ?? "").trim() && !canChangeOffice;

/** Whether this change of the Customs Procedure clears the chosen Customs Office (the server's customsOfficeForProcedure): asked first. */
export const dropsCustomsOffice = (fieldKey: string, next: string, shipment: { customsProcedure?: string | null; customsOffice?: string | null }): boolean =>
  fieldKey === "customsProcedure" && namesCustomsOffice(shipment.customsProcedure) && !!(shipment.customsOffice ?? "").trim() && !namesCustomsOffice(next);

/** What a fixed Customs Procedure says when the pointer rests on it. */
export const CUSTOMS_PROCEDURE_LOCKED_HINT = "Only a manager can change the procedure once the Customs Office is chosen";
