import { countryName } from "../../../lib/geo/format";
import type { Subdivision } from "../../../lib/geo/subdivisions";
import type { ColumnLetter, OceanEquipment, OceanLayout, OceanRateRow, TariffFinding } from "../interfaces/interfaces";
import { isTariffCurrency, writtenCurrency } from "./cellCurrency";
import { countriesFor, splitPorts, type IsPort, type PortToken } from "./oceanPorts";
import { Findings, ambiguousReading, parsePrice, usualPriceOf } from "./railConvert";
import { type CellValue, type Sheet, cellText } from "./sheet";

// A shipping line's tariff file turned into rate rows by its layout, and checked: every sheet row
// of a rate table gives a row per port of loading × port of discharge it names, its prices by
// container and the currency of each (written with it, the row's, its cell format's, or the
// table's). Every figure is read by code, never retyped by the AI.

/** A port name of the file, as matching needs it: which side, the country the file names with it, the countries its table is in. */
export interface PortNeed {
  side: "pol" | "pod";
  /** As the version lists it: the name as written, with its country when the file has ports of that name in several */
  name: string;
  /** The name as written, to look it up by */
  written: string;
  countryHint: string | null;
  /** The US state or Canadian province named with it, when it is one */
  state?: Subdivision;
  countries: string[];
}

export interface OceanConversion {
  rates: OceanRateRow[];
  ports: PortNeed[];
  findings: TariffFinding[];
  /** The ports with a name between them and their country that was not read as a port (PortToken.left) */
  leftOut: PortToken[];
}

// A row gives a rate per port of loading × port of discharge it names: a few of each in a real
// tariff ("HAM / WVN / RTM / ANR / ZEE" to "Kobe / Nagoya / Tokyo"), never hundreds.
const MAX_PORT_PAIRS = 100;

// Where one mention of a port is: what the cell names with it, else the only country its table is in.
interface Mention {
  need: PortNeed;
  country: string | null;
  state?: Subdivision;
}

// Hong Kong and Macao may be written as China: told apart from it they would be two ports.
const IN_CHINA = new Set(countriesFor(["CN"]));
const sameCountry = (a: string, b: string) => a === b || (IN_CHINA.has(a) && IN_CHINA.has(b));

// Whether two mentions of one name can be the same port: nothing the file says puts them in different places.
function samePlace(a: Mention, b: Mention): boolean {
  if (a.state && b.state) return a.state.name === b.state.name;
  const stated = a.state ? a : b.state ? b : null;
  if (stated) {
    const other = stated === a ? b : a;
    return !other.country || other.country === stated.state!.countryCode || other.country === stated.country;
  }
  return !a.country || !b.country || sameCountry(a.country, b.country);
}

/**
 * The port names of the file, each once per side. Ports of one name in several countries or states
 * ("Tripoli, Lebanon" and "Tripoli, Libya") are kept apart: each is named with its own, so the
 * rates of one are never found under the other. A mention that does not say which stays a name of
 * its own, for a user to pick.
 */
class PortNames {
  private readonly byName = new Map<string, Mention[]>();

  mention(side: "pol" | "pod", t: PortToken, countries: string[]): PortNeed {
    const need: PortNeed = { side, name: t.name, written: t.name, countryHint: t.country, ...(t.state ? { state: t.state } : {}), countries };
    const mention: Mention = { need, country: t.country ?? (!t.state && countries.length === 1 ? countries[0]! : null), state: t.state };
    const key = `${side}|${t.name}`;
    const known = this.byName.get(key);
    // The same port on row after row: one mention stands for them.
    const same = known?.find((m) => m.country === mention.country && m.state?.name === t.state?.name && m.need.countryHint === t.country && m.need.countries.join() === countries.join());
    if (same) return same.need;
    if (known) known.push(mention);
    else this.byName.set(key, [mention]);
    return need;
  }

  /** The names as listed, and which of them each mention's need is. */
  settle(): { ports: PortNeed[]; portOf: Map<PortNeed, PortNeed> } {
    const ports: PortNeed[] = [];
    const portOf = new Map<PortNeed, PortNeed>();
    for (const mentions of this.byName.values()) {
      const places: Mention[][] = [];
      // The ones that say most first, so one that says nothing joins the only place there is.
      const said = (m: Mention) => (m.state ? 2 : m.country ? 1 : 0);
      for (const m of [...mentions].sort((a, b) => said(b) - said(a))) {
        const fits = places.filter((p) => p.every((other) => samePlace(m, other)));
        // Of several it may be it is none, but one with the mentions that say just as much: one name, listed once.
        const alike = places.find((p) => p.every((other) => other.country === m.country && other.state?.name === m.state?.name));
        const place = fits.length === 1 ? fits[0] : alike;
        if (place) place.push(m);
        else places.push([m]);
      }
      for (const place of places) {
        const { side, written } = place[0]!.need;
        const { country, state } = place[0]!;
        const where = state?.name ?? (country ? (countryName(country) ?? country) : null);
        const hinted = place.find((m) => m.need.countryHint);
        const port: PortNeed = {
          side,
          name: places.length > 1 && where ? `${written}, ${where}` : written,
          written,
          countryHint: hinted?.need.countryHint ?? null,
          ...(state ? { state } : {}),
          countries: [...new Set(place.flatMap((m) => m.need.countries))],
        };
        ports.push(port);
        for (const m of place) portOf.set(m.need, port);
      }
    }
    return { ports, portOf };
  }
}

