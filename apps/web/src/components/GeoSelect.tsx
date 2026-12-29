"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import { Select, Tooltip } from "antd";
import { ExclamationCircleOutlined } from "@ant-design/icons";
import { useDebounced } from "@/hooks/useDebounced";
import { useAirportSearch, usePlaceSearch, useRecordPlacePick, useTerminalSearch } from "@/hooks/usePlaceSearch";
import { COUNTRIES } from "@/lib/countries";
import { airportWhere, inlandWhere, placeWhere, terminalWhere, whereOfCode } from "@/lib/placeWhere";
import { countryCodeOf, countryFlag, countryLabel, countryMatches, countryOfValue, countryValue, isUnmatched, placeCodeOf, UNMATCHED_HINT, type GeoKind } from "@/lib/places";

const COUNTRY_OPTIONS = COUNTRIES.map((c) => ({ code: c.code, label: countryLabel(c.code) }));

// What a place field asks for, by the codes it offers besides the places.
function placePrompt(airports: boolean, terminals: boolean): string {
  if (airports) return "Type a city, airport or code";
  if (terminals) return "Type a city, port, terminal or code";
  return "Type a city, port or code";
}

interface GeoSelectProps {
  kind: GeoKind;
  value?: string | null;
  /** The stored form: "Hamburg (DEHAM)", "Germany (DE)" or "DE"; "" when cleared. */
  onChange: (value: string) => void;
  onBlur?: () => void;
  /** Told when the list opens and closes. */
  onOpenChange?: (open: boolean) => void;
  autoFocus?: boolean;
  defaultOpen?: boolean;
  size?: "small" | "middle" | "large";
  className?: string;
  placeholder?: string;
  allowClear?: boolean;
  /** Also offer IATA airports beside the places (a quote going by air). */
  airports?: boolean;
  /** Also offer ocean container terminals (CYs) and inland terminals beside the places (the Origin / Destination of a sea quote or shipment). */
  terminals?: boolean;
  /** Say where the chosen place is, in light grey behind it ("Hamburg (USHG7)  Iowa, US"), to tell places of one name apart. */
  showWhere?: boolean;
  /** List the seaports first, the other places after them (the Port of Loading / Discharge of a sea quote or job). */
  seaports?: boolean;
  /**
   * List the places (UN/LOCODE) before the airports and terminals: a door pick-up or delivery place is a
   * city more often than an airport (a quote's Origin / Destination, User Council S22).
   */
  placesFirst?: boolean;
  /** Names the field for screen readers. */
  "aria-label"?: string;
}

/** A country's flag, as the customer pages show it; nothing for a country not known. */
function Flag({ country, className }: { country: string | null | undefined; className?: string }) {
  const flag = countryFlag(country);
  return flag ? (
    <span aria-hidden className={className}>
      {flag}
    </span>
  ) : null;
}

interface GeoOption {
  value: string;
  label: ReactNode;
  /** The browser's hint, for a label that is no plain text. */
  title?: string;
  code?: string;
  /** where it is, as the list says it at the side */
  where?: string;
}

// A place, airport or terminal: its code first, then its name, and where it is at the side. The code
// leads so a long name cut by the list never hides it (user council O1 / S10, owner's answer Q3).
// `country`: its two letters, for the flag before the code; none for one that has no flag.
export const codedOption = (code: string, name: string, where: string, country?: string): GeoOption => ({
  value: `${name} (${code})`,
  where,
  label: (
    <span className="flex items-baseline justify-between gap-2">
      <span className="truncate">
        <Flag country={country} className="mr-1.5" />
        <span className="font-medium">{code}</span> <span className="text-slate-400">-</span> {name}
      </span>
      <span className="shrink-0 text-xs text-slate-400 truncate max-w-[40%]">{where}</span>
    </span>
  ),
});

/**
 * The list's groups, the empty ones left out: airports, container yards, inland terminals, then the
 * places - or the places first with `placesFirst`.
 */
export function optionGroups<T>(
  lists: { airports: T[]; terminals: T[]; inland: T[]; places: T[] },
  placesFirst: boolean,
): { label: string; options: T[] }[] {
  const places = { label: "Places (UN/LOCODE)", options: lists.places };
  return [
    ...(placesFirst ? [places] : []),
    { label: "Airports (IATA)", options: lists.airports },
    { label: "Container yards (CY)", options: lists.terminals },
    { label: "Inland terminals", options: lists.inland },
    ...(placesFirst ? [] : [places]),
  ].filter((g) => g.options.length > 0);
}

