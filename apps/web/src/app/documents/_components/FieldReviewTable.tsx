"use client";

import { Checkbox, Input, Tag } from "antd";
import { Table } from "@/components/Table";
import { Pill } from "@/components/Pill";
import { EMPTY } from "@/styles/ui";
import { fieldName, parseContainerNumbers, sameAsOnFile, SEAL_LABEL, sealContainers, sealNote, type ExtractedField } from "../_lib/extraction";
import { GeoFlag, GeoSelect } from "@/components/GeoSelect";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { LABEL_GEO_FIELDS } from "@/lib/places";

interface FieldReviewTableProps {
  fields: ExtractedField[];
  onToggle: (index: number) => void;
  editable?: boolean;
  onEdit?: (index: number, value: string) => void;
  /** Picks one of the values the files read together gave (ExtractedField.choices). */
  onPick?: (index: number, value: string) => void;
  showExisting?: boolean;
  /** The colour of the values read: the app's indigo, or amber (the master job's shipments). */
  accent?: "indigo" | "amber";
  /** The shipment's container numbers (containerNumbersOnFile): a seal read without a container number goes on them. */
  containersOnFile?: string[];
  /**
   * The record's Freight Mode where the reading names none: a master job's (its own, else its houses'), so a
   * booking or pre-alert read onto a sea master job lists the seaports first too (mock council S4-Q3 / R18).
   */
  freightMode?: string;
  /** Whether this person may not write a field: it is shown, and can't be ticked or changed. */
  closed?: (column: string) => boolean;
  /** What has to be known of a field before it is written ("" for nothing). */
  noteFor?: (column: string) => string;
}

/**
 * The Freight Mode the record will have once the reading is written: the one read when it is ticked,
 * else the one it holds ("Sea Freight" on a shipment, "Sea FCL" on a quote). A master job's reading
 * has no Freight Mode field: "".
 */
export function readingFreightMode(fields: readonly ExtractedField[]): string {
  const mode = fields.find((f) => f.column === "Freight Mode");
  if (!mode) return "";
  return (mode.approved && mode.extractedValue.trim()) || mode.existingValue.trim() || mode.extractedValue.trim();
}

/** Whether a field's place picker lists the seaports first: a sea reading's Port of Loading and Discharge (user council O1 / S10, owner's answer Q3). */
export const seaportsFirst = (column: string, freightMode: string): boolean => (column === "POL" || column === "POD") && /^sea/i.test(freightMode);

