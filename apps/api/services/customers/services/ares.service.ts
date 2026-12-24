import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import type { AresResult, AresSearchHit } from "../interfaces/interfaces";
import { seatText } from "../lib/seat";

const ARES_BASE = "https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty";
// Commercial register (veřejný rejstřík) - holds the file number printed on invoices.
const ARES_VR = "https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty-vr";

/** An error, or an answer that cannot be read. Not "internal": Encore keeps such a message from the user. */
const NOT_ANSWERING = "ARES registry is not answering, try again later";

interface AresAddress {
  nazevUlice?: string;
  cisloDomovni?: number | string;
  cisloOrientacni?: number | string;
  cisloOrientacniPismeno?: string;
  nazevObce?: string;
  nazevCastiObce?: string;
  nazevMestskehoObvodu?: string;
  kodStatu?: string;
  psc?: number | string;
}

export interface AresResponse {
  ico?: string;
  dic?: string;
  /** The DIČ of the VAT group the company is a member of; such a company has no `dic` of its own. */
  dicSkDph?: string;
  obchodniJmeno?: string;
  nazev?: string;
  pravniForma?: string;
  sidlo?: AresAddress;
  datumVzniku?: string;
  datumZaniku?: string;
  czNace?: string[];
  seznamRegistraci?: { stavZdrojeDph?: string; stavZdrojeSkDph?: string };
}

export interface AresVrResponse {
  zaznamy?: {
    primarniZaznam?: boolean;
    spisovaZnacka?: { soud?: string; oddil?: string; vlozka?: number | string; datumVymazu?: string }[];
  }[];
}

/** Registry courts as printed on an invoice ("vedená u …"). */
const COURTS: Record<string, string> = {
  MSPH: "Městského soudu v Praze",
  KSBR: "Krajského soudu v Brně",
  KSOS: "Krajského soudu v Ostravě",
  KSPL: "Krajského soudu v Plzni",
  KSUL: "Krajského soudu v Ústí nad Labem",
  KSHK: "Krajského soudu v Hradci Králové",
  KSCB: "Krajského soudu v Českých Budějovicích",
};

/** The answer read as the object it must be; anything else (HTML, "null", a list) throws. */
function readObject<T extends object>(body: string): T {
  const json: unknown = JSON.parse(body);
  if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error("Not a JSON object");
  return json as T;
}

/** 17000 -> "170 00" */
function formatPostalCode(psc: number | string | undefined): string {
  const digits = String(psc ?? "").replace(/\D/g, "");
  return digits.length === 5 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits;
}

/** ARES names sometimes carry repeated spaces ("VIENNA INTERNATIONAL   a.s."). */
const clean = (v: string | undefined) => (v ?? "").replace(/\s+/g, " ").trim();

/** Parses the main ARES record. Pure, so it is unit-tested with a real response. */
export function parseAres(json: AresResponse, ico: string): AresResult {
  const adresa = json.sidlo ?? {};
  const orientacni = adresa.cisloOrientacni ? `${adresa.cisloOrientacni}${adresa.cisloOrientacniPismeno ?? ""}` : "";
  const houseNumber = adresa.cisloDomovni ? `${adresa.cisloDomovni}${orientacni ? "/" + orientacni : ""}` : "";
  // villages without street names are addressed by the part of the municipality
  const partName = adresa.nazevCastiObce !== adresa.nazevObce ? adresa.nazevCastiObce : undefined;
  const streetName = adresa.nazevUlice ?? partName ?? adresa.nazevObce;
  const street = [streetName, houseNumber].filter(Boolean).join(" ");
  // "Praha 7" rather than "Praha" - the district is part of a Prague postal address
  const postalCity = adresa.nazevMestskehoObvodu ?? adresa.nazevObce ?? "";
  const postalCode = formatPostalCode(adresa.psc);
  // A member of a VAT group is a VAT payer under the group's DIČ: ARES keeps both apart from a company's own.
  const inVatGroup = json.seznamRegistraci?.stavZdrojeSkDph === "AKTIVNI";

  return {
    ico: json.ico ?? ico,
    dic: json.dic || (inVatGroup && json.dicSkDph) || "",
    companyName: clean(json.obchodniJmeno ?? json.nazev),
    legalForm: json.pravniForma ?? "",
    // The address and city as Look up and the Addresses tab show them, in the form every other seat is kept in.
    registeredAddress: seatText(street, postalCode, postalCity),
    city: postalCity,
    country: adresa.kodStatu || "CZ",
    registrationDate: json.datumVzniku ? String(json.datumVzniku).split("T")[0] : "",
    nace: json.czNace ? json.czNace.join(", ") : "",
    street,
    postalCity,
    postalCode,
    vatPayer: json.seznamRegistraci?.stavZdrojeDph === "AKTIVNI" || inVatGroup,
    registerEntry: "",
    registerUnavailable: false,
    dissolvedOn: json.datumZaniku ? String(json.datumZaniku).split("T")[0]! : "",
  };
}

