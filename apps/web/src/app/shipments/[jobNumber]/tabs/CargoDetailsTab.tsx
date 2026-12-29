"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ErrCode, isAPIError } from "@/lib/api";
import { tabOutOfList } from "@/lib/tabOutOfList";
import { rowKey } from "@/lib/rowKey";
import { Input, Button, Select, Checkbox, Tooltip } from "antd";
import { CargoDimensionAdrFields } from "./CargoDimensionAdrFields";
import { CheckPill, CHECK_PILL_CLASS, type CheckAgainst } from "@/app/shipments/_components/CargoCheck";
import { houseBlDeclaredFigures, readHouseBlFigures } from "@/components/warehouse/houseBlFigures";
import { heldToHouseBl } from "./heldToHouseBl";
import { ContainerTabs } from "@/app/shipments/_components/ContainerTabs";
import { PlusOutlined } from "@ant-design/icons";
import { RowActionsMenu } from "@/components/RowActionsMenu";
import { ConfirmModal } from "@/components/ConfirmModal";
import { LoadingPlansCard } from "@/components/LoadingPlansCard";
import { SearchSelect } from "@/components/SearchSelect";
import { foldIncludes } from "@/lib/fold";
import { SectionCard } from "@/components/SectionCard";
import { RemeasuredCard } from "./RemeasuredCard";
import { isAirFreight } from "@/lib/chargeBasis";
import { ADD_BTN, CARD, EMPTY, EMPTY_STATE, HINT, LABEL_TEXT } from "@/styles/ui";
import { SHIPMENT_WRITE_KEY, type ShipmentItem } from "@/hooks/useShipments";
import { useKeepTyped } from "@/hooks/useAskWhileSaving";
import { useMessages } from "@/lib/toast";
import { useNumberTyping } from "@/hooks/useNumberTyping";
import { useOpenRows } from "@/hooks/useOpenRows";
import { useIsMutating } from "@tanstack/react-query";
import {
  PACK_TYPE_OPTIONS,
  STACKABLE_OPTIONS,
  hasAdr,
  adrSummary,
  CURRENCIES,
  num,
  fmtNum,
  readAsDecimal,
  figureRead,
  figureReadKey,
  SIZE_DIGITS,
  type TypedFigure,
  settledGrossWeight,
  twoWayWeight,
  WEIGHT_READ_KEY,
  piecesOf,
  perPieceText,
  totalText,
  lineTotal,
  MAX_VOLUME_PER_PIECE_M3,
  dimensionVolumePerPiece,
  hasAllSizes,
  lineInCm,
  lineInUnit,
  unitLabel,
  DIMENSION_UNITS,
  type DimensionUnit,
  dimensionLineIsEmpty,
  withoutTypedVolumeWhenSized,
  checkConsistency,
  cargoItemIsEmpty,
  cargoPanelCheck,
  shipmentDeclaredFigures,
  bookedDeclaredFigures,
  cargoContainers,
  type CargoItemLine,
  type CargoDimensionLine,
  type ContainerLine,
  type DeclaredFigures,
} from "@/lib/cargo";

// The "—" of an empty cell.
const DASH = <span className={EMPTY}>—</span>;

// Panel key: the container row id, or "none" for cargo that belongs to the
// shipment directly (no containers / LCL / air).
const NONE = "none";
const keyOf = (containerId: string | null | undefined) => containerId ?? NONE;

const emptyItem = (containerId: string | null): CargoItemLine => ({
  containerId,
  cargoDescription: "",
  hsCode: "",
  pieces: "",
  packageType: "",
  grossWeight: "",
  commercialInvoiceValue: "",
  currency: "USD",
});

const emptyDim = (containerId: string | null, dimensionUnit: DimensionUnit = "cm"): CargoDimensionLine => ({
  containerId,
  pieces: "",
  lengthCm: "",
  widthCm: "",
  heightCm: "",
  dimensionUnit,
  weightPerPcKg: "",
  volumePerPcM3: "",
  packageType: "",
  stackable: "",
});

const itemIsEmpty = cargoItemIsEmpty;
const dimIsEmpty = dimensionLineIsEmpty;

// What a table holds, for telling a save's own echo from a real change (another screen,
// a rolled-back save): the non-empty lines with every saved field, defaults filled in.
const itemLineKey = (l: CargoItemLine) => [
  l.containerId ?? null, l.cargoDescription, l.hsCode, l.pieces, l.packageType, l.grossWeight, l.commercialInvoiceValue, l.currency,
];
const itemsKey = (ls: CargoItemLine[]) => JSON.stringify(ls.filter((l) => !itemIsEmpty(l)).map(itemLineKey));
// The pallet and ADR fields as the server stores them ("UN 1203" -> "1203", blanks -> null),
// so a saved line compares equal to what was sent.
const blankToNull = (v: string | null | undefined) => (v == null || !String(v).trim() ? null : String(v).trim());
const dimLineKey = (l: CargoDimensionLine) => [
  l.containerId ?? null, l.pieces, l.lengthCm, l.widthCm, l.heightCm, l.dimensionUnit === "in" ? "in" : "cm", l.weightPerPcKg,
  // The server keeps a typed volume only while the sizes are not all known.
  hasAllSizes(lineInCm(l)) ? "" : (l.volumePerPcM3 ?? "").trim(),
  l.packageType, l.stackable,
  blankToNull(l.palletType)?.toUpperCase() ?? null,
  blankToNull(l.adrUn)?.replace(/^UN\s*/i, "") ?? null,
  blankToNull(l.adrClass),
  blankToNull(l.adrPackingGroup)?.toUpperCase() ?? null,
  l.adrLimitedQuantity === true,
];
const dimsKey = (ls: CargoDimensionLine[]) => JSON.stringify(ls.filter((l) => !dimIsEmpty(l)).map(dimLineKey));

/**
 * Whether the dimension lines on screen hold something not sent yet (`sent`, as compared). A line in inches is
 * rounded on its way from cm and back, so lines only drawn (`base`, in cm) are no change either.
 */
export function dimsTyped(lines: CargoDimensionLine[], at: { sent: string; base: CargoDimensionLine[] }): boolean {
  const key = dimsKey(lines.map(lineInCm));
  return key !== at.sent && key !== dimsKey(at.base.map(lineInUnit).map(lineInCm));
}

/**
 * The lines the next save of a table is held to (expectedCargoDimensions, expectedCargoItems) after a
 * resync: the server's (`server`) only when the table is redrawn with them, else what it was
 * (`base`). The base is always the lines the table was drawn from: moved without a redraw (a row
 * open), the next save would send the old lines as drawn, held to the fresh ones, and write over a
 * colleague's save or an accepted remeasurement unasked (round-4 review). Held to old lines, that
 * save is refused instead, and the refusal redraws the table.
 */
export function heldLines<T>(base: T[], server: T[], at: { redraw: boolean }): T[] {
  return at.redraw ? server : base;
}

// The server's refusal of a save held to lines it no longer has.
const changedMeanwhile = (err: unknown) => isAPIError(err) && err.code === ErrCode.Aborted;

/**
 * Whether a resync redraws a table's lines: when the server's differ from what the page last
 * sent, and either the refused save's own resync forces it, no row is open, or a save was refused
 * and the lines read again have not been drawn yet (`refusedSinceSave`) - the refetch after a
 * refusal is shown even while a row was opened in between.
 */
export function redrawsLines(at: { differs: boolean; forced: boolean; openRows: number; refusedSinceSave: boolean }): boolean {
  return at.differs && (at.forced || at.openRows === 0 || at.refusedSinceSave);
}

/**
 * A line save refused as "changed meanwhile", until the lines read again are drawn. The table is first
 * redrawn with the lines from before that save (the rollback), so a redraw alone doesn't end it.
 */
export interface RefusedLines {
  /** The lines that save was held to, as compared: while the server's are still these, the fresh ones are not here. */
  held: string;
  /** The rows (by key) the next redraw doesn't keep: those the save carried, and the server's drawn since. */
  gone: ReadonlySet<string>;
}

/** The refusal after a redraw with the server's lines (`key` as compared, `drawn` the rows): null once those are the lines read again. */
export function refusedAfterRedraw(refused: RefusedLines | null, key: string, drawn: readonly object[]): RefusedLines | null {
  if (refused?.held !== key) return null;
  return { held: key, gone: new Set([...refused.gone, ...drawn.map(rowKey)]) };
}

/**
 * The rows a redraw after a refused save keeps under the server's lines: the open ones with something typed
 * into them that are new here, neither part of the refused save nor the server's (`gone`).
 */
