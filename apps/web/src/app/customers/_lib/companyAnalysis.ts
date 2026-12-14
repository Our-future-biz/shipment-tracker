// Ported from the POC CustomerProfileDetail: derive cargo/industry/risk from ARES data.

import type { interfaces } from "@/lib/api/client";

/** A risk level; the API's override adds "" for "not set by hand". */
export type RiskLevel = Exclude<interfaces.RiskLevelOverride, "">;

interface NaceEntry {
  label: string;
  cargo: string;
  risk: RiskLevel;
}

const NACE_MAP: Record<string, NaceEntry> = {
  "01": { label: "Agriculture", cargo: "Agricultural products", risk: "Low" },
  "10": { label: "Food manufacturing", cargo: "Food / Perishables", risk: "Low" },
  "20": { label: "Chemicals", cargo: "Chemicals / Hazmat", risk: "High" },
  "21": { label: "Pharmaceuticals", cargo: "Pharma / Temp-controlled", risk: "Medium" },
  "23": { label: "Non-metallic minerals", cargo: "Stone / Glass / Ceramics", risk: "Low" },
  "24": { label: "Basic metals", cargo: "Steel / Metals", risk: "Medium" },
  "25": { label: "Fabricated metal products", cargo: "Metal parts", risk: "Low" },
  "26": { label: "Electronics / ICT", cargo: "Electronics / Hi-tech", risk: "Medium" },
  "28": { label: "Machinery", cargo: "Industrial machinery", risk: "Low" },
  "29": { label: "Automotive", cargo: "Vehicles / Auto parts", risk: "Medium" },
  "46": { label: "Wholesale trade", cargo: "Mixed goods", risk: "Low" },
  "47": { label: "Retail trade", cargo: "Consumer goods", risk: "Low" },
  "49": { label: "Land transport", cargo: "Logistics services", risk: "Low" },
  "52": { label: "Warehousing / Logistics", cargo: "Logistics services", risk: "Low" },
  "62": { label: "IT / Software", cargo: "Electronics / Equipment", risk: "Low" },
  "64": { label: "Financial services", cargo: "Documents", risk: "Low" },
  G: { label: "Wholesale & Retail trade", cargo: "Mixed goods", risk: "Low" },
};

export interface NaceHit extends NaceEntry {
  code: string;
}

const LEGAL_FORM_MAP: Record<string, string> = {
  "121": "Akciová společnost (a.s.)",
  "122": "Akciová společnost (a.s.)",
  "112": "Společnost s r.o. (s.r.o.)",
  "111": "Veřejná obchodní společnost (v.o.s.)",
  "113": "Komanditní společnost (k.s.)",
  "211": "Státní podnik",
  "421": "Odštěpný závod zahraniční osoby",
  "101": "Fyzická osoba podnikatel",
  // More of the ČSÚ legal-form codes ARES sends: a spolek and the other common ones showed as a bare number (CDB#17).
  "105": "Fyzická osoba podnikající dle jiných zákonů",
  "107": "Zemědělský podnikatel (fyzická osoba)",
  "117": "Nadace",
  "118": "Nadační fond",
  "141": "Obecně prospěšná společnost (o.p.s.)",
  "145": "Společenství vlastníků jednotek (SVJ)",
  "205": "Družstvo",
  "325": "Organizační složka státu",
  "331": "Příspěvková organizace",
  "706": "Spolek",
  "736": "Pobočný spolek",
  "801": "Obec",
  "932": "Evropská společnost (SE)",
};

export function legalFormText(code: string): string {
  if (!code) return "—";
  return LEGAL_FORM_MAP[code] ?? code;
}

export function calcStability(years: number): string {
  if (years >= 10) return "Established";
  if (years >= 5) return "Stable";
  if (years >= 2) return "Growing";
  return "New";
}

// ARES data older than 90 days is considered stale.
export function isDataStale(lastRegistryUpdate: string): boolean {
  if (!lastRegistryUpdate) return true;
  const t = new Date(lastRegistryUpdate).getTime();
  if (Number.isNaN(t)) return true;
  return Date.now() - t > 90 * 86400000;
}

export function parseNaceCodes(nace: string): string[] {
  if (!nace) return [];
  return nace.split(",").map((s) => s.trim()).filter(Boolean);
}

export function getNaceInfo(codes: string[]): { primary: NaceHit | null; secondary: NaceHit[] } {
  const results = codes
    .map((code) => {
      const e = NACE_MAP[code] ?? NACE_MAP[code.slice(0, 2)] ?? NACE_MAP[code.slice(0, 1)];
      return e ? { ...e, code } : null;
    })
    .filter((x): x is NaceHit => !!x);
  return { primary: results[0] ?? null, secondary: results.slice(1) };
}

export function calcCompanyAge(regDate: string, now = Date.now()): { years: number; label: string } {
  const registered = regDate ? new Date(regDate).getTime() : NaN;
  if (Number.isNaN(registered)) return { years: 0, label: "—" };
  const years = Math.floor((now - registered) / (1000 * 60 * 60 * 24 * 365.25));
  if (years <= 0) return { years, label: "< 1 year" };
  return { years, label: years === 1 ? "1 year" : `${years} years` };
}

// A company registered less than two years ago.
export function isNewCompany(regDate: string, now = Date.now()): boolean {
  if (!regDate || Number.isNaN(new Date(regDate).getTime())) return false;
  return calcCompanyAge(regDate, now).years < 2;
}

export function calcRisk(
  regDate: string,
  naceInfo: { primary: NaceHit | null; secondary: NaceHit[] },
): { level: RiskLevel; reasons: string[] } {
  const reasons: string[] = [];
  let level: RiskLevel = "Low";
  if (isNewCompany(regDate)) {
    reasons.push("New company (< 2 years)");
    level = "Medium";
  }
  if (naceInfo.primary?.risk === "High") {
    level = "High";
    reasons.push("High-risk industry");
  } else if (naceInfo.primary?.risk === "Medium" && level === "Low") {
    level = "Medium";
  }
  return { level, reasons };
}

// The tone of the risk-level pill (components/Pill.tsx).
export const RISK_TONE: Record<RiskLevel, "green" | "amber" | "red"> = {
  Low: "green",
  Medium: "amber",
  High: "red",
};
