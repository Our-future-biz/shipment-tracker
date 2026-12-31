"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { rowKey } from "@/lib/rowKey";
import { Input, Button, Tooltip } from "antd";
import { useMessages } from "@/lib/toast";
import { PlusOutlined, WarningOutlined } from "@ant-design/icons";
import { RowActionsMenu } from "@/components/RowActionsMenu";
import { SHIPMENT_WRITE_KEY, type ShipmentItem } from "@/hooks/useShipments";
import { useMasterJob } from "@/hooks/useMasterJobs";
import { containerDifferenceText } from "@/lib/containerDifferences";
import { useKeepTyped } from "@/hooks/useAskWhileSaving";
import { useNumberTyping } from "@/hooks/useNumberTyping";
import { useIsMutating } from "@tanstack/react-query";
import { ConfirmModal } from "@/components/ConfirmModal";
import { SearchSelect } from "@/components/SearchSelect";
import { ADD_BTN, CARD, EMPTY, EMPTY_STATE, LABEL_TEXT, REF } from "@/styles/ui";
import { uuid } from "@/lib/uuid";
import { containerCheckDigitOk, containerNumberInput, isValidContainerNumber, normalizeContainerNumber } from "@/lib/container";
import {
  CHECK_DIGIT_HINT,
  CONTAINER_NUMBER_EXAMPLE,
  CONTAINER_NUMBER_HINT,
  containerType,
  containerTypeOptions,
  num,
  fmtNum,
  type ContainerLine,
  PACK_TYPE_OPTIONS,
  settledGrossWeight,
  figureRead,
  figureReadKey,
  WEIGHT_READ_KEY,
} from "@/lib/cargo";
import { useContainerChangeAsk } from "./containerChangeAsk";

// A new row gets its id here, so every save names it and the server keeps that id
// (cargo lines can point at it) — rows are never matched by position.
const emptyContainer = (): ContainerLine => ({
  id: uuid(),
  containerNumber: "",
  sealNumber: "",
  type: "",
  teu: "",
  packages: "",
  packageType: "",
  grossWeight: "",
  volume: "",
});

// A row nobody has typed into is never sent (it would become an empty container
// and an empty panel in Cargo Details).
export const isBlankContainer = (c: ContainerLine) =>
  !c.containerNumber.trim() &&
  !c.sealNumber.trim() &&
  !c.type.trim() &&
  !c.packages.trim() &&
  !c.packageType.trim() &&
  !c.grossWeight.trim() &&
  !c.volume.trim();

/** How many containers the list holds, in words: an empty row, there only to type into, is none (SH30-0463, SH30-0645).
 * Nor is a line of cargo alone: what a shipment taken off a master job keeps of the container it was in. */
export const containerCountText = (rows: ContainerLine[], savedIds: ReadonlySet<string>): string => {
  const named = (c: ContainerLine) => [c.containerNumber, c.sealNumber, c.type].some((v) => v.trim());
  const n = rows.filter((c) => named(c) || (isBlankContainer(c) && savedIds.has(c.id ?? ""))).length;
  return `${n} container${n === 1 ? "" : "s"}`;
};

// Show one empty row from the start so a new shipment has a ready-to-fill form
// (no "Add container" click needed for the first). It stays local until edited,
// so an untouched row is never persisted.
const withFirstRow = (list: ContainerLine[] | null | undefined): ContainerLine[] =>
  list && list.length > 0 ? list : [emptyContainer()];

type Field = "containerNumber" | "sealNumber" | "type" | "packages" | "packageType" | "grossWeight" | "volume";

/**
 * The containers the next save is held to (expectedContainers) after a resync: the server's
 * (`server`) only when the rows are drawn again from them, else what they were (`base`). A save
 * sends the rows as drawn - a page that kept its rows while another save changed a container's
 * Pieces, Gross Weight or Volume would write the old ones back with its next seal; held to the
 * containers it drew, that save is refused instead, and the refusal draws the saved list.
 */
export function heldContainers(base: ContainerLine[], server: ContainerLine[], at: { redraw: boolean }): ContainerLine[] {
  return at.redraw ? server : base;
}

const sameFields = (a: ContainerLine, b: ContainerLine): boolean =>
  (["containerNumber", "sealNumber", "type", "packages", "packageType", "grossWeight", "volume"] as const).every((k) => a[k] === b[k]);