export function keptRows<T extends object>(rows: readonly T[], at: { open: ReadonlySet<number>; gone: ReadonlySet<string> | undefined; isEmpty: (row: T) => boolean }): T[] {
  const { gone } = at;
  return gone ? rows.filter((r, i) => at.open.has(i) && !at.isEmpty(r) && !gone.has(rowKey(r))) : [];
}

// Weight and volume are typed and shown per piece, or for all the pieces of a line together. They
// are always stored per piece (the server and every total count pieces × per piece); "All pieces"
// only changes what is typed and shown. The choice is remembered in the browser.
type Figures = "piece" | "total";
const FIGURES_KEY = "cargoDimensions.figures";
const readFigures = (): Figures => {
  try {
    return localStorage.getItem(FIGURES_KEY) === "total" ? "total" : "piece";
  } catch {
    return "piece";
  }
};

// Why "All pieces" shows no total for a line, and its fields wait: the totals are shared out over Pcs.
const NO_PIECES_HINT = "Type Colli first — a total is for all the colli of the line";

// A line asked to be deleted from its row's "⋯", with the table it is in.
type DeleteRequest = { table: "dims"; line: CargoDimensionLine } | { table: "items"; line: CargoItemLine };

// How many lines the panel of a line holds.
const panelSize = <T extends { containerId?: string | null }>(list: T[], line: T, key: (containerId: string | null | undefined) => string = keyOf) =>
  list.filter((l) => key(l.containerId) === key(line.containerId)).length;

// The figures of lines nothing declares any for (outside the containers of a shipment with some).
const NOTHING_DECLARED = { packages: "", grossWeight: "", volume: "" } as ContainerLine;

// One panel per saved container; the shipment-level panel shows when there are no
// containers, or when containerless lines exist (e.g. LCL cargo).
function panelKeysFor(containerIds: string[], items: CargoItemLine[], dims: CargoDimensionLine[]): string[] {
  const keys = [...containerIds];
  const hasLoose = items.some((l) => !l.containerId) || dims.some((l) => !l.containerId);
  if (keys.length === 0 || hasLoose) keys.push(NONE);
  return keys;
}

// Ensure every panel has at least one (local-only) row ready to type into.
function withPanelRows<T>(rows: T[], panelKeys: string[], keyFn: (r: T) => string, mk: (containerId: string | null) => T): T[] {
  const present = new Set(rows.map(keyFn));
  const missing = panelKeys.filter((k) => !present.has(k));
  return missing.length === 0 ? rows : [...rows, ...missing.map((k) => mk(k === NONE ? null : k))];
}

const CURRENCY_OPTIONS = CURRENCIES.map((c) => ({ value: c.code, name: c.name }));

// minmax(0, …): every row keeps the same column widths, whatever a cell holds. The space
// between columns is inside each cell (not a grid gap), so the column bands below meet
// edge to edge.
const DIM_GRID =
  // ADR gets room for its whole summary ("UN 2382 / Cls: 3 / PG II / LQ"); the number columns stay narrow.
  "grid grid-cols-[minmax(0,0.55fr)_minmax(0,1fr)_minmax(0,0.7fr)_minmax(0,0.7fr)_minmax(0,0.7fr)_minmax(0,0.75fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,1.9fr)_minmax(0,1.6fr)_32px] gap-x-0";
// Header and read rows group related columns on soft bands: Length / Width / Height
// with their Unit ("Size") and Weight / Volume ("Per piece"), split by a white gap. The cells stretch
// to the row's height and carry the row's padding, so the bands run unbroken down the table.
const DIM_BANDS =
  `${DIM_GRID} [&>*]:px-1 [&>*]:py-1.5 [&>*]:self-stretch [&>*]:content-center [&>*:last-child]:!px-0 ` +
  "[&>*:nth-child(n+3):nth-child(-n+8)]:bg-slate-100/70 [&>*:nth-child(7)]:border-l-4 [&>*:nth-child(7)]:border-white";
// The line of group labels ("Size", "Per piece") over the Dimensions bands; Description
// keeps an empty line of the same height.
const GROUP_ROW = LABEL_TEXT;
// A field in an edited row: centred value, white on the column band.
const EDIT_FIELD = "text-center tabular-nums !bg-white";
const CENTERED_SELECT = "w-full [&_.ant-select-selection-item]:!text-center [&_.ant-select-selection-placeholder]:!text-center";
// Wider gaps and roomier number columns so the header labels no longer collide.
const DESC_GRID = "grid grid-cols-[2fr_1fr_0.7fr_1.1fr_1.1fr_1.2fr_0.8fr_32px] gap-x-0";
const DESC_COLS = `${DESC_GRID} items-center [&>*]:mx-1.5 [&>*:last-child]:!mx-0`;
// Read rows built like the Dimensions read rows (cells carry the padding and stretch to the
// row), so a row is as tall in both tables.
const DESC_CELLS = `${DESC_GRID} [&>*]:px-1.5 [&>*]:py-1.5 [&>*]:self-stretch [&>*]:content-center [&>*:last-child]:!px-0`;

// The two tables of the tab, each with its own open rows (useOpenRows).
type Table = "dims" | "desc";