export function FieldReviewTable({
  fields,
  onToggle,
  editable = false,
  onEdit,
  onPick,
  showExisting = true,
  accent = "indigo",
  containersOnFile = [],
  freightMode: recordFreightMode = "",
  closed = () => false,
  noteFor = () => "",
}: FieldReviewTableProps) {
  // On a phone each field is one block, its name, value and value on file under each other: side by side only the names fitted.
  const narrow = useNarrowWindow();
  const valueClass = accent === "amber" ? "text-amber-600" : "text-indigo-600";
  // The same colour for a place in its picker (antd colours the chosen item itself).
  const geoClass = accent === "amber" ? "[&_.ant-select-selection-item]:text-amber-600" : "[&_.ant-select-selection-item]:text-indigo-600";
  const rows = fields.map((f, index) => ({ ...f, index, key: `${f.column}-${index}` }));
  const containerRow = fields.find((f) => f.column === "Container Number");
  const sealTargets = sealContainers(containerRow?.extractedValue, containersOnFile);
  // The document names no container: the seals go on the shipment's rows in their order, unconfirmed.
  const sealsByRowOrder = parseContainerNumbers(containerRow?.extractedValue).length === 0 && containersOnFile.length > 0;
  // A seal goes on a container: one that is neither on file nor ticked to be added leaves it nowhere.
  const sealStranded = !!containerRow && !containerRow.approved && parseContainerNumbers(containerRow.extractedValue).some((n) => !containersOnFile.includes(n));
  const freightMode = readingFreightMode(fields) || recordFreightMode;

  type Row = (typeof rows)[number];

  const valueOf = (row: Row) => {
    const v = row.extractedValue;
    // Places and countries the AI could not match to the database are flagged; when the
    // value can be edited, it is picked from the database.
    const geoKind = LABEL_GEO_FIELDS[row.column];
    const open = editable && !closed(row.column);
    const value = geoKind ? (
      open ? (
        <span className="flex items-center">
          <GeoSelect
            kind={geoKind}
            seaports={seaportsFirst(row.column, freightMode)}
            size="small"
            className={`w-full max-w-[320px] ${geoClass}`}
            value={v}
            onChange={(next) => onEdit?.(row.index, next)}
          />
          <GeoFlag kind={geoKind} value={v} />
        </span>
      ) : (
        <span className={`tabular-nums ${valueClass}`}>
          {v}
          <GeoFlag kind={geoKind} value={v} />
        </span>
      )
    ) : open ? (
      // A value longer than its box (an MRN on a tablet, a long name) wraps instead of being cut; a field holds one line all the same.
      <Input.TextArea
        size="small"
        variant="borderless"
        autoSize
        value={v}
        aria-label={fieldName(row.column)}
        className={`tabular-nums ${narrow ? "!px-0" : ""} ${valueClass}`}
        onPressEnter={(e) => e.preventDefault()}
        onChange={(e) => onEdit?.(row.index, e.target.value.replace(/\n+/g, " "))}
      />
    ) : (
      <span className={`tabular-nums [overflow-wrap:anywhere] ${valueClass}`}>{v}</span>
    );
    // Which container each seal goes on, or why it can't be filed yet.
    const note =
      row.column !== SEAL_LABEL || !v.trim()
        ? null
        : row.approved && sealStranded
          ? { text: "Tick Container Number too: the seal goes on its container", warn: true }
          : sealNote(sealTargets, v, { byRowOrder: sealsByRowOrder });
    const toKnow = sameAsOnFile(row.column, v, row.existingValue) ? "" : noteFor(row.column);
    const noted = note || toKnow ? (
      <div>
        {value}
        {note && <div className={`mt-0.5 text-[11px] leading-snug ${note.warn ? "text-amber-600" : "text-slate-500"}`}>{note.text}</div>}
        {toKnow && <div className="mt-0.5 text-[11px] leading-snug text-amber-600">{toKnow}</div>}
      </div>
    ) : (
      value
    );
    if (!row.choices || !onPick || closed(row.column)) return noted;
    // The files read together disagree: each value with the files it came from, to pick one.
    return (
      <div>
        {noted}
        <div className="mt-1 flex flex-wrap gap-1">
          {row.choices.map((c) => (
            <Tag.CheckableTag
              key={c.value}
              checked={c.value === v}
              onChange={() => onPick(row.index, c.value)}
              className="!text-[11px] !border !border-slate-200"
            >
              {c.value} <span className="opacity-60">· {c.sources.join(", ")}</span>
            </Tag.CheckableTag>
          ))}
        </div>
      </div>
    );
  };
  const existingOf = (row: Row) =>
    row.existingValue ? <span className="tabular-nums text-slate-500 [overflow-wrap:anywhere]">{row.existingValue}</span> : <span className={`italic ${EMPTY}`}>empty</span>;
  const statusOf = (row: Row) => {
    if (row.hasConflict) return <Pill tone="amber">Conflict</Pill>;
    if (row.choices) return <Pill tone="amber">Files differ</Pill>;
    return sameAsOnFile(row.column, row.extractedValue, row.existingValue) ? <Pill tone="slate">Same</Pill> : <Pill tone="green">New</Pill>;
  };
  const tick = {
    title: "",
    width: narrow ? 36 : 44,
    render: (_: unknown, row: Row) => (
      <Checkbox checked={row.approved} disabled={closed(row.column)} onChange={() => onToggle(row.index)} aria-label={`Write ${fieldName(row.column)}`} />
    ),
  };

  const columns = narrow
    ? [
        tick,
        {
          title: "Field",
          render: (_: unknown, row: Row) => (
            <div className="min-w-0 break-words">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-medium text-slate-700">{fieldName(row.column)}</span>
                {showExisting && statusOf(row)}
              </div>
              {valueOf(row)}
              {showExisting && <div className="mt-0.5 text-[11px] text-slate-500">On file: {existingOf(row)}</div>}
            </div>
          ),
        },
      ]
    : [
        tick,
        {
          title: "Field",
          width: 220,
          render: (_: unknown, row: Row) => <span className="font-medium text-slate-700">{fieldName(row.column)}</span>,
        },
        { title: "Extracted Value", render: (_: unknown, row: Row) => valueOf(row) },
        ...(showExisting
          ? [
              { title: "Existing Value", render: (_: unknown, row: Row) => existingOf(row) },
              { title: "Status", width: 110, render: (_: unknown, row: Row) => statusOf(row) },
            ]
          : []),
      ];

  return (
    <Table
      size="small"
      pagination={false}
      dataSource={rows}
      // In a window too narrow for its columns the table scrolls inside its card instead of running out of it.
      scroll={narrow ? undefined : { x: showExisting ? 680 : 480 }}
      columns={columns}
      onRow={(row) => ({
        onClick: () => {
          if (!editable && !closed(row.column)) onToggle(row.index);
        },
        className: editable ? "" : "cursor-pointer",
      })}
    />
  );
}