/**
 * Picks a place (UN/LOCODE, searched worldwide; with `airports`, also an IATA airport; with
 * `terminals`, also an ocean or inland terminal) or a country from the database. Places, airports
 * and terminals are listed with the ones the user picks most first; with `seaports`, the seaports
 * before the other places. A value not in the database's form (older data, or what the AI
 * could not match) is kept and offered as the search text, so the matching places show up
 * straight away.
 */
export function GeoSelect({
  kind,
  value,
  onChange,
  onBlur,
  onOpenChange,
  autoFocus,
  defaultOpen,
  size = "middle",
  className,
  placeholder,
  allowClear = true,
  airports = false,
  terminals = false,
  showWhere = false,
  seaports = false,
  placesFirst = false,
  "aria-label": ariaLabel,
}: GeoSelectProps) {
  const current = (value ?? "").trim();
  const unmatched = isUnmatched(kind, current);
  const [search, setSearch] = useState(unmatched && kind === "place" ? searchTextOf(current) : "");
  // Antd clears the search text as the list opens and closes; the old text stays until the
  // user types.
  const typed = useRef(false);
  const [open, setOpen] = useState(!!defaultOpen);
  const onSearch = (text: string) => {
    if (!text && !typed.current) return;
    typed.current = true;
    setSearch(text);
    // The same text typed again asks nothing by itself: a search that failed is tried again as the user types on.
    for (const list of [places, airportList, terminalList]) if (list.isError && !list.isFetching) void list.refetch();
  };
  const debounced = useDebounced(search.trim(), 250);
  const places = usePlaceSearch(debounced, kind === "place", seaports);
  const airportList = useAirportSearch(debounced, kind === "place" && airports);
  const terminalList = useTerminalSearch(debounced, kind === "place" && terminals);
  // Each place picked is counted for the user: the lists show the ones they pick most first
  // (sorted by the server, before it cuts a list).
  const recordPick = useRecordPlacePick();
  // Where the chosen place is: said by the list it was just picked from, else asked by its code
  // (a place saved earlier). The stored value stays the name and code.
  const [picked, setPicked] = useState<{ value: string; where: string } | null>(null);
  const chosenCode = showWhere && kind === "place" && !unmatched ? placeCodeOf(current) : null;
  const known = picked?.value === current;
  const placeOfCode = usePlaceSearch(chosenCode ?? "", !!chosenCode && !known);
  const airportOfCode = useAirportSearch(chosenCode ?? "", !!chosenCode && !known && airports);
  const terminalOfCode = useTerminalSearch(chosenCode ?? "", !!chosenCode && !known && terminals);
  const chosenWhere = !chosenCode
    ? ""
    : known
      ? picked!.where
      : whereOfCode(chosenCode, {
          airports: airports ? airportOfCode.data?.airports : undefined,
          terminals: terminals ? terminalOfCode.data?.terminals : undefined,
          inland: terminals ? terminalOfCode.data?.inland : undefined,
          places: placeOfCode.data?.places,
        });

  const options = useMemo((): (GeoOption | { label: ReactNode; options: GeoOption[] })[] => {
    if (kind !== "place") {
      return COUNTRY_OPTIONS.map((c) => ({
        value: countryValue(c.code, kind),
        label: (
          <>
            <Flag country={c.code} className="mr-1.5" />
            {c.label}
          </>
        ),
        title: c.label,
        code: c.code,
      }));
    }
    const found: GeoOption[] = (places.data?.places ?? []).map((p) => codedOption(p.code, p.name, placeWhere(p), p.countryCode));
    // Only the kinds this field offers: a search turned off still hands back what an earlier field
    // of another kind cached for the same text.
    const airportOptions = (airports ? (airportList.data?.airports ?? []) : []).map((a) => codedOption(a.code, a.name, airportWhere(a), a.countryCode));
    const terminalOptions = (terminals ? (terminalList.data?.terminals ?? []) : []).map((t) => codedOption(t.code, t.name, terminalWhere(t), t.countryCode));
    const inlandOptions = (terminals ? (terminalList.data?.inland ?? []) : []).map((t) => codedOption(t.code, t.name, inlandWhere(t), t.countryCode));
    // Keep the current place listed so the box shows it before anything is searched.
    const listed = [...airportOptions, ...terminalOptions, ...inlandOptions, ...found].some((o) => o.value === current);
    const pinned: GeoOption[] = !debounced && current && !unmatched && !listed ? [{ value: current, label: <><Flag country={countryOfValue(kind, current)} className="mr-1.5" />{current}</> }] : [];
    if (!airports && !terminals) return [...pinned, ...found];
    // By air airports, by sea container yards, and places in groups, so either kind of code can be picked.
    return [...pinned, ...optionGroups({ airports: airportOptions, terminals: terminalOptions, inland: inlandOptions, places: found }, placesFirst)];
  }, [kind, places.data, airportList.data, terminalList.data, airports, terminals, current, unmatched, debounced, placesFirst]);

  const selected = current && !unmatched ? (kind === "place" ? current : countryValue(countryCodeOf(current, kind)!, kind)) : undefined;

  // What the list says while it has nothing to offer.
  const notFound = () => {
    if (kind !== "place") return "No country found";
    if (places.isFetching || airportList.isFetching || terminalList.isFetching) return "Searching…";
    if (debounced.length < 2) return "Type at least 2 letters";
    // A search that failed is no word that there is no such place (only the searches this field makes).
    if (places.isError || (airports && airportList.isError) || (terminals && terminalList.isError)) return "The search failed. Type the place again.";
    if (airports) return "No airport or place found";
    if (terminals) return "No terminal or place found";
    return "No place found";
  };

  return (
    <Select
      showSearch
      aria-label={ariaLabel}
      size={size}
      autoFocus={autoFocus}
      defaultOpen={defaultOpen}
      allowClear={allowClear}
      className={className}
      placeholder={unmatched ? current : (placeholder ?? (kind === "place" ? placePrompt(airports, terminals) : "Choose a country"))}
      value={selected}
      searchValue={shownSearch(search, unmatched, open)}
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange?.(next);
      }}
      onSearch={onSearch}
      options={options}
      labelRender={
        showWhere
          ? ({ value: shown }) => (
              <span className="flex items-baseline gap-2 min-w-0" title={chosenWhere ? `${shown}, ${chosenWhere}` : undefined}>
                {/* In a tight field the place keeps its room: where it is gives way first. */}
                <span className="shrink-0 max-w-full truncate">{shown}</span>
                {chosenWhere && <span className="min-w-0 truncate text-xs text-slate-400">{chosenWhere}</span>}
              </span>
            )
          : undefined
      }
      // Places are filtered by the server; countries by their label here.
      filterOption={
        kind === "place"
          ? false
          : (input, option) => countryMatches((option as { code?: string } | undefined)?.code ?? "", input)
      }
      notFoundContent={notFound()}
      onChange={(v, option) => {
        const chosen = Array.isArray(option) ? undefined : (option as GeoOption | undefined);
        setPicked(v && chosen?.where ? { value: v, where: chosen.where } : null);
        onChange(v ?? "");
        const code = kind === "place" && v && v !== current ? placeCodeOf(v) : null;
        if (code) void recordPick(code);
      }}
      onBlur={onBlur}
      popupMatchSelectWidth={kind === "place" ? (airports || terminals ? 420 : 340) : true}
    />
  );
}