// The currency a currency column names: a code, or a sign or name read as one ("US$", "€"); the text itself when neither.
function namedCurrency(cell: CellValue | undefined): string {
  const text = cellText(cell).toUpperCase();
  return /^[A-Z]{3}$/.test(text) ? text : (writtenCurrency(`${text} 1`) ?? text);
}

/** Every rate row of the file by the layout, the port names it uses, and what the checks found. `isPort`: see splitPorts. */
export function convertOcean(sheets: Sheet[], layout: OceanLayout, isPort?: IsPort): OceanConversion {
  const leftOut: PortToken[] = [];
  const found = new Findings();
  const names = new PortNames();
  const read: { rate: OceanRateRow; pol: PortNeed; pod: PortNeed }[] = [];

  if (!layout.validFrom) found.add("error", "validity_missing", "The tariff's start date is missing: set the date it is valid from.");
  if (!layout.validTo) found.add("warning", "no_end_date", "The tariff has no end date: it prices until a newer version replaces it.");

  layout.surcharges.forEach((s, i) => {
    if (!isTariffCurrency(s.currency)) found.add("error", "surcharge_currency", `Surcharge ${i + 1} (${s.name.slice(0, 100)}) is in ${s.currency}, which the app can't convert; set its amount in another currency, or remove it`);
  });

  layout.tables.forEach((table, tableNo) => {
    const sheet = sheets.find((s) => s.name === table.sheet);
    if (!sheet) return;
    const last = table.lastDataRow ?? sheet.rowCount;
    const dataRows = [...sheet.rows.entries()].filter(([r]) => r >= table.firstDataRow && r <= last).sort(([a], [b]) => a - b);
    const usual = usualPriceOf(dataRows.flatMap(([, cells]) => table.prices.map((p) => cells[p.column])));
    const left = { names: new Set<string>(), rows: [] as number[] };
    let rows = 0;
    for (const [rowNo, cells] of dataRows) {
      const podText = cellText(cells[table.pod]);
      const priced = table.prices.map((p) => ({ ...p, cell: parsePrice(cells[p.column], usual) }));
      const numbers = priced.flatMap((p) => (p.cell.kind === "price" ? [{ ...p, amount: p.cell.amount }] : []));
      // A blank row, a heading or a remark between the rates: nothing to read.
      if (!numbers.length && (!podText || priced.every((p) => !cellText(cells[p.column])))) continue;
      if (!podText) {
        found.add("warning", "rate_without_pod", `${table.label}: a row with prices but no Port of Discharge in column ${table.pod} is left out`, rowNo, table.pod);
        continue;
      }
      if (!numbers.length) {
        found.add("warning", "rate_without_price", `${table.label}: a row without any price is left out (e.g. "on request")`, rowNo);
        continue;
      }
      // Each price's currency: the one written with it, the row's own column, its cell's format, else the table's.
      const rowCurrency = table.currency ? namedCurrency(cells[table.currency]) : "";
      const currencyOf = (column: ColumnLetter) => writtenCurrency(cells[column]) ?? (rowCurrency || sheet.currencies?.get(rowNo)?.[column] || table.currencyFixed || "");
      const prices: Partial<Record<OceanEquipment, number>> = {};
      const inCurrency: [OceanEquipment, string][] = [];
      for (const { amount, ...p } of numbers) {
        if (amount <= 0) found.add("error", "price_not_positive", `${table.label}: a price in column ${p.column} (${p.label}) is 0 or less`, rowNo, p.column);
        else {
          prices[p.equipment] = amount;
          inCurrency.push([p.equipment, currencyOf(p.column)]);
        }
        const where = `${table.label}: prices in column ${p.column} (${p.label})`;
        const reading = ambiguousReading(cells[p.column], usual);
        if (reading) found.add("warning", "price_ambiguous", `${where} with one separator before three digits were read ${reading}; check them in the file`, rowNo, p.column);
        if (sheet.crossedOut?.get(rowNo)?.has(p.column)) found.add("warning", "price_crossed_out", `${where} with crossed-out text in the file; they count as any other. Check whether they still hold`, rowNo, p.column);
        if (sheet.commented?.get(rowNo)?.has(p.column)) found.add("warning", "price_comment", `${where} with a comment on the cell, which is not read. Check in the file what it says`, rowNo, p.column);
      }
      for (const p of priced) {
        if (p.cell.kind === "text") found.add("warning", "price_text", `${table.label}: column ${p.column} (${p.label}) has text instead of a price; that container is not priced on the row`, rowNo, p.column);
      }
      const currency = inCurrency[0]?.[1] ?? currencyOf(numbers[0]!.column);
      if ([currency, ...inCurrency.map(([, c]) => c)].some((c) => !isTariffCurrency(c))) {
        found.add("error", "currency_unreadable", `${table.label}: the row's currency is not one the app can convert, such as USD or EUR`, rowNo, table.currency ?? undefined);
        continue;
      }
      const others = inCurrency.filter(([, c]) => c !== currency);
      if (others.length) found.add("warning", "currencies_mixed", `${table.label}: a row has its prices in more than one currency; each is kept in its own`, rowNo);
      const pols = splitPorts(table.pol ? cellText(cells[table.pol]) : (table.polFixed ?? ""), isPort);
      const pods = splitPorts(podText, isPort);
      if (!pols.length) {
        found.add("error", "no_pol", `${table.label}: a row names no Port of Loading`, rowNo, table.pol ?? undefined);
        continue;
      }
      if (pols.length * pods.length > MAX_PORT_PAIRS) {
        found.add("error", "too_many_ports", `${table.label}: a row names more than ${MAX_PORT_PAIRS} Port of Loading × Port of Discharge pairs; check its port columns`, rowNo);
        continue;
      }
      const partly = [...pols, ...pods].filter((t) => t.left);
      if (partly.length) {
        leftOut.push(...partly);
        partly.forEach((t) => t.left!.forEach((name) => left.names.add(name)));
        left.rows.push(rowNo);
      }
      const via = table.via ? cellText(cells[table.via]) : "";
      const remark = table.note ? cellText(cells[table.note]) : "";
      const polNeeds = pols.map((t) => names.mention("pol", t, []));
      const podNeeds = pods.map((t) => names.mention("pod", t, table.podCountries));
      pols.forEach((pol, i) => {
        pods.forEach((pod, j) => {
          const rate: OceanRateRow = { table: tableNo, rowNo, polName: pol.name, podName: pod.name, via, currency, prices, note: [pod.note, pol.note, remark].filter(Boolean).join("; ") };
          if (others.length) rate.currencies = Object.fromEntries(others);
          read.push({ rate, pol: polNeeds[i]!, pod: podNeeds[j]! });
        });
      });
      rows += 1;
    }
    // One finding for the table, so it names them all.
    const listed = [...left.names];
    const message = `${table.label}: left out as the district or province of the port written before it: ${listed.slice(0, 15).join(", ")}${listed.length > 15 ? ` and ${listed.length - 15} more` : ""}. If one is a port of its own, write a "/" between the ports in the file`;
    for (const rowNo of left.rows) found.add("warning", "port_left_out", message, rowNo);
    if (!rows) found.add("error", "no_rates", `${table.label}: no rate rows found between row ${table.firstDataRow} and ${table.lastDataRow ?? "the end"}`);
  });

  const { ports, portOf } = names.settle();
  const rates = read.map(({ rate, pol, pod }) => ({ ...rate, polName: portOf.get(pol)!.name, podName: portOf.get(pod)!.name }));
  checkRepeated(rates, layout, found);
  return { rates, ports, findings: found.list(), leftOut };
}

// A route priced twice for the same container, the same way and with the same remark: both are
// offered on quotes, so one of them may be a price left over.
function checkRepeated(rates: OceanRateRow[], layout: OceanLayout, found: Findings) {
  const seen = new Set<string>();
  const told = new Set<string>();
  for (const r of rates) {
    const keys = Object.keys(r.prices).map((equipment) => [r.polName, r.podName, r.via, r.note, equipment].join("|").toLowerCase());
    const row = `${r.table}|${r.rowNo}`;
    if (keys.some((k) => seen.has(k)) && !told.has(row)) {
      told.add(row);
      found.add("warning", "duplicate_rate", `${layout.tables[r.table]!.label}: rows repeating an earlier row's ports for the same container; both prices are offered`, r.rowNo);
    }
    for (const k of keys) seen.add(k);
  }
}