export function CargoDetailsTab({
  shipment,
  onChange,
  focusContainerId,
  readOnly = false,
}: {
  shipment: ShipmentItem;
  /** Saves a table; rejects when the server refuses it (the caller says why). */
  onChange: (data: { cargoItems?: CargoItemLine[]; cargoDimensions?: CargoDimensionLine[]; expectedCargoDimensions?: CargoDimensionLine[]; expectedCargoItems?: CargoItemLine[] }) => Promise<unknown>;
  focusContainerId?: string | null;
  /**
   * The user may not change the shipment's details (lib/shipmentEditRule): the lines are shown, with
   * no Add, no row menu and no editing; the container tabs and Per piece / All pieces still switch.
   */
  readOnly?: boolean;
}) {
  // Containers that made it to the server (they have ids cargo lines can point
  // at). A row still being typed in the Container tab gets its panel after its
  // first save round-trips.
  // On an air job none (lib/cargo cargoContainers): its lines are one table, checked against the
  // shipment's own figures, whatever container rows it carries; a line keeps the container it names.
  const containers = useMemo(() => cargoContainers(shipment), [shipment]);
  const air = isAirFreight(shipment.freightMode);
  // The panel a line is shown in: its container's, or the shipment's own (always on an air job).
  const lineKey = useCallback((containerId: string | null | undefined) => (air ? NONE : keyOf(containerId)), [air]);
  // An air job that carries container rows (copied or read in): said under the check, so its pills
  // reading the shipment's figures, not the container's, are no surprise. True of an air consolidation
  // too: it is never held to a House B/L (heldToHouseBl, review of system-23).
  const airWithBoxes = air && (shipment.containers ?? []).some((c) => !!c.id);

  const [items, setItems] = useState<CargoItemLine[]>(() => shipment.cargoItems ?? []);
  // Dimension lines are held in their own unit (cm or inches) and sent in cm (lineInCm).
  const [dims, setDims] = useState<CargoDimensionLine[]>(() => (shipment.cargoDimensions ?? []).map(lineInUnit));
  // The container shown (its tab); both of its tables show at once.
  const [activeKey, setActiveKey] = useState<string | null>(null);
  // Weight and volume per piece or for all pieces (read after the first render: the browser's choice).
  const [figures, setFigures] = useState<Figures>("piece");
  useEffect(() => setFigures(readFigures()), []);
  const chooseFigures = (f: Figures) => {
    setFigures(f);
    try {
      localStorage.setItem(FIGURES_KEY, f);
    } catch {
      // Not remembered: it still applies until the page is left.
    }
  };
  // A total being typed, as typed (by row key), so "3000." is not rewritten while typing; the line
  // itself holds its per-piece share. Dropped when the field is left.
  const [typedTotals, setTypedTotals] = useState<Record<string, { kg?: string; m3?: string }>>({});
  // Dimension lines (by row key) whose ADR box was ticked before any ADR detail was typed.
  const [adrOn, setAdrOn] = useState<Set<string>>(() => new Set());
  const itemsRef = useRef(items);
  const dimsRef = useRef(dims);
  itemsRef.current = items;
  dimsRef.current = dims;
  const openItems = useOpenRows("desc");
  const openDims = useOpenRows("dims");

  const panelKeys = useMemo(() => panelKeysFor(containers.map((c) => c.id), items, dims), [containers, items, dims]);

  // What each table last saved (or loaded). The saved data coming back equal to it is
  // the save's own echo; anything else (another screen changed it, a refused save was
  // rolled back) is shown here — at once when no row is being edited, and always after
  // a refused save, so a refused line never stays on screen or in later saves.
  const shipmentRef = useRef(shipment);
  shipmentRef.current = shipment;
  const sentItems = useRef(itemsKey(shipment.cargoItems ?? []));
  const sentDims = useRef(dimsKey(shipment.cargoDimensions ?? []));
  // The dimension lines the server holds as far as this page knows (mock test council Y10): what it
  // loaded or last took over, else what it last sent. Each save sends them along, and the server
  // saves only while it still holds them - a page opened before an accepted remeasurement or a
  // colleague's save would else write its old lines back with its next line save. Refused, the
  // lines are read again (the write's refetch) and shown once no row is open.
  const baseDims = useRef<CargoDimensionLine[]>(shipment.cargoDimensions ?? []);
  // A line save was refused as changed meanwhile and the lines read again not drawn yet: the next resync
  // redraws them even with a row open (redrawsLines), and the base follows the drawing (heldLines).
  const dimsRefused = useRef<RefusedLines | null>(null);
  // The same two for the Description lines (mock test 5566).
  const baseItems = useRef<CargoItemLine[]>(shipment.cargoItems ?? []);
  const itemsRefused = useRef<RefusedLines | null>(null);
  // The Dimensions save on its way, true once the server has it: a new loading plan reads the lines
  // only after it (LoadingPlansCard). Null when none is.
  const dimsSaving = useRef<Promise<boolean> | null>(null);
  // Kept in refs so resync, called from effects and timers, sees the current values.
  const openRef = useRef({ items: openItems.indexes, dims: openDims.indexes });
  openRef.current = { items: openItems.indexes, dims: openDims.indexes };
  const pendingWrites = useIsMutating({ mutationKey: SHIPMENT_WRITE_KEY });
  // refused: after a refused save of one table (the row keys it carried). That table goes
  // back to what is saved even while a row is open, except a row being typed that was not
  // part of the refused save: it keeps its text and stays open. The other table follows
  // the normal rule.
  const resync = (refused?: { table: "items" | "dims"; rows: Set<string> }) => {
    const s = shipmentRef.current;
    const serverItems = s.cargoItems ?? [];
    const serverDims = s.cargoDimensions ?? [];
    const keys = panelKeysFor(cargoContainers(s).map((c) => c.id), serverItems, serverDims);
    const forceItems = refused?.table === "items";
    const iKey = itemsKey(serverItems);
    const redrawItems = redrawsLines({ differs: iKey !== sentItems.current, forced: forceItems, openRows: openRef.current.items.size, refusedSinceSave: itemsRefused.current !== null });
    baseItems.current = heldLines(baseItems.current, serverItems, { redraw: redrawItems });
    if (redrawItems) {
      sentItems.current = iKey;
      const gone = itemsRefused.current?.gone ?? (forceItems ? refused?.rows : undefined);
      const kept = keptRows(itemsRef.current, { open: openRef.current.items, gone, isEmpty: itemIsEmpty });
      itemsRefused.current = refusedAfterRedraw(itemsRefused.current, iKey, serverItems);
      setItems(withPanelRows([...serverItems, ...kept], keys, (l) => lineKey(l.containerId), emptyItem));
      openItems.set(kept.map((_, j) => serverItems.length + j));
    }
    const forceDims = refused?.table === "dims";
    const dKey = dimsKey(serverDims);
    const redraw = redrawsLines({ differs: dKey !== sentDims.current, forced: forceDims, openRows: openRef.current.dims.size, refusedSinceSave: dimsRefused.current !== null });
    baseDims.current = heldLines(baseDims.current, serverDims, { redraw });
    if (redraw) {
      sentDims.current = dKey;
      const drawn = serverDims.map(lineInUnit);
      const gone = dimsRefused.current?.gone ?? (forceDims ? refused?.rows : undefined);
      const kept = keptRows(dimsRef.current, { open: openRef.current.dims, gone, isEmpty: dimIsEmpty });
      // The lines read again after a refusal are drawn once; later reads follow the normal rule.
      dimsRefused.current = refusedAfterRedraw(dimsRefused.current, dKey, drawn);
      setDims(withPanelRows([...drawn, ...kept], keys, (l) => lineKey(l.containerId), (c) => emptyDim(c)));
      openDims.set(kept.map((_, j) => serverDims.length + j));
    }
  };
  // Not while a save is pending: a refetch between two queued saves would show the first
  // one's data over the second's edit. resync reads everything from refs, so the effect
  // runs on the saved data changing, not on every render, and calls the latest one.
  const resyncRef = useRef(resync);
  resyncRef.current = resync;
  useEffect(() => {
    if (pendingWrites === 0) resyncRef.current();
  }, [shipment.cargoItems, shipment.cargoDimensions, shipment.containers, pendingWrites]);

  // Seed each panel with an empty line to type into (kept local until edited —
  // empty lines are filtered out of every save). Keyed by the panels as text, so it runs
  // when a panel comes or goes (or the job turns air or back), not on every edit.
  const panelKeysText = panelKeys.join("|");
  useEffect(() => {
    const keys = panelKeysText.split("|");
    setItems((prev) => withPanelRows(prev, keys, (l) => lineKey(l.containerId), emptyItem));
    setDims((prev) => withPanelRows(prev, keys, (l) => lineKey(l.containerId), emptyDim));
  }, [panelKeysText, lineKey]);

  // Jumping in from the Container tab (a container number was clicked): open its tab.
  useEffect(() => {
    if (focusContainerId) setActiveKey(focusContainerId);
  }, [focusContainerId]);

  // Saves a table unless it holds what was last saved. A refused save shows the saved
  // lines again once the cache is rolled back.
  const sendItems = (list: CargoItemLine[]) => {
    const payload = list.filter((l) => !itemIsEmpty(l));
    const key = itemsKey(payload);
    if (key === sentItems.current) return;
    sentItems.current = key;
    const refused = { table: "items" as const, rows: new Set(payload.map(rowKey)) };
    // Held to the lines this page started from, as the dimension lines are (sendDims).
    const expectedCargoItems = baseItems.current;
    baseItems.current = payload;
    itemsRefused.current = null;
    onChange({ cargoItems: payload, expectedCargoItems }).catch((err) => {
      if (changedMeanwhile(err)) itemsRefused.current = { held: itemsKey(expectedCargoItems), gone: refused.rows };
      setTimeout(() => resync(refused), 50);
    });
  };
  const sendDims = (list: CargoDimensionLine[]) => {
    const payload = list.filter((l) => !dimIsEmpty(l)).map(lineInCm);
    const key = dimsKey(payload);
    if (key === sentDims.current) return;
    sentDims.current = key;
    // Saves go out one after another: the next one starts from what this one leaves.
    const expectedCargoDimensions = baseDims.current;
    baseDims.current = payload;
    dimsRefused.current = null;
    const refused = { table: "dims" as const, rows: new Set(payload.map(rowKey)) };
    const sent = onChange({ cargoDimensions: payload, expectedCargoDimensions });
    sent.catch((err) => {
      if (changedMeanwhile(err)) dimsRefused.current = { held: dimsKey(expectedCargoDimensions), gone: refused.rows };
      setTimeout(() => resync(refused), 50);
    });
    const saving = sent.then(
      () => true,
      () => false,
    );
    dimsSaving.current = saving;
    void saving.then(() => {
      if (dimsSaving.current === saving) dimsSaving.current = null;
    });
  };
  const messageApi = useMessages();
  // Weights typed since the last save, by row key: only those are read again, never a stored one. A Description
  // line's gross weight with what it held before (settledGrossWeight), a Dimensions line's with what was typed.
  const typedItemWeights = useRef(new Map<string, string>());
  const typedDimWeights = useRef(new Map<string, { per: "piece" | "total"; text: string }>());
  // The other figures typed since the last save, by row and kind: they stay as they read, and how is said (figureRead).
  const typedFigures = useRef(new Map<string, TypedFigure>());
  const noteFigure = (row: string, figure: TypedFigure) => {
    const key = `${row}|${figure.what}`;
    typedFigures.current.set(key, { ...figure, before: typedFigures.current.get(key)?.before ?? figure.before });
  };
  const typing = useNumberTyping();
  const sayFigures = () => {
    typing.left();
    for (const figure of typedFigures.current.values()) {
      const read = figureRead(figure);
      if (read) void messageApi[read.type]({ key: figureReadKey(figure.what), content: read.said });
    }
    typedFigures.current.clear();
  };
  const persistItems = () => {
    sayFigures();
    const next = itemsRef.current.map((l) => {
      const settled = typedItemWeights.current.has(rowKey(l)) ? settledGrossWeight(l.grossWeight, typedItemWeights.current.get(rowKey(l))) : null;
      if (!settled) return l;
      messageApi.warning({ key: WEIGHT_READ_KEY, content: settled.said });
      return settled.weight === l.grossWeight ? l : { ...l, grossWeight: settled.weight };
    });
    typedItemWeights.current.clear();
    if (next.some((l, i) => l !== itemsRef.current[i])) {
      itemsRef.current = next;
      setItems(next);
    }
    sendItems(next);
  };
  const persistDims = () => {
    sayFigures();
    const next = dimsRef.current.map((l) => {
      const typed = typedDimWeights.current.get(rowKey(l));
      if (!typed) return l;
      // One small piece may well weigh 1.234 kg: it is said, not changed. All of a line together is a gross weight.
      if (typed.per === "piece") {
        const two = twoWayWeight(typed.text);
        if (!two) return l;
        messageApi.warning({ key: WEIGHT_READ_KEY, content: readAsDecimal("Weight per piece", two) });
        return l;
      }
      // A stored total is shown to two decimals at most, so one that reads two ways was always typed.
      const settled = settledGrossWeight(typed.text, undefined);
      if (!settled) return l;
      messageApi.warning({ key: WEIGHT_READ_KEY, content: settled.said });
      return { ...l, weightPerPcKg: perPieceText(num(settled.weight), piecesOf(l)) };
    });
    typedDimWeights.current.clear();
    if (next.some((l, i) => l !== dimsRef.current[i])) {
      dimsRef.current = next;
      setDims(next);
    }
    sendDims(next);
  };
  // A line open with something in it that leaving its field would save.
  const typedInItems = () => openRef.current.items.size > 0 && itemsKey(itemsRef.current) !== sentItems.current;
  const typedInDims = () => openRef.current.dims.size > 0 && dimsTyped(dimsRef.current, { sent: sentDims.current, base: baseDims.current });
  useKeepTyped(
    () => typedInItems() || typedInDims(),
    () => {
      if (typedInItems()) persistItems();
      if (typedInDims()) persistDims();
    },
  );
  // New loading plan: a line still being typed is sent, and the plan opens once the server has the
  // lines. A refused save keeps the user here, where the refusal is shown.
  const dimsSavedForPlan = () => {
    persistDims();
    return dimsSaving.current ?? Promise.resolve(true);
  };

  // Both tables behave like the container rows: a filled row collapses to a read-only
  // line when focus leaves it, and a double-click opens it again. An empty row stays open.
  const itemIsOpen = (idx: number) => !readOnly && (openItems.isOpen(idx) || itemIsEmpty(items[idx] ?? ({} as CargoItemLine)));
  const dimIsOpen = (idx: number) => !readOnly && (openDims.isOpen(idx) || dimIsEmpty(dims[idx] ?? ({} as CargoDimensionLine)));

  const patchItem = (idx: number, p: Partial<CargoItemLine>) => {
    // Typing keeps the row open, so it cannot collapse mid-word.
    openItems.open(idx);
    setItems((r) => r.map((l, j) => (j === idx ? { ...l, ...p } : l)));
  };
  // A change that gives the line all three sizes clears the volume typed for it, so it cannot
  // come back from hiding when a size is cleared later.
  const patchDim = (idx: number, p: Partial<CargoDimensionLine>) => {
    openDims.open(idx);
    setDims((r) => r.map((l, j) => (j === idx ? withoutTypedVolumeWhenSized({ ...l, ...p }) : l)));
  };

  const patchSize = (idx: number, line: CargoDimensionLine, what: "Length" | "Width" | "Height", field: "lengthCm" | "widthCm" | "heightCm", typed: string) => {
    const text = typing.read(`${rowKey(line)}|${field}`, line[field], typed, true, SIZE_DIGITS);
    noteFigure(rowKey(line), { what, before: line[field], text, unit: line.dimensionUnit === "in" ? "in" : "cm" });
    patchDim(idx, { [field]: text });
  };

  // "All pieces": a total typed for a line is stored as its per-piece share. Only once the line has
  // its pieces (the fields wait for them): without them there is nothing to share it over.
  const patchTotal = (idx: number, line: CargoDimensionLine, field: "kg" | "m3", text: string) => {
    const pieces = piecesOf(line);
    if (!pieces) return;
    setTypedTotals((t) => ({ ...t, [rowKey(line)]: { ...t[rowKey(line)], [field]: text } }));
    if (field === "kg") typedDimWeights.current.set(rowKey(line), { per: "total", text });
    const share = perPieceText(num(text), pieces);
    patchDim(idx, field === "kg" ? { weightPerPcKg: share } : { volumePerPcM3: share });
  };
  const leaveTotal = (line: CargoDimensionLine) => {
    setTypedTotals((t) => {
      const rest = { ...t };
      delete rest[rowKey(line)];
      return rest;
    });
    persistDims();
  };
  // Line totals (by row key) kept while the line's Pcs is cleared to type another number: shared
  // out over the new pieces once they are typed, so the totals survive retyping Pcs.
  const keptTotals = useRef<Record<string, { kg: number; m3: number }>>({});
  // Pieces changed under "All pieces": the line's totals stay, so its per-piece share follows -
  // worked out each time from the total (lineTotal), never from the last share, so it cannot drift.
  // A volume worked out from the sizes is per piece by nature; only a typed one is shared out.
  const patchPieces = (idx: number, line: CargoDimensionLine, pieces: string) => {
    if (figures !== "total") return patchDim(idx, { pieces });
    const key = rowKey(line);
    const before = piecesOf(line);
    const after = Math.max(0, Math.floor(num(pieces)));
    const typedVolume = !hasAllSizes(lineInCm(line));
    const totals = before
      ? { kg: lineTotal(num(line.weightPerPcKg), before), m3: typedVolume ? lineTotal(num(line.volumePerPcM3), before) : 0 }
      : keptTotals.current[key];
    if (!after) {
      // No pieces: the shares stay as they are (the line counts nothing) and the totals are kept.
      if (totals) keptTotals.current[key] = totals;
      return patchDim(idx, { pieces });
    }
    delete keptTotals.current[key];
    // A line that never had pieces has no totals yet: its per-piece values are its own.
    if (!totals) return patchDim(idx, { pieces });
    const p: Partial<CargoDimensionLine> = { pieces, weightPerPcKg: perPieceText(totals.kg, after) };
    if (typedVolume) p.volumePerPcM3 = perPieceText(totals.m3, after);
    patchDim(idx, p);
  };

  // A line's ADR details show while its ADR box is ticked. Ticking only opens the fields (the
  // line has no ADR data until one is typed); unticking clears them and saves.
  const handleAdrToggle = (idx: number, line: CargoDimensionLine, on: boolean) => {
    const key = rowKey(line);
    setAdrOn((s) => {
      const next = new Set(s);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
    if (on) return;
    patchDim(idx, { adrUn: null, adrClass: null, adrPackingGroup: null, adrLimitedQuantity: false });
    setTimeout(persistDims, 0);
  };

  const addItem = (panelKey: string) =>
    setItems((r) => [...r, emptyItem(panelKey === NONE ? null : panelKey)]);
  // A new line takes the unit of the last line of its panel (cm when there is none).
  const addDim = (panelKey: string) =>
    setDims((r) => {
      const last = [...r].reverse().find((l) => lineKey(l.containerId) === panelKey);
      return [...r, emptyDim(panelKey === NONE ? null : panelKey, last?.dimensionUnit === "in" ? "in" : "cm")];
    });

  // Removing a panel's last line just clears it (reference-UI behavior). The line itself is
  // looked for, not an index taken when Delete was clicked: should the lines have changed
  // meanwhile (e.g. another screen's save came in while the question was open), the line asked
  // about goes, or nothing when it is gone. Open rows are tracked by index, which shifts on
  // removal, so every row goes back to read mode.
  const removeItem = (line: CargoItemLine) => {
    const list = itemsRef.current;
    if (!list.includes(line)) return;
    const next =
      panelSize(list, line, lineKey) > 1 ? list.filter((l) => l !== line) : list.map((l) => (l === line ? emptyItem(l.containerId ?? null) : l));
    setItems(next);
    openItems.reset();
    sendItems(next);
  };
  // Copy from a row's "⋯": the same line again, right under it, and saved. A JSON copy, so
  // it gets a row key of its own (rowKey lives on a Symbol, which JSON drops). Open rows
  // are tracked by index, which shifts, so every row goes back to read mode.
  const copyItem = (idx: number) => {
    const src = itemsRef.current[idx];
    if (!src) return;
    const next = [...itemsRef.current.slice(0, idx + 1), JSON.parse(JSON.stringify(src)) as CargoItemLine, ...itemsRef.current.slice(idx + 1)];
    setItems(next);
    openItems.reset();
    sendItems(next);
  };
  const copyDim = (idx: number) => {
    const src = dimsRef.current[idx];
    if (!src) return;
    const next = [...dimsRef.current.slice(0, idx + 1), JSON.parse(JSON.stringify(src)) as CargoDimensionLine, ...dimsRef.current.slice(idx + 1)];
    setDims(next);
    openDims.reset();
    sendDims(next);
  };
  const removeDim = (line: CargoDimensionLine) => {
    const list = dimsRef.current;
    if (!list.includes(line)) return;
    const next =
      panelSize(list, line, lineKey) > 1
        ? list.filter((l) => l !== line)
        : list.map((l) => (l === line ? emptyDim(l.containerId ?? null, l.dimensionUnit === "in" ? "in" : "cm") : l));
    setDims(next);
    openDims.reset();
    sendDims(next);
  };

  // What a shipment with no container at all declares for its cargo (Pcs, Total Weight in tons,
  // Total Volume in Shipment Details): its lines are checked against that, as a container's are.
  // With containers, lines left outside them are only a part of the cargo: no figure to check against.
  const shipmentDeclared = useMemo<DeclaredFigures | null>(
    () => (containers.length > 0 ? null : shipmentDeclaredFigures(shipment)),
    [containers.length, shipment],
  );
  // What was booked (Booked Dimensions, the lines of the quote the shipment was made from - owner's answer
  // 22 Nov): the Booked Dimensions tile holds all the shipment's Dimensions lines against it. The Dimensions
  // and Description tables are checked as before.
  const bookedDeclared = useMemo<DeclaredFigures | null>(() => bookedDeclaredFigures(shipment.bookedDimensions), [shipment.bookedDimensions]);
  // A sea consolidation with containers (owner's answer 22 Nov): its Dimensions - all its lines - are checked against
  // its House B/L's figures, the Warehouse tab's Bill Of Lading Details; its container is the master's box, whose
  // figures are the whole box's. Nothing declared ("/ —") until a B/L was read. Its Description likewise. A road, air
  // or container-less consolidation has no master's box: checked as before (heldToHouseBl, review of system-23).
  const held = heldToHouseBl(shipment, containers.length);
  const houseBlDeclared = useMemo(
    () => (held ? houseBlDeclaredFigures(readHouseBlFigures(shipment.houseBlFigures, shipment.houseBolNumber)) : null),
    [held, shipment.houseBlFigures, shipment.houseBolNumber],
  );

  // Everything one tab shows: its lines, their totals and how they compare with what the
  // container declares (dimensions always; descriptions once there are any).
  const panelOf = (key: string) => {
    const container = containers.find((c) => c.id === key) ?? null;
    // The figures the lines are checked against: their container's, or a container-less shipment's
    // own. Lines outside the containers of a shipment that has some have none ("/ —"): the pills
    // still show, as every table shows them.
    const declared: DeclaredFigures = container ?? shipmentDeclared ?? NOTHING_DECLARED;
    const panelItems = items.map((l, idx) => ({ l, idx })).filter(({ l }) => lineKey(l.containerId) === key);
    const panelDims = dims.map((l, idx) => ({ l, idx })).filter(({ l }) => lineKey(l.containerId) === key);
    // Held to the House B/L, all the lines - the Line value's too - against it; the dot as the pills (lib/cargo).
    const { check, descCheck, descCiv, matched } = cargoPanelCheck({
      panel: { dims: panelDims.map(({ l }) => l), items: panelItems.map(({ l }) => l) },
      all: { dims, items },
      declared,
      houseBl: houseBlDeclared,
    });
    const index = container ? containers.indexOf(container) : -1;
    const label = container ? container.containerNumber || `Container #${index + 1}` : "No container";
    return { key, container, label, panelItems, panelDims, check, descCheck, descCiv, matched };
  };

  const panels = panelKeys.map(panelOf);
  const active = panels.find((p) => p.key === activeKey) ?? panels[0]!;
  const { check, descCheck, descCiv } = active;
  // whose figures the pills hold: the tab's container, the container-less shipment's own, or none
  const against: CheckAgainst = active.container ? "Container" : shipmentDeclared ? "Shipment" : "No container";
  // Under Dimensions and Description alike.
  const dimsAgainst: CheckAgainst = houseBlDeclared ? "Bill Of Lading" : against;
  // Read-only, the empty line each table keeps to type into is not shown.
  const panelItems = readOnly ? active.panelItems.filter(({ l }) => !itemIsEmpty(l)) : active.panelItems;
  const panelDims = readOnly ? active.panelDims.filter(({ l }) => !dimIsEmpty(l)) : active.panelDims;
  // A row's "⋯" (Copy, Delete), or the empty cell that keeps its column when read-only.
  const rowMenu = (label: string, onCopy: () => void, onDelete: () => void) =>
    readOnly ? <span /> : <RowActionsMenu label={label} onCopy={onCopy} onDelete={onDelete} />;
  // What was booked, as the quote had it: shown as it is, each line in cm.
  const booked = shipment.bookedDimensions ?? [];
  // Every Dimensions line, of every container, against what was booked.
  const bookedCheck = bookedDeclared ? checkConsistency(bookedDeclared, dims.filter((l) => !dimIsEmpty(l)).map(lineInCm)) : null;
  // The table's two header rows (the bands and the column names), the same over Dimensions and Booked Dimensions.
  const dimsHead = (
    <>
              {/* The group labels over the banded columns, each the top of its band. */}
              <div className={`${DIM_GRID} px-1 ${GROUP_ROW}`}>
                <span className="col-span-2" />
                <span className="col-span-4 text-center bg-slate-100/70 rounded-t-lg pt-1.5 pb-0.5">Size</span>
                {/* The band's label is its switch: weight and volume per piece, or for all the pieces of a line. */}
                <span className="col-span-2 flex justify-center gap-0.5 bg-slate-100/70 rounded-t-lg pt-1 pb-0.5 border-l-4 border-white" role="radiogroup" aria-label="Weight and volume">
                  {(
                    [
                      ["piece", "Per piece"],
                      ["total", "All colli"],
                    ] as const
                  ).map(([f, text]) => (
                    <button
                      key={f}
                      type="button"
                      role="radio"
                      aria-checked={figures === f}
                      onClick={() => chooseFigures(f)}
                      title={f === "piece" ? "Weight and volume of one piece" : "Weight and volume of all the colli of a line together"}
                      className={[
                        "px-1.5 rounded uppercase tracking-wider cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-indigo-400",
                        figures === f ? "bg-indigo-600 text-white" : "text-slate-500 hover:text-slate-700",
                      ].join(" ")}
                    >
                      {text}
                    </button>
                  ))}
                </span>
                <span className="col-span-3" />
              </div>
              <div className={`${DIM_BANDS} px-1 ${LABEL_TEXT} border-b border-slate-200 [&>*]:!pt-0 [&>*]:!pb-1.5`}>
                <span className="text-center truncate">Colli</span>
                <span className="text-center truncate">Packages</span>
                <span className="text-center truncate">Length</span>
                <span className="text-center truncate">Width</span>
                <span className="text-center truncate">Height</span>
                <span className="text-center truncate">Unit</span>
                <span className="text-center truncate">Weight (kg)</span>
                <span className="text-center truncate">Volume (m³)</span>
                <span className="text-center truncate">Cargo Stackability</span>
                {/* The longest header: it wraps onto two lines on a narrow screen rather than being cut. */}
                <span className="text-center leading-tight">Dangerous goods</span>
                <span />
              </div>
    </>
  );
  // A dimension line as text - in Dimensions until double-clicked (`onOpen`), and every line of Booked
  // Dimensions, which is never edited (no `onOpen`, no menu).
  const dimReadRow = (l: CargoDimensionLine, lineClass: string, onOpen: (() => void) | undefined, menu: React.ReactNode) => {
    const vpc = dimensionVolumePerPiece(lineInCm(l));
    // With length, width and height the volume is worked out; without them it is typed.
    const sized = hasAllSizes(lineInCm(l));
    return (
                    <div
                      key={rowKey(l)}
                      className={`${DIM_BANDS} px-1 ${lineClass} text-[13px] text-slate-700 ${onOpen ? "cursor-pointer hover:bg-slate-50/60" : ""}`}
                      onDoubleClick={onOpen}
                      title={onOpen ? "Double-click to edit" : undefined}
                    >
                      <span className="text-center tabular-nums font-medium text-slate-900">{l.pieces || DASH}</span>
                      <span className="text-center truncate">{l.packageType || DASH}</span>
                      <span className="text-center tabular-nums">{l.lengthCm || DASH}</span>
                      <span className="text-center tabular-nums">{l.widthCm || DASH}</span>
                      <span className="text-center tabular-nums">{l.heightCm || DASH}</span>
                      <span className="text-center text-xs font-semibold uppercase text-slate-500">{l.dimensionUnit === "in" ? "inch" : "cm"}</span>
                      {figures === "total" ? (
                        // Without pieces a line has no totals (it counts nothing): "—", and why.
                        <>
                          <span className="text-center tabular-nums" title={!piecesOf(l) && num(l.weightPerPcKg) ? NO_PIECES_HINT : undefined}>
                            {totalText(num(l.weightPerPcKg), piecesOf(l), 2) || DASH}
                          </span>
                          <span
                            className={`text-center tabular-nums ${sized ? "text-slate-500" : ""}`}
                            title={!piecesOf(l) && vpc ? NO_PIECES_HINT : vpc && !sized ? "Typed (no dimensions)" : undefined}
                          >
                            {vpc && piecesOf(l) ? (vpc * piecesOf(l)).toFixed(3) : DASH}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="text-center tabular-nums">{l.weightPerPcKg || DASH}</span>
                          <span className={`text-center tabular-nums ${sized ? "text-slate-500" : ""}`} title={vpc && !sized ? "Typed (no dimensions)" : undefined}>
                            {vpc ? vpc.toFixed(3) : DASH}
                          </span>
                        </>
                      )}
                      <span className="text-center leading-snug break-words" title={l.stackable || undefined}>{l.stackable || DASH}</span>
                      {/* The whole ADR summary, wrapping onto a second line rather than being cut. */}
                      <span className="text-center text-amber-700 font-medium leading-snug break-words" title={adrSummary(l)}>
                        {hasAdr(l) ? adrSummary(l) : <span className={`${EMPTY} font-normal`}>—</span>}
                      </span>
                      {menu}
                    </div>
                  );
  };

  const noLines = (what: string) => (readOnly ? <div className={EMPTY_STATE}>No {what} lines yet.</div> : null);

  // A thin line between rows; the last row has none, so the line of the totals row (or of the
  // pills under the table) is the only one under it - the same thick line as under Container Details.
  const rowLine = (i: number, count: number) => (i < count - 1 ? "border-b border-slate-100" : "");

  // Under the table of a container: its lines against what the container declares.
  const checkStrip = (pills: React.ReactNode) => (
    <div className="flex items-center gap-2 flex-wrap mt-1 pt-3 px-1 border-t-2 border-slate-200">{pills}</div>
  );

  // Delete from a row's "⋯": a line with anything in it asks first; an empty line just goes.
  const [confirmDelete, setConfirmDelete] = useState<DeleteRequest | null>(null);
  const deleteLine = (req: DeleteRequest) => (req.table === "dims" ? removeDim(req.line) : removeItem(req.line));
  const askDelete = (req: DeleteRequest) => {
    const empty = req.table === "dims" ? dimIsEmpty(req.line) : itemIsEmpty(req.line);
    if (empty) deleteLine(req);
    else setConfirmDelete(req);
  };
  // What the confirmation names: the line's pieces and size (in the unit it was typed in),
  // or its description.
  const deleteDescription = (() => {
    if (!confirmDelete) return "";
    if (confirmDelete.table === "dims") {
      const l = confirmDelete.line;
      const size = [l.lengthCm, l.widthCm, l.heightCm].every(Boolean) ? `${l.lengthCm} × ${l.widthCm} × ${l.heightCm} ${unitLabel(l.dimensionUnit)}` : "";
      const what = [l.pieces && `${l.pieces} colli`, size].filter(Boolean).join(", ");
      return `The dimension line${what ? ` (${what})` : ""} will be deleted.`;
    }
    const l = confirmDelete.line;
    return `The description line${l.cargoDescription ? ` "${l.cargoDescription}"` : ""} will be deleted.`;
  })();

  // Add: a small filled "+" laid over the table header's right end, above the rows' "⋯" -
  // as in Container Details. Outside the scroll box so nothing clips it; the header keeps
  // its height. Each table has its own.
  const addButton = (table: Table) => readOnly ? null : (
    <Tooltip title={table === "dims" ? "Add dimension" : "Add description"}>
      <Button
        size="small"
        type="primary"
        icon={<PlusOutlined className="text-[11px]" />}
        aria-label={table === "dims" ? "Add dimension" : "Add description"}
        onClick={() => (table === "dims" ? addDim(active.key) : addItem(active.key))}
        // On the column titles' line (under the group labels), the same place in both tables.
        className={`${ADD_BTN} !absolute top-[19px] right-[9px] z-10`}
      />
    </Tooltip>
  );

  return (
    // Each table in its own card, under its title bar, with Add on its header: Dimensions,
    // and under it Description. With more than one container, the containers as tabs sit in a
    // card above both, since they switch both tables. The page's own tab already says
    // "Cargo Details", so there is no title bar.
    <div className="flex flex-col gap-3">
      <ConfirmModal
        open={!!confirmDelete}
        danger
        title="Delete line?"
        description={deleteDescription}
        confirmLabel="Delete"
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (confirmDelete) deleteLine(confirmDelete);
          setConfirmDelete(null);
        }}
      />
      {panels.length > 1 && (
        // The containers as tabs - only when there is more than one to choose from. A container's
        // dot shows once it has lines and they are checked against a figure (cargoPanelCheck).
        <div className={`${CARD} overflow-hidden`}>
          <ContainerTabs
            className="px-3"
            activeKey={active.key}
            onChange={setActiveKey}
            tabs={panels.map((p) => ({
              key: p.key,
              label: p.label,
              type: p.container?.type,
              isContainer: !!p.container,
              matched: p.container ? p.matched : null,
            }))}
          />
        </div>
      )}

      <SectionCard title="Dimensions">
        <div className="relative @container">
          {addButton("dims")}
          {/* Where the table is wider than its card it ends before the "+", which would lie over a column's title. */}
          <div className={`overflow-x-auto${readOnly ? "" : " @max-[1000px]:mr-10"}`}>
            <div className="min-w-[1000px]">
              {dimsHead}

              {panelDims.map(({ l, idx }, i) => {
                if (!dimIsOpen(idx)) {
                  return dimReadRow(l, rowLine(i, panelDims.length), readOnly ? undefined : () => openDims.open(idx), rowMenu("Dimension line actions", () => copyDim(idx), () => askDelete({ table: "dims", line: l })));
                }
                const vpc = dimensionVolumePerPiece(lineInCm(l));
                // With length, width and height the volume is worked out; without them it is typed.
                const sized = hasAllSizes(lineInCm(l));
                const adrShown = hasAdr(l) || adrOn.has(rowKey(l));
                // Under "All pieces": the line's totals as their fields show them.
                const shownKg = typedTotals[rowKey(l)]?.kg ?? totalText(num(l.weightPerPcKg), piecesOf(l), 2);
                const shownM3 = typedTotals[rowKey(l)]?.m3 ?? totalText(num(l.volumePerPcM3), piecesOf(l), 3);
                return (
                  <div
                    key={rowKey(l)}
                    className={rowLine(i, panelDims.length)}
                    data-edit-row="dims"
                    onBlur={openDims.onRowBlur(idx)}
                    onKeyDown={openDims.onRowKeyDown(idx)}
                  >
                    {/* Built like the read row (same banded cells, each control inside its
                        cell), so double-clicking a line only turns its values into fields -
                        nothing in the table moves or loses its band. */}
                    {/* Less padding than the read row's: a field is taller than a line of text, and the row must
                        stay as tall as it was, or the rows below move (QA SHP-0424). */}
                    <div className={`${DIM_BANDS} px-1 [&>*]:!py-[2.5px]`}>
                      {/* Numbers only: Colli whole, the rest may take a decimal point; at most 4 digits (weight 5). */}
                      <div>
                        <Input size="small" className={EDIT_FIELD} aria-label="Colli" inputMode="numeric" value={l.pieces} onChange={(e) => patchPieces(idx, l, typing.read(`${rowKey(l)}|pieces`, l.pieces, e.target.value, false, 4))} onBlur={persistDims} />
                      </div>
                      <div>
                        <Select
                          size="small"
                          className={CENTERED_SELECT}
                          aria-label="Package type"
                          onKeyDown={tabOutOfList}
                          value={l.packageType || undefined}
                          allowClear
                          placeholder="—"
                          options={PACK_TYPE_OPTIONS}
                          onChange={(v) => {
                            patchDim(idx, { packageType: v ?? "" });
                            setTimeout(persistDims, 0);
                          }}
                        />
                      </div>
                      <div>
                        <Input size="small" className={EDIT_FIELD} aria-label="Length" inputMode="decimal" value={l.lengthCm} onChange={(e) => patchSize(idx, l, "Length", "lengthCm", e.target.value)} onBlur={persistDims} />
                      </div>
                      <div>
                        <Input size="small" className={EDIT_FIELD} aria-label="Width" inputMode="decimal" value={l.widthCm} onChange={(e) => patchSize(idx, l, "Width", "widthCm", e.target.value)} onBlur={persistDims} />
                      </div>
                      <div>
                        <Input size="small" className={EDIT_FIELD} aria-label="Height" inputMode="decimal" value={l.heightCm} onChange={(e) => patchSize(idx, l, "Height", "heightCm", e.target.value)} onBlur={persistDims} />
                      </div>
                      <div>
                        {/* The unit of the three sizes: the numbers stay as typed, only their unit changes. */}
                        <Select
                          size="small"
                          className={CENTERED_SELECT}
                          aria-label="Size unit"
                          onKeyDown={tabOutOfList}
                          value={l.dimensionUnit === "in" ? "in" : "cm"}
                          options={DIMENSION_UNITS}
                          onChange={(v: DimensionUnit) => {
                            patchDim(idx, { dimensionUnit: v });
                            setTimeout(persistDims, 0);
                          }}
                        />
                      </div>
                      {/* Per piece, or under "All pieces" the line's total, stored as its per-piece share (a total may take a digit more). */}
                      <div>
                        {figures === "total" ? (
                          <Input
                            size="small"
                            className={EDIT_FIELD}
                            aria-label="Weight of all colli (kg)"
                            inputMode="decimal"
                            disabled={!piecesOf(l)}
                            placeholder={piecesOf(l) ? undefined : "Colli first"}
                            title={piecesOf(l) ? undefined : NO_PIECES_HINT}
                            value={shownKg}
                            onChange={(e) => patchTotal(idx, l, "kg", typing.read(`${rowKey(l)}|kg`, shownKg, e.target.value, true, 6))}
                            onBlur={() => leaveTotal(l)}
                          />
                        ) : (
                          <Input size="small" className={EDIT_FIELD} aria-label="Weight per piece (kg)" inputMode="decimal" value={l.weightPerPcKg} onChange={(e) => {
                            const text = typing.read(`${rowKey(l)}|weightPerPcKg`, l.weightPerPcKg, e.target.value, true, 5);
                            typedDimWeights.current.set(rowKey(l), { per: "piece", text });
                            patchDim(idx, { weightPerPcKg: text });
                          }} onBlur={persistDims} />
                        )}
                      </div>
                      {/* Worked out from the sizes, so plain text as in the read row; without all three it is typed (at most 4 digits before the point). */}
                      {sized ? (
                        <span className="text-center text-[13px] tabular-nums text-slate-500">
                          {vpc && (figures !== "total" || piecesOf(l)) ? (figures === "total" ? vpc * piecesOf(l) : vpc).toFixed(3) : DASH}
                        </span>
                      ) : figures === "total" ? (
                        <div>
                          {/* More than the server takes per piece shows here, before the save is refused. */}
                          <Input
                            size="small"
                            className={EDIT_FIELD}
                            aria-label="Volume of all colli (m³)"
                            inputMode="decimal"
                            disabled={!piecesOf(l)}
                            placeholder={piecesOf(l) ? "m³" : "Colli first"}
                            status={num(l.volumePerPcM3) > MAX_VOLUME_PER_PIECE_M3 ? "error" : undefined}
                            title={
                              !piecesOf(l)
                                ? NO_PIECES_HINT
                                : num(l.volumePerPcM3) > MAX_VOLUME_PER_PIECE_M3
                                  ? `At most ${MAX_VOLUME_PER_PIECE_M3} m³ per piece: ${piecesOf(l)} colli hold at most ${fmtNum(MAX_VOLUME_PER_PIECE_M3 * piecesOf(l))} m³`
                                  : undefined
                            }
                            value={shownM3}
                            onChange={(e) => {
                              const text = typing.read(`${rowKey(l)}|m3`, shownM3, e.target.value, true, 5);
                              noteFigure(rowKey(l), { what: "Volume", before: shownM3, text, unit: "m³" });
                              patchTotal(idx, l, "m3", text);
                            }}
                            onBlur={() => leaveTotal(l)}
                          />
                        </div>
                      ) : (
                        <div>
                          <Input size="small" className={EDIT_FIELD} aria-label="Volume per piece (m³)" inputMode="decimal" placeholder="m³" value={l.volumePerPcM3 ?? ""} onChange={(e) => {
                            const text = typing.read(`${rowKey(l)}|volumePerPcM3`, l.volumePerPcM3 ?? "", e.target.value, true, 4);
                            noteFigure(rowKey(l), { what: "Volume", before: l.volumePerPcM3 ?? "", text, unit: "m³" });
                            patchDim(idx, { volumePerPcM3: text });
                          }} onBlur={persistDims} />
                        </div>
                      )}
                      <div>
                        <Select
                          size="small"
                          className={CENTERED_SELECT}
                          aria-label="Cargo Stackability"
                          onKeyDown={tabOutOfList}
                          value={l.stackable || undefined}
                          allowClear
                          placeholder="—"
                          popupMatchSelectWidth={false}
                          options={STACKABLE_OPTIONS.map((s) => ({ value: s }))}
                          onChange={(v) => {
                            patchDim(idx, { stackable: v ?? "" });
                            setTimeout(persistDims, 0);
                          }}
                        />
                      </div>
                      <div className="flex justify-center">
                        <Checkbox aria-label="Dangerous goods" checked={adrShown} onChange={(e) => handleAdrToggle(idx, l, e.target.checked)} />
                      </div>
                      <RowActionsMenu label="Dimension line actions" onCopy={() => copyDim(idx)} onDelete={() => askDelete({ table: "dims", line: l })} />
                    </div>
                    {adrShown && <CargoDimensionAdrFields line={l} onPatch={(p) => patchDim(idx, p)} onCommit={persistDims} />}
                  </div>
                );
              })}

              {panelDims.length === 0 && noLines("dimension")}
            </div>
            {/* The sums of the lines against what is declared, under every table. */}
            {checkStrip(
                <>
                  <CheckPill against={dimsAgainst} label="Colli" m={check.pcs} decimals={0} />
                  <CheckPill against={dimsAgainst} label="Weight" m={check.kg} decimals={check.kg.decimals} unit="kg" />
                  <CheckPill against={dimsAgainst} label="Volume" m={check.m3} decimals={3} unit="m³" />
                </>,
              )}
            {airWithBoxes && (
              <div className={`mt-2 px-1 ${HINT}`}>
                Air freight: the lines are checked against the shipment&apos;s Colli, Total Weight and Total Volume. The container on Container Details is not used here.
              </div>
            )}
          </div>
        </div>
      </SectionCard>

      {/* The warehouse's remeasurement against the lines above, and accepting it. */}
      <RemeasuredCard shipment={shipment} readOnly={readOnly} />

      {/* The loading plans made from these lines (Loading Planner). Air freight is not loaded into containers. */}
      {!air && <LoadingPlansCard kind="shipment" id={shipment.id} newPlanKey={shipment.id} startsEmpty={dims.every(dimIsEmpty) && booked.every(dimIsEmpty)} beforeNewPlan={dimsSavedForPlan} />}

      <SectionCard title="Description">
        <div className="relative @container">
          {addButton("desc")}
          <div className={`overflow-x-auto${readOnly ? "" : " @max-[860px]:mr-10"}`}>
            <div className="min-w-[860px]">
              {/* As tall as the Dimensions group labels, so both headers are built alike and
                  Add sits at the same place on both. */}
              <div aria-hidden className={`${GROUP_ROW} pt-1.5 pb-0.5 invisible`}>
                Size
              </div>
              <div className={`${DESC_COLS} px-1 pb-1.5 ${LABEL_TEXT} border-b border-slate-200`}>
                <span className="truncate">Cargo Description</span>
                <span className="text-center truncate">HS Code</span>
                <span className="text-center truncate">Colli</span>
                <span className="text-center truncate">Packages</span>
                <span className="text-center truncate">Gross Weight (kg)</span>
                <span className="text-center truncate" title="The line's own invoice value. The job's Invoice Value in Shipment Details and Customs is the total of its commercial invoices.">Line Value</span>
                <span className="text-center truncate">Currency</span>
                <span />
              </div>

              {panelItems.map(({ l, idx }, i) =>
                !itemIsOpen(idx) ? (
                  <div
                    key={rowKey(l)}
                    className={`${DESC_CELLS} px-1 ${rowLine(i, panelItems.length)} text-[13px] text-slate-700 ${readOnly ? "" : "cursor-pointer hover:bg-slate-50/60"}`}
                    onDoubleClick={readOnly ? undefined : () => openItems.open(idx)}
                    title={readOnly ? undefined : "Double-click to edit"}
                  >
                    <span className="font-medium text-slate-900 truncate">{l.cargoDescription || DASH}</span>
                    <span className="tabular-nums text-center truncate">{l.hsCode || DASH}</span>
                    <span className="text-center tabular-nums">{l.pieces || DASH}</span>
                    <span className="text-center truncate">{l.packageType || DASH}</span>
                    <span className="text-center tabular-nums">{l.grossWeight || DASH}</span>
                    <span className="text-center tabular-nums">{l.commercialInvoiceValue || DASH}</span>
                    <span className="text-center truncate">{l.currency || DASH}</span>
                    {rowMenu("Description line actions", () => copyItem(idx), () => askDelete({ table: "items", line: l }))}
                  </div>
                ) : (
                  <div
                    key={rowKey(l)}
                    // As tall as the read row, like the Dimensions edit row: nothing below moves (QA SHP-0424).
                    className={`${DESC_COLS} px-1 py-[2.5px] ${rowLine(i, panelItems.length)}`}
                    data-edit-row="desc"
                    onBlur={openItems.onRowBlur(idx)}
                    onKeyDown={openItems.onRowKeyDown(idx)}
                  >
                    <Input size="small" aria-label="Cargo description" value={l.cargoDescription} placeholder="PLASTIC PARTS OF SPEAKER" onChange={(e) => patchItem(idx, { cargoDescription: e.target.value })} onBlur={persistItems} />
                    {/* HS code is a tariff number — digits only (separators are dropped). */}
                    <Input
                      size="small"
                      className="text-center"
                      aria-label="HS code"
                      inputMode="numeric"
                      value={l.hsCode}
                      placeholder="85319000"
                      onChange={(e) => patchItem(idx, { hsCode: e.target.value.replace(/\D/g, "") })}
                      onBlur={persistItems}
                    />
                    <Input size="small" className="text-center" aria-label="Colli" value={l.pieces} inputMode="numeric" onChange={(e) => patchItem(idx, { pieces: typing.read(`${rowKey(l)}|pieces`, l.pieces, e.target.value, false) })} onBlur={persistItems} />
                    {/* Picked from the list only (typing filters it); free text is not taken. Its empty box says "Select...": a grey "Pallet(s)" looked picked but saved nothing (user council O22). */}
                    <SearchSelect
                      size="small"
                      className={CENTERED_SELECT}
                      aria-label="Package type"
                      onKeyDown={tabOutOfList}
                      value={l.packageType || undefined}
                      placeholder="Select..."
                      allowClear
                      options={PACK_TYPE_OPTIONS}
                      onChange={(v?: string) => {
                        patchItem(idx, { packageType: v ?? "" });
                        setTimeout(persistItems, 0);
                      }}
                      onBlur={persistItems}
                    />
                    {/* Numbers only: digits and one decimal point. */}
                    <Input size="small" className="text-center" aria-label="Gross weight (kg)" value={l.grossWeight} inputMode="decimal" onChange={(e) => {
                        if (!typedItemWeights.current.has(rowKey(l))) typedItemWeights.current.set(rowKey(l), l.grossWeight);
                        patchItem(idx, { grossWeight: typing.read(`${rowKey(l)}|grossWeight`, l.grossWeight, e.target.value) });
                      }} onBlur={persistItems} />
                    <Input size="small" className="text-center" aria-label="Line value" value={l.commercialInvoiceValue} placeholder="12 500" inputMode="decimal" onChange={(e) => {
                        const text = typing.read(`${rowKey(l)}|value`, l.commercialInvoiceValue, e.target.value);
                        noteFigure(rowKey(l), { what: "Line value", before: l.commercialInvoiceValue, text, unit: l.currency });
                        patchItem(idx, { commercialInvoiceValue: text });
                      }} onBlur={persistItems} />
                    {/* Picked from the list only, found by code or name: "eu" typed behind the USD there was saved as "USDEU" (SHP-0736). */}
                    <SearchSelect<string, (typeof CURRENCY_OPTIONS)[number]>
                      size="small"
                      className={CENTERED_SELECT}
                      aria-label="Currency"
                      onKeyDown={tabOutOfList}
                      value={l.currency || undefined}
                      placeholder="Select..."
                      allowClear
                      options={CURRENCY_OPTIONS}
                      filterOption={(input, o) => foldIncludes(`${o?.value ?? ""} ${o?.name ?? ""}`, input)}
                      optionRender={(o) => (
                        <span>
                          {o.data.value} <span className="text-slate-400 text-xs">{o.data.name}</span>
                        </span>
                      )}
                      popupMatchSelectWidth={false}
                      onChange={(v?: string) => {
                        patchItem(idx, { currency: v ?? "" });
                        setTimeout(persistItems, 0);
                      }}
                      onBlur={persistItems}
                    />
                    <RowActionsMenu label="Description line actions" onCopy={() => copyItem(idx)} onDelete={() => askDelete({ table: "items", line: l })} />
                  </div>
                ),
              )}

              {panelItems.length === 0 && noLines("description")}
            </div>
            {/* The tab's dot counts these once the container has description lines. */}
            {checkStrip(
                <>
                  <CheckPill against={dimsAgainst} label="Colli" m={descCheck.pcs} decimals={0} />
                  <CheckPill against={dimsAgainst} label="Weight" m={descCheck.kg} decimals={descCheck.kg.decimals} unit="kg" />
                  {/* The lines' invoice value total, which nothing declares: a plain pill. Named apart
                      from the job's Invoice Value, the commercial invoices' total (user council c4). */}
                  {descCiv && (
                    <Tooltip title={`Lines: ${descCiv} · the lines' own values, not checked against anything. The job's Invoice Value is the total of its commercial invoices.`}>
                      <span className={`${CHECK_PILL_CLASS} ring-slate-200 bg-slate-50 text-slate-700`}>
                        <span className="font-semibold uppercase tracking-wide text-[10px] text-slate-500">Line value</span>
                        <span className="font-semibold">{descCiv}</span>
                      </span>
                    </Tooltip>
                  )}
                </>,
              )}
          </div>
        </div>
      </SectionCard>

      {/* Booked Dimensions (owner's answer 22 Nov): the lines of the quote the shipment was made from, copied by the
          server and never edited - and the shipment's Dimensions held against them. */}
      <SectionCard title="Booked Dimensions" extra={booked.length > 0 && shipment.salesNumber ? <span className={HINT}>From quote {shipment.salesNumber} · locked</span> : undefined}>
        <div className="overflow-x-auto">
          <div className="min-w-[1000px]">
            {dimsHead}
            {booked.map((l, i) => dimReadRow(l, rowLine(i, booked.length), undefined, <span />))}
            {booked.length === 0 && <div className={EMPTY_STATE}>Nothing booked: the shipment was not made from a quote with package lines.</div>}
          </div>
          {/* The shipment's Dimensions against what was booked (owner's answer 22 Nov): "Dimensions: 2 · Booked: 1". */}
          {bookedCheck &&
            checkStrip(
              <>
                <CheckPill against="Booked" sumLabel="Dimensions" label="Colli" m={bookedCheck.pcs} decimals={0} />
                <CheckPill against="Booked" sumLabel="Dimensions" label="Weight" m={bookedCheck.kg} decimals={bookedCheck.kg.decimals} unit="kg" />
                <CheckPill against="Booked" sumLabel="Dimensions" label="Volume" m={bookedCheck.m3} decimals={3} unit="m³" />
              </>,
            )}
        </div>
      </SectionCard>
    </div>
  );
}