/**
 * The search text as the box shows it. A stored text that is not in the database stands in the closed
 * box whole, as its placeholder: the word searched for, which would cover it, only once the list is open.
 */
export const shownSearch = (search: string, unmatched: boolean, open: boolean): string => (unmatched && !open ? "" : search);

/** The part of a free-text place worth searching: "PORT OF HALIFAX, CANADA" → "HALIFAX". */
function searchTextOf(text: string): string {
  return (text.split(/[,;/(]/)[0] ?? text)
    .replace(/^port\s+of\s+/i, "")
    .trim();
}

/** The flag beside a stored place or country. An airport is stored by its IATA code, which names no country: asked by that code. */
export function CountryFlag({ kind, value, className }: { kind: GeoKind; value?: string | null; className?: string }) {
  const code = kind === "place" ? placeCodeOf(value) : null;
  if (code && /^[A-Z]{3}$/.test(code)) return <AirportFlag code={code} className={className} />;
  return <Flag country={countryOfValue(kind, value)} className={className} />;
}

function AirportFlag({ code, className }: { code: string; className?: string }) {
  const { data } = useAirportSearch(code);
  return <Flag country={data?.airports.find((a) => a.code === code)?.countryCode} className={className} />;
}

/** The warning shown next to a place or country that is not from the database. */
export function GeoFlag({ kind, value }: { kind: GeoKind; value?: string | null }) {
  if (!isUnmatched(kind, value)) return null;
  return (
    <Tooltip title={UNMATCHED_HINT}>
      <ExclamationCircleOutlined className="text-amber-500 ml-1 shrink-0" aria-label="Not from the database" />
    </Tooltip>
  );
}