/** Whether the rows on screen hold something not sent yet: another value than in the containers they were drawn from or last sent as (`base`), or a new row with something in it. */
export function containersTyped(rows: ContainerLine[], base: ContainerLine[]): boolean {
  const known = new Map(base.map((c) => [c.id, c]));
  return rows.some((r) => {
    const was = known.get(r.id);
    return was ? !sameFields(r, was) : !isBlankContainer(r);
  });
}

/**
 * What is wrong with each row's container number, by the row: it is not finished, or another row has it too (a master
 * job refuses that as well, SH31-1636). Of two alike the row that had it in the containers the page knows (`base`) is
 * right, else the first; a job saved with one twice keeps both.
 */
export function numberProblems(rows: ContainerLine[], base: ContainerLine[]): Map<ContainerLine, string> {
  const known = new Map(base.map((c) => [c.id, normalizeContainerNumber(c.containerNumber)]));
  const hadIt = (r: ContainerLine) => known.get(r.id) === normalizeContainerNumber(r.containerNumber);
  const taken = new Set(rows.filter(hadIt).map((r) => normalizeContainerNumber(r.containerNumber)));
  const problems = new Map<ContainerLine, string>();
  for (const r of rows) {
    const number = normalizeContainerNumber(r.containerNumber);
    if (!isValidContainerNumber(number)) {
      problems.set(r, `Container number "${number}" is not valid — it must be 4 letters and 7 digits, e.g. ${CONTAINER_NUMBER_EXAMPLE}`);
    } else if (number && !hadIt(r)) {
      if (taken.has(number)) problems.set(r, `Container ${number} is listed twice`);
      taken.add(number);
    }
  }
  return problems;
}

/**
 * The list a save sends. A container number not finished yet, or one another row has, holds back only itself: its row
 * goes with the number it had in the containers the page knows (`base`), and a new row waits until its number is right.
 * It used to hold back the whole list, so a seal typed in another row looked saved and was lost.
 * A saved row stays in the list even when emptied, so clearing a number never deletes the container (and its
 * cargo); only a row never saved and never typed into is left out.
 */
export function containersToSave(rows: ContainerLine[], base: ContainerLine[], savedIds: ReadonlySet<string | undefined>): ContainerLine[] {
  const known = new Map(base.map((c) => [c.id, c]));
  const problems = numberProblems(rows, base);
  return rows.flatMap((r) => {
    if (!problems.has(r)) return !isBlankContainer(r) || savedIds.has(r.id) ? [r] : [];
    const was = known.get(r.id);
    return was ? [{ ...r, containerNumber: was.containerNumber }] : [];
  });
}

// Centred columns with room between them, like the cargo tables.
const COLS = "grid grid-cols-[1.1fr_1.1fr_1fr_0.7fr_1.1fr_1.1fr_1fr_36px] gap-3 items-center";
// A read-mode cell fills the row's height, its text centred in it: an empty one (no seal yet) had no
// height, so a double-click on it fell to the row and opened Container Number instead (SHP-0897).
const READ_CELL = "self-stretch content-center text-[13px] text-slate-700";

/** A row's field as the refs keep it: an Input or a Select. `cursor: "all"` picks an Input's text out, as a Tab into it does. */
interface Focusable {
  focus: (options?: FocusOptions & { cursor?: "all" }) => void;
}

/** The row's cell nearest a point across it, for a double-click that lands between two cells. */
function nearestField(row: HTMLElement, x: number): HTMLElement | undefined {
  let best: HTMLElement | undefined;
  let bestDistance = Infinity;
  for (const cell of row.querySelectorAll<HTMLElement>(":scope > [data-field]")) {
    const { left, right } = cell.getBoundingClientRect();
    const distance = x < left ? left - x : x > right ? x - right : 0;
    if (distance < bestDistance) {
      best = cell;
      bestDistance = distance;
    }
  }
  return best;
}