/** "B 8573 vedená u Městského soudu v Praze", from the current file number of the register. */
export function registerEntryFrom(vr: AresVrResponse): string {
  const record = vr.zaznamy?.find((z) => z.primarniZaznam) ?? vr.zaznamy?.[0];
  const current = record?.spisovaZnacka?.filter((s) => !s.datumVymazu).at(-1);
  if (!current?.oddil || !current.vlozka) return "";
  const court = current.soud ? COURTS[current.soud] ?? current.soud : "";
  return `${current.oddil} ${current.vlozka}${court ? ` vedená u ${court}` : ""}`;
}

/** At most this many companies are offered for a name. */
export const ARES_SEARCH_LIMIT = 10;

interface AresSearchResponse {
  ekonomickeSubjekty?: { ico?: string; obchodniJmeno?: string; sidlo?: { textovaAdresa?: string }; datumZaniku?: string }[];
}

/** The companies of a name search that still exist. Pure, so it is unit-tested. */
export function parseAresSearch(json: AresSearchResponse): AresSearchHit[] {
  return (json.ekonomickeSubjekty ?? [])
    .filter((subject) => subject.ico && !subject.datumZaniku)
    .map((subject) => ({
      ico: subject.ico!,
      companyName: clean(subject.obchodniJmeno),
      address: subject.sidlo?.textovaAdresa ?? "",
    }));
}

/** What ARES answered: its status and the whole body, read within the call's deadline. */
export interface AresAnswer {
  status: number;
  ok: boolean;
  body: string;
}

/**
 * One call to ARES with a deadline over all of it - the headers and the body. The timer runs until the
 * body is read (aborting stops its stream too), so an answer that stalls after its headers can't hold
 * the request: it fails as the call does. Throws when ARES can't be reached or answer in time.
 */
export async function fetchAres(url: string, timeoutMs: number, body?: unknown): Promise<AresAnswer> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Accept: "application/json",
        "User-Agent": "ShipmentTracker-CRM/1.0",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    return { status: res.status, ok: res.ok, body: await res.text() };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Register entry, or "" - sole traders have none (the register answers 404), and a slow register must not block the
 * lookup. A register that did not answer is told apart: whether the company has an entry is then not known.
 */
async function lookupRegisterEntry(ico: string): Promise<Pick<AresResult, "registerEntry" | "registerUnavailable">> {
  try {
    const answer = await fetchAres(`${ARES_VR}/${ico}`, 5000);
    if (answer.status === 404 || answer.status === 204) return { registerEntry: "", registerUnavailable: false };
    if (!answer.ok) throw new Error(`status ${answer.status}`);
    return { registerEntry: registerEntryFrom(readObject<AresVrResponse>(answer.body)), registerUnavailable: false };
  } catch (err) {
    log.warn("ARES register lookup failed", { ico, error: err instanceof Error ? err.message : String(err) });
    return { registerEntry: "", registerUnavailable: true };
  }
}

/**
 * Whether ARES refused a search because the name fits too many companies. ARES answers with a
 * JSON error whose code/description names it ("…PRILIS_MNOHO…", "příliš mnoho"); matched loosely,
 * so a reworded description still counts. Pure, so it is unit-tested.
 */
export function isTooManyAnswer(body: string): boolean {
  return /PRILIS_MNOHO|p[řr][íi]li[šs]\s+mnoho|too many/i.test(body);
}

// Registry calls per bucket per minute, counted the same way for searches and look-ups: a company's
// users share one bucket, a registration link has its own (so a public link can't use up the
// company's). Kept in this process only: with several instances each allows this many - a brake on
// runaway loops, not an exact quota.
function perMinute(limit: number): (bucket: string, now?: number) => boolean {
  const seen = new Map<string, number[]>();
  return (bucket, now = Date.now()) => {
    const recent = (seen.get(bucket) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= limit) {
      seen.set(bucket, recent);
      return false;
    }
    recent.push(now);
    seen.set(bucket, recent);
    return true;
  };
}