export function ContainerDetailsTab({
  shipment,
  onChange,
  onOpenCargo,
  readOnly = false,
  showContainerId = null,
}: {
  shipment: ShipmentItem;
  /**
   * Saves the list, held to the containers the page started from (`expectedContainers`: the server
   * refuses the save when it has others now); rejects when the server refuses it (the caller says why).
   */
  onChange: (containers: ContainerLine[], expectedContainers: ContainerLine[]) => Promise<unknown>;
  onOpenCargo?: (containerId: string) => void;
  /**
   * The user may not change the shipment's details (lib/shipmentEditRule): the containers are shown,
   * with no Add, no row menu and no editing; a container's number still opens its Cargo Details.
   */
  readOnly?: boolean;
  /** The container the tab was opened on (from the main search): its row is scrolled to and marked. */
  showContainerId?: string | null;
}) {
  // The marked row, scrolled to once it is drawn: in the middle of the screen, so it is not lost under the page's head.
  const shownRowRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (showContainerId) shownRowRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [showContainerId]);
  const [rows, setRows] = useState<ContainerLine[]>(() => withFirstRow(shipment.containers));
  // Rows being edited. Rows without a container number are always editable; a row
  // with one collapses to read mode on Enter / focus leaving the row, and
  // double-click re-opens it (reference-UI behavior).
  const [editing, setEditing] = useState<Set<number>>(() => new Set());
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const editingRef = useRef(editing);
  editingRef.current = editing;
  // The list last sent, so the same list is not sent twice (a blur right after the
  // number was completed, Enter then blur).
  const lastSent = useRef<string | null>(null);
  // The containers the server has as far as this page knows: what it loaded or last drew again,
  // else what it last sent. Each save sends them along (heldContainers).
  const baseContainers = useRef<ContainerLine[]>(shipment.containers ?? []);
  // antd Input and Select expose different ref classes; all we need from
  // either is focus().
  const inputRefs = useRef(new Map<string, Focusable>());
  const focusAfterRender = useRef<string | null>(null);

  // When the saved list changes (a save came back, a refused save was rolled back, another
  // screen changed it), show what is saved - once no save is pending and nothing is being
  // typed here (always after a refused save). A row unchanged keeps its object, so its
  // fields are not rebuilt; rows added here and not typed into yet stay.
  const shipmentRef = useRef(shipment);
  shipmentRef.current = shipment;
  const changeAsk = useContainerChangeAsk(shipment);
  const isAskingRef = useRef(changeAsk.isAsking);
  isAskingRef.current = changeAsk.isAsking;
  const { masterJob, containerDifferences } = useMasterJob(shipment.masterJobId || null);
  const differs = containerDifferences.filter((d) => d.shipmentId === shipment.id);
  const pendingWrites = useIsMutating({ mutationKey: SHIPMENT_WRITE_KEY });
  // force: after a refused save - its rows go back to what is saved, but a row added
  // here that was not part of that save keeps what was typed into it and stays open.
  const resync = (force: boolean, refusedIds?: Set<string | undefined>) => {
    const local = rowsRef.current;
    const typing = isAskingRef.current() || editingRef.current.size > 0 || numberProblems(local, baseContainers.current).size > 0;
    const saved = shipmentRef.current.containers ?? [];
    const redraw = force || !typing;
    baseContainers.current = heldContainers(baseContainers.current, saved, { redraw });
    if (!redraw) return;
    const savedById = new Map(saved.map((c) => [c.id, c]));
    // In the order shown here: a saved row takes its saved values (keeping its object when
    // unchanged), a row deleted elsewhere goes, an unsaved row stays where it is; rows
    // added elsewhere come last.
    const next: ContainerLine[] = [];
    for (const r of local) {
      const s = savedById.get(r.id);
      if (s) next.push(sameFields(r, s) ? r : s);
      else if (!(force && refusedIds?.has(r.id) && !isBlankContainer(r)) && (isBlankContainer(r) || force)) next.push(r);
    }
    const shown = new Set(local.map((r) => r.id));
    next.push(...saved.filter((c) => !shown.has(c.id)));
    lastSent.current = JSON.stringify(saved);
    setRows(next.length > 0 ? next : [emptyContainer()]);
    // A blank row needs no opening (a row without a number is always open), and kept in the
    // set it would hold off every later resync.
    if (force) setEditing(new Set(next.flatMap((r, i) => (savedById.has(r.id) || isBlankContainer(r) ? [] : [i]))));
  };
  useEffect(() => {
    if (pendingWrites === 0) resync(false);
  }, [shipment.containers, pendingWrites]);

  useEffect(() => {
    if (focusAfterRender.current) {
      const el = inputRefs.current.get(focusAfterRender.current);
      focusAfterRender.current = null;
      el?.focus();
    }
  });

  // Sends the rows (containersToSave) unless that exact list was just sent. A refused save is
  // reported by the caller; the saved list then shows again (effect above), as it does when the
  // question about a cancelled, invoiced or released shipment is answered No.
  const save = (list: ContainerLine[]) => {
    const savedNow = new Set((shipmentRef.current.containers ?? []).map((c) => c.id));
    const payload = containersToSave(list, baseContainers.current, savedNow);
    const key = JSON.stringify(payload);
    if (key === lastSent.current) return;
    lastSent.current = key;
    // Saves go out one after another: the next one starts from what this one leaves.
    const expectedContainers = baseContainers.current;
    baseContainers.current = payload;
    const refusedIds = new Set(payload.map((r) => r.id));
    // A row only left again is no change to ask about.
    const answer = containersTyped(payload, expectedContainers) || payload.length !== expectedContainers.length ? changeAsk.ask() : null;
    const sent = answer ? answer.then((yes) => (yes ? onChange(payload, expectedContainers) : Promise.reject(new Error("Not saved")))) : onChange(payload, expectedContainers);
    sent.catch(() => {
      // The cache is rolled back by then; show the saved list again, also in an open row.
      setTimeout(() => resync(true, refusedIds), 50);
    });
  };
  // Rows (by id) whose Gross Weight was typed since the last save, with what it held before: only those are read
  // again, never a stored weight (settledGrossWeight).
  const typedWeights = useRef(new Map<string | undefined, string>());
  const settleWeights = () => {
    const next = rowsRef.current.map((r) => {
      const settled = typedWeights.current.has(r.id) ? settledGrossWeight(r.grossWeight, typedWeights.current.get(r.id)) : null;
      if (!settled) return r;
      messageApi.warning({ key: WEIGHT_READ_KEY, content: settled.said });
      return settled.weight === r.grossWeight ? r : { ...r, grossWeight: settled.weight };
    });
    typedWeights.current.clear();
    if (next.every((r, i) => r === rowsRef.current[i])) return;
    rowsRef.current = next;
    setRows(next);
  };
  // The same for a Volume typed: it stays as it reads, and how is said (figureRead).
  const typedVolumes = useRef(new Map<string | undefined, string>());
  const sayVolumes = () => {
    for (const r of rowsRef.current) {
      const before = typedVolumes.current.get(r.id);
      const read = before === undefined ? null : figureRead({ what: "Volume", before, text: r.volume, unit: "m³" });
      if (read) void messageApi[read.type]({ key: figureReadKey("Volume"), content: read.said });
    }
    typedVolumes.current.clear();
  };
  const typing = useNumberTyping();
  const persist = () => {
    typing.left();
    settleWeights();
    sayVolumes();
    save(rowsRef.current);
  };
  // The browser's Back with a number not finished: the rest is saved and the number is said, as leaving its field would.
  useKeepTyped(
    () => changeAsk.isAsking() || containersTyped(rowsRef.current, baseContainers.current),
    () => {
      const [problem] = numberProblems(rowsRef.current, baseContainers.current).values();
      persist();
      if (problem) messageApi.error(problem);
    },
  );
  const patch = (i: number, p: Partial<ContainerLine>) => {
    // Typing keeps the row open: without this the row with a freshly typed container
    // number would no longer count as "being edited" and would collapse mid-word.
    setEditing((e) => (e.has(i) ? e : new Set(e).add(i)));
    setRows((r) => r.map((c, j) => (j === i ? { ...c, ...p } : c)));
  };
  // On blur, collapse the container number to its canonical form (no spaces/hyphens, uppercase).
  // A number that is not 4 letters + 7 digits, or is another row's too, is kept in the row but never saved.
  const normalizeContainerAt = (i: number) => {
    const next = rowsRef.current.map((r, j) =>
      j === i ? { ...r, containerNumber: normalizeContainerNumber(r.containerNumber) } : r,
    );
    setRows(next);
    const problem = numberProblems(next, baseContainers.current).get(next[i]!);
    if (problem) {
      messageApi.error(problem);
      return;
    }
    save(next);
  };
  // A complete number (4 letters + 7 digits) is saved straight away, so leaving the tab
  // is not needed for it to stick.
  // Typing keeps only 4 letters then 7 digits (containerNumberInput).
  const setContainerNumber = (i: number, raw: string) => {
    const value = containerNumberInput(raw, rowsRef.current[i]?.containerNumber);
    const complete = value !== "" && isValidContainerNumber(value);
    patch(i, { containerNumber: value });
    if (!complete) return;
    const next = rowsRef.current.map((r, j) => (j === i ? { ...r, containerNumber: value } : r));
    rowsRef.current = next;
    save(next);
  };

  const add = () => {
    const next = [...rowsRef.current, emptyContainer()];
    setRows(next);
    setEditing((e) => new Set(e).add(next.length - 1));
    focusAfterRender.current = `${next.length - 1}:containerNumber`;
    // The new row is blank, so nothing is sent until something is typed into it.
  };
  // Deleting the last remaining row just clears it (reference-UI behavior); the
  // backend cascades the removed container's cargo lines.
  // While another row holds an unfinished number, or one listed twice, the delete waits until it is put right or cleared.
  const remove = (i: number) => {
    const filtered = rowsRef.current.filter((_, j) => j !== i);
    const [bad] = numberProblems(filtered, baseContainers.current).keys();
    if (bad) {
      messageApi.error(
        isValidContainerNumber(bad.containerNumber)
          ? `Container ${normalizeContainerNumber(bad.containerNumber)} is listed twice — change or clear it first`
          : `Finish or clear container number "${bad.containerNumber}" first — it must be 4 letters and 7 digits`,
      );
      return;
    }
    const next = filtered.length > 0 ? filtered : [emptyContainer()];
    setRows(next);
    setEditing(new Set());
    save(filtered);
  };

  const wrongNumbers = numberProblems(rows, baseContainers.current);
  const isEditing = (i: number) =>
    !readOnly && (editing.has(i) || !(rows[i]?.containerNumber ?? "").trim() || wrongNumbers.has(rows[i]!));
  const closeRow = (i: number) =>
    setEditing((e) => {
      if (!e.has(i)) return e;
      const next = new Set(e);
      next.delete(i);
      return next;
    });
  const openRow = (i: number, field: Field) => {
    setEditing((e) => new Set(e).add(i));
    focusAfterRender.current = `${i}:${field}`;
  };

  // Focus leaving the row switches it to read mode (like clicking outside in the
  // reference UI). Clicking plain background gives no relatedTarget, so check where the
  // focus actually ended up once the browser has moved it. Saving is left to each
  // field's own onBlur, so leaving a row saves once.
  const onRowBlur = (i: number) => (e: React.FocusEvent<HTMLDivElement>) => {
    if (e.relatedTarget && e.currentTarget.contains(e.relatedTarget as Node)) return;
    const row = e.currentTarget;
    setTimeout(() => {
      if (!row.contains(document.activeElement)) closeRow(i);
    }, 0);
  };
  const onRowKeyDown = (i: number) => (e: React.KeyboardEvent) => {
    // An Enter that picked a value in an open list (or opened one) is the picker's: the row stays open.
    if (e.key !== "Enter" || e.defaultPrevented) return;
    // Blurring the field fires its own onBlur, which saves it.
    (e.target as HTMLElement).blur?.();
    closeRow(i);
  };

  const setInputRef = (key: string) => (el: Focusable | null) => {
    if (el) inputRefs.current.set(key, el);
    else inputRefs.current.delete(key);
  };

  // A Tab in a field whose list is open takes the marked value and stays in the field, so the next value
  // typed went into it ("40' HC8"): it goes on to the next field here, as in the others. Once the value is
  // in the row, as leaving the field saves it.
  const tabOutOfList = (before: string, after: string) => (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !e.defaultPrevented) return;
    const next = e.shiftKey ? before : after;
    setTimeout(() => inputRefs.current.get(next)?.focus({ cursor: "all" }), 0);
  };

  // Read-only, the empty row kept to type into is not shown.
  const shownRows = readOnly ? rows.filter((r) => !isBlankContainer(r)) : rows;
  const totalPackages = shownRows.reduce((s, c) => s + num(c.packages), 0);
  const totalWeight = shownRows.reduce((s, c) => s + num(c.grossWeight), 0);
  const totalVolume = shownRows.reduce((s, c) => s + num(c.volume), 0);

  const messageApi = useMessages();
  // Only a saved container has a panel in Cargo Details to jump to.
  const savedIds = new Set((shipment.containers ?? []).map((c) => c.id ?? ""));
  const [typeQuery, setTypeQuery] = useState("");
  const typeOptions = useMemo(() => containerTypeOptions(typeQuery), [typeQuery]);

  // The row whose Delete waits for a yes - by id, as a refetch may re-order the rows while
  // the dialog is open - and what deleting it does to its cargo (server rule): with other
  // saved containers its cargo lines go with it; the cargo of the only saved container stays
  // on the shipment, on the one container left or else without a container.
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const deleteIndex = rows.findIndex((r) => r.id === confirmDeleteId);
  const toDelete = deleteIndex >= 0 ? rows[deleteIndex] : undefined;
  const cargoLines = toDelete
    ? [...(shipment.cargoDimensions ?? []), ...(shipment.cargoItems ?? [])].filter((l) => l.containerId === toDelete.id).length
    : 0;
  const otherSaved = (shipment.containers ?? []).some((c) => c.id !== toDelete?.id);
  const left = rows.filter((r) => r.id !== toDelete?.id && !isBlankContainer(r)).length;
  const deleteDescription = [
    `Container ${toDelete?.containerNumber || `#${deleteIndex + 1}`} will be removed from this shipment.`,
    cargoLines > 0
      ? otherSaved
        ? `Its ${cargoLines} cargo line${cargoLines === 1 ? "" : "s"} in Cargo Details will be deleted too.`
        : `Its cargo lines stay on the shipment${left === 1 ? ", on the other container" : " as cargo without a container"}.`
      : "",
    changeAsk.warning,
  ]
    .filter(Boolean)
    .join(" ");

  // A row's actions behind "⋯" (centred under the "+" in the header): Delete, one click
  // further away so a container (and its cargo) is not removed by a stray click. A row in
  // read mode also offers Edit, as Cargo Details and the master job's containers do.
  const rowMenu = (c: ContainerLine, i: number, locked = false) => readOnly ? <span /> : (
    <RowActionsMenu
      label={`Actions for container ${c.containerNumber.trim() || i + 1}`}
      onEdit={locked ? () => openRow(i, "containerNumber") : undefined}
      // A row with anything in it asks first; an empty row just goes.
      onDelete={() => (isBlankContainer(c) || !c.id ? remove(i) : setConfirmDeleteId(c.id))}
    />
  );

  // A thin line between rows; the last row has none, so the totals row's thicker line is the only one under it.
  const rowLine = (i: number) => (i < shownRows.length - 1 ? "border-b border-slate-100" : "");

  return (
    <div className={`${CARD} overflow-hidden`}>
      <ConfirmModal
        open={!!toDelete}
        danger
        title="Delete container?"
        description={deleteDescription}
        confirmLabel="Delete"
        onClose={() => setConfirmDeleteId(null)}
        onConfirm={() => {
          changeAsk.answered();
          if (deleteIndex >= 0) remove(deleteIndex);
          setConfirmDeleteId(null);
        }}
      />
      {/* No title bar: the page's own tab already says "Container Details". */}
      <div className="p-4 relative">
        {/* Add container: a small "+" laid over the header row's right end, above the rows'
            "⋯" menus. Outside the scroll box so nothing clips it, and no taller than the column
            titles' line, so it neither grows the header nor touches its rule. */}
        {!readOnly && (
          <Tooltip title="Add container">
            <Button
              size="small"
              type="primary"
              icon={<PlusOutlined className="text-[11px]" />}
              aria-label="Add container"
              onClick={add}
              className={`${ADD_BTN} !absolute top-3 right-[31px] z-10`}
            />
          </Tooltip>
        )}
        {masterJob && differs.length > 0 && (
          <div className="mb-3 mr-10 text-[12px] text-amber-700">
            <div className="font-medium">Different from the Master Job</div>
            {differs.map((d) => (
              <div key={d.containerNumber}>{containerDifferenceText(d, masterJob.mczNumber)}</div>
            ))}
          </div>
        )}
        <div className="overflow-x-auto">
          <div className="min-w-[880px]">
            <div className={`${COLS} px-2 pb-2 ${LABEL_TEXT} border-b border-slate-200`}>
              <span className="truncate">Container Number</span>
              <span className="text-center truncate">Seal Number</span>
              <span className="text-center truncate">Container Type</span>
              <span className="text-center truncate">Colli</span>
              <span className="text-center truncate">Packages</span>
              <span className="text-center truncate">Gross Weight (kg)</span>
              <span className="text-center truncate">Volume (m³)</span>
              {/* The actions column: the "+" above lies over it. */}
              <span />
            </div>

            {readOnly && shownRows.length === 0 && <div className={EMPTY_STATE}>No containers yet.</div>}
            {shownRows.map((c, i) =>
              isEditing(i) ? (
                <div
                  key={rowKey(c)}
                  className={`${COLS} px-2 py-1.5 ${rowLine(i)}`}
                  onBlur={onRowBlur(i)}
                  onKeyDown={onRowKeyDown(i)}
                >
                  <Tooltip
                    title={!isValidContainerNumber(c.containerNumber) ? CONTAINER_NUMBER_HINT : (wrongNumbers.get(c) ?? (!containerCheckDigitOk(c.containerNumber) ? CHECK_DIGIT_HINT : ""))}
                    open={!wrongNumbers.has(c) && containerCheckDigitOk(c.containerNumber) ? false : undefined}
                  >
                    <Input
                      ref={setInputRef(`${i}:containerNumber`)}
                      size="small"
                      status={wrongNumbers.has(c) ? "error" : !containerCheckDigitOk(c.containerNumber) ? "warning" : undefined}
                      value={c.containerNumber}
                      placeholder={CONTAINER_NUMBER_EXAMPLE}
                      onChange={(e) => setContainerNumber(i, e.target.value)}
                      onBlur={() => normalizeContainerAt(i)}
                    />
                  </Tooltip>
                  <Input
                    ref={setInputRef(`${i}:sealNumber`)}
                    size="small"
                    className="text-center"
                    value={c.sealNumber}
                    onChange={(e) => patch(i, { sealNumber: e.target.value })}
                    onBlur={persist}
                  />
                  {/* Picked from the list only, as the master job's: text typed to find a type took the place of the saved one, and Esc emptied it (SHP-0899). */}
                  <SearchSelect
                    ref={setInputRef(`${i}:type`)}
                    size="small"
                    aria-label="Container type"
                    value={containerType(c.type) || undefined}
                    placeholder="Select..."
                    allowClear
                    filterOption={false}
                    options={typeOptions}
                    onOpenChange={(open) => {
                      if (!open) setTypeQuery("");
                    }}
                    onSearch={setTypeQuery}
                    onChange={(v?: string) => {
                      patch(i, { type: v ?? "" });
                      setTimeout(persist, 0);
                    }}
                    onKeyDown={tabOutOfList(`${i}:sealNumber`, `${i}:packages`)}
                    onBlur={persist}
                    className="w-full [&_.ant-select-selection-item]:!text-center [&_.ant-select-selection-placeholder]:!text-center"
                  />
                  <Input
                    ref={setInputRef(`${i}:packages`)}
                    size="small"
                    className="text-center"
                    value={c.packages}
                    inputMode="numeric"
                    onChange={(e) => patch(i, { packages: typing.read(`${rowKey(c)}|packages`, c.packages, e.target.value, false) })}
                    onBlur={persist}
                  />
                  {/* Picked from the list only (typing filters it); free text is not taken. Its empty box says "Select...": a grey "Pallet(s)" looked picked but saved nothing (user council O22). */}
                  <SearchSelect
                    ref={setInputRef(`${i}:packageType`)}
                    size="small"
                    value={c.packageType || undefined}
                    placeholder="Select..."
                    allowClear
                    options={PACK_TYPE_OPTIONS}
                    onChange={(v?: string) => {
                      patch(i, { packageType: v ?? "" });
                      setTimeout(persist, 0);
                    }}
                    onKeyDown={tabOutOfList(`${i}:packages`, `${i}:grossWeight`)}
                    onBlur={persist}
                    className="w-full [&_.ant-select-selection-item]:!text-center [&_.ant-select-selection-placeholder]:!text-center"
                  />
                  <Input
                    ref={setInputRef(`${i}:grossWeight`)}
                    size="small"
                    className="text-center"
                    value={c.grossWeight}
                    inputMode="decimal"
                    onChange={(e) => {
                      if (!typedWeights.current.has(c.id)) typedWeights.current.set(c.id, c.grossWeight);
                      patch(i, { grossWeight: typing.read(`${rowKey(c)}|grossWeight`, c.grossWeight, e.target.value) });
                    }}
                    onBlur={persist}
                  />
                  <Input
                    ref={setInputRef(`${i}:volume`)}
                    size="small"
                    className="text-center"
                    value={c.volume}
                    inputMode="decimal"
                    onChange={(e) => {
                      if (!typedVolumes.current.has(c.id)) typedVolumes.current.set(c.id, c.volume);
                      patch(i, { volume: typing.read(`${rowKey(c)}|volume`, c.volume, e.target.value) });
                    }}
                    onBlur={persist}
                  />
                  {rowMenu(c, i)}
                </div>
              ) : (
                // Read mode: double-click anywhere re-opens editing focused on the
                // clicked column; the container number is a link to its cargo panel.
                <div
                  key={rowKey(c)}
                  ref={showContainerId && c.id === showContainerId ? shownRowRef : undefined}
                  aria-current={showContainerId && c.id === showContainerId ? "true" : undefined}
                  className={`${COLS} px-2 py-1.5 ${rowLine(i)} ${readOnly ? "" : "cursor-pointer hover:bg-slate-50 select-none"} ${
                    showContainerId && c.id === showContainerId ? "bg-indigo-50/70 ring-1 ring-inset ring-indigo-200" : ""
                  }`}
                  title={readOnly ? undefined : "Double-click to edit"}
                  onDoubleClick={
                    readOnly
                      ? undefined
                      : (e) => {
                          // A double-click in the gap between two cells opens the column nearest to it, not
                          // Container Number (SHP-0897).
                          const hit = (e.target as HTMLElement).closest<HTMLElement>("[data-field]") ?? nearestField(e.currentTarget, e.clientX);
                          openRow(i, (hit?.dataset.field as Field | undefined) ?? "containerNumber");
                        }
                  }
                >
                  <span data-field="containerNumber">
                    {c.containerNumber ? (
                      <button
                        type="button"
                        className={`${REF} font-bold text-[13px] px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-600 ${
                          savedIds.has(c.id ?? "") && onOpenCargo ? "hover:bg-indigo-100 hover:text-indigo-700 cursor-pointer" : "cursor-default"
                        }`}
                        title="Open Cargo Details"
                        onClick={() => c.id && savedIds.has(c.id) && onOpenCargo?.(c.id)}
                      >
                        {c.containerNumber}
                      </button>
                    ) : (
                      // A saved container whose number was cleared (only seen read-only: else its row is open).
                      <span className={EMPTY}>—</span>
                    )}
                    {!containerCheckDigitOk(c.containerNumber) && (
                      <Tooltip title={CHECK_DIGIT_HINT}>
                        <WarningOutlined className="ml-1 text-amber-600" aria-label={CHECK_DIGIT_HINT} />
                      </Tooltip>
                    )}
                  </span>
                  <span data-field="sealNumber" className={`${READ_CELL} px-2 text-center truncate`}>{c.sealNumber}</span>
                  <span data-field="type" className={`${READ_CELL} px-2 text-center truncate`}>{containerType(c.type)}</span>
                  <span data-field="packages" className={`${READ_CELL} px-2 text-center tabular-nums`}>{c.packages}</span>
                  <span data-field="packageType" className={`${READ_CELL} px-2 text-center truncate`}>{c.packageType}</span>
                  <span data-field="grossWeight" className={`${READ_CELL} px-2 text-center tabular-nums`}>{c.grossWeight}</span>
                  <span data-field="volume" className={`${READ_CELL} px-2 text-center tabular-nums`}>{c.volume}</span>
                  {rowMenu(c, i, true)}
                </div>
              ),
            )}

            <div className={`${COLS} px-2 pt-3 mt-1 text-[13px] font-semibold text-slate-900 border-t-2 border-slate-200`}>
              <span className={LABEL_TEXT}>
                {containerCountText(shownRows, savedIds)}
              </span>
              <span />
              <span />
              <span className="text-center tabular-nums">{fmtNum(totalPackages)}</span>
              <span />
              <span className="text-center tabular-nums">{fmtNum(totalWeight)}</span>
              <span className="text-center tabular-nums">{fmtNum(totalVolume)}</span>
              <span />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