/** Name searches per bucket per minute. */
export const SEARCHES_PER_MINUTE = 30;
export const searchAllowed = perMinute(SEARCHES_PER_MINUTE);

/** Look-ups by IČO per bucket per minute; each one is two calls to ARES (the record and the register). */
export const LOOKUPS_PER_MINUTE = 30;
export const aresLookupAllowed = perMinute(LOOKUPS_PER_MINUTE);

class AresService {
  // Companies whose name contains the text, to pick one before its record is read by IČO. `bucket` is
  // what the searches are counted in: the company id, or a registration link's (registrationSearchBucket).
  async search(bucket: string, name: string): Promise<{ companies: AresSearchHit[]; tooMany: boolean }> {
    const text = name.trim();
    if (text.length < 3) throw APIError.invalidArgument("Type at least 3 characters of the company name");
    if (!searchAllowed(bucket)) throw APIError.resourceExhausted("Too many registry searches — wait a minute and try again");
    let res: AresAnswer;
    try {
      res = await fetchAres(`${ARES_BASE}/vyhledat`, 8000, { obchodniJmeno: text, pocet: ARES_SEARCH_LIMIT, start: 0 });
    } catch (err) {
      log.warn("ARES search failed", { name: text, error: err instanceof Error ? err.message : String(err) });
      throw APIError.unavailable("ARES registry unavailable");
    }
    if (res.status === 400) {
      // A name too general for ARES (over 1,000 companies) is refused with 400 rather than listed;
      // any other 400 (e.g. characters ARES does not take) is not "too many".
      if (isTooManyAnswer(res.body)) return { companies: [], tooMany: true };
      log.warn("ARES search refused the name", { name: text, body: res.body.slice(0, 300) });
      throw APIError.invalidArgument("The registry cannot search for this name — try other words");
    }
    if (!res.ok) {
      log.warn("ARES search returned an error", { name: text, status: res.status });
      throw APIError.unavailable(NOT_ANSWERING);
    }
    let json: AresSearchResponse;
    try {
      json = readObject<AresSearchResponse>(res.body);
    } catch (err) {
      log.error(err, "ARES search response cannot be read", { name: text });
      throw APIError.unavailable(NOT_ANSWERING);
    }
    return { companies: parseAresSearch(json), tooMany: false };
  }

  /**
   * A company's record by IČO, with its register entry. `bucket`, when given, is what the look-up is
   * counted in (aresLookupAllowed): the company id for the users' own look-ups. A registration link
   * counts its own (lib/registrationLink lookupAllowed); a customer created from ARES is not counted
   * here - each such call writes a customer, and its IČO is looked up (and counted) on the way.
   */
  async lookup(ico: string, bucket?: string): Promise<AresResult> {
    if (!/^\d{8}$/.test(ico)) {
      throw APIError.invalidArgument("ICO must be exactly 8 digits");
    }
    if (bucket !== undefined && !aresLookupAllowed(bucket)) {
      throw APIError.resourceExhausted("Too many registry look-ups — wait a minute and try again");
    }

    const register = lookupRegisterEntry(ico);
    let res: AresAnswer;
    try {
      res = await fetchAres(`${ARES_BASE}/${ico}`, 8000);
    } catch (err) {
      log.warn("ARES lookup failed", { ico, error: err instanceof Error ? err.message : String(err) });
      throw APIError.unavailable("ARES registry unavailable");
    }

    if (res.status === 404 || res.status === 204) {
      throw APIError.notFound("Company not found in ARES registry");
    }
    if (!res.ok) {
      log.warn("ARES returned an error", { ico, status: res.status });
      throw APIError.unavailable(NOT_ANSWERING);
    }

    let json: AresResponse;
    try {
      json = readObject<AresResponse>(res.body);
      if (!clean(json.obchodniJmeno ?? json.nazev)) throw new Error("No company name");
    } catch (err) {
      log.error(err, "ARES response cannot be read", { ico });
      throw APIError.unavailable(NOT_ANSWERING);
    }

    return { ...parseAres(json, ico), ...(await register) };
  }
}

export const aresService = new AresService();
