"use client";

import { Fragment, createContext, useContext, useRef, useState } from "react";
import { Select, Tooltip } from "antd";
import { SyncOutlined } from "@ant-design/icons";
import { EditableCell, FreightModeContext, ListKeys, useCellKeys } from "@/app/shipments/[jobNumber]/_components/EditableCell";
import { CARD, CARD_BODY, COLS2, LABEL, REF_KEYS, REF_VALUE, ROW } from "@/app/shipments/[jobNumber]/_components/detailStyles";
import { CardFieldTools, type CardField } from "@/app/shipments/[jobNumber]/_components/CardFieldTools";
import { useCardFields } from "@/app/shipments/[jobNumber]/useCardFields";
import { shownColumns } from "@/app/shipments/[jobNumber]/cardFields";
import { FadeText } from "@/components/FadeText";
import { CARD_BAR, CARD_ICON, CARD_TITLE, EMPTY } from "@/styles/ui";
import { incotermLabel } from "@/lib/incoterms";
import { incotermOptionsFor } from "@/lib/columnConfig";
import { DEPARTMENT_FIELDS } from "@/lib/shipmentEditRule";

// Rows and cards of the master-job detail. They mirror the shipment detail's
// DetailCard / FieldRow markup, which is bound to ShipmentItem, so the master
// job gets the same look over its own record: the shipment detail's card shell
// and body (detailStyles), the app's indigo title bar (styles/ui.ts), and the
// shipment detail's own row and label.

/** `saw`: the value the field was opened on, which the save is held to. */
export type MasterJobCommit = (fieldKey: string, value: string, links?: unknown, saw?: string) => void;

/** Why a field copied onto the linked shipments is closed to this user, "" when it is not (fieldSave syncedLock). */
export const SyncedLockContext = createContext<(fieldKey: string) => string>(() => "");

/** A field's conditional-format colours (the Shipments list's rules), as Shipment Details colours its rows. */
export type StyleFor = (fieldKey: string, value?: string | null) => React.CSSProperties | undefined;

export { ROW };

interface CardProps {
  /** Anchor for the summary tiles that jump to this card. */
  id?: string;
  icon: React.ReactNode;
  title: string;
  actions?: React.ReactNode;
  /** Extra classes on the card shell, e.g. h-full for cards side by side. */
  className?: string;
  /** The body's classes; the shipment card body by default, a padded one for tables and lists. */
  bodyClassName?: string;
  children: React.ReactNode;
}

/** The body of a card holding a table or list rather than rows. */
export const CARD_BODY_PADDED = "p-4 flex-1 min-w-0";

export function MasterJobCard({ id, icon, title, actions, className, bodyClassName = CARD_BODY, children }: CardProps) {
  return (
    <div id={id} data-jump="card" className={`scroll-mt-4 ${CARD} ${className ?? ""}`}>
      <div className={CARD_BAR}>
        <span className={CARD_ICON}>{icon}</span>
        <h3 className={CARD_TITLE}>{title}</h3>
        {actions && <span className="ml-auto flex items-center gap-1.5">{actions}</span>}
      </div>
      <div className={bodyClassName}>{children}</div>
    </div>
  );
}

/** A field of a MasterJobFieldCard: its key and label for the picker, and its row as the card draws it. */
export type MasterJobCardField = CardField & { row: React.ReactNode };

interface FieldCardProps {
  /** The card's id in the user's choice of fields; "masterJob." first, so a shipment card of the same name is not touched. */
  cardId: string;
  icon: React.ReactNode;
  title: string;
  /** The rows, by column: two columns side by side, or one. */
  columns: MasterJobCardField[][];
  className?: string;
  /** Rows left to "Show all": they fit the stage no more (S9). A card whose fields the user picked shows what they picked. */
  folded?: readonly string[];
  /** The card's anchor (jumpTo), e.g. for a jump to one of its rows that the field choice hides. */
  id?: string;
}

/**
 * A card of field rows whose header has the shipment cards' "Show all (N)" and field picker
 * (CardFieldTools): the user picks which rows the card shows, as on Shipment Details, and the
 * choice is kept the same way (useCardFields). With nothing chosen every row shows.
 */
export function MasterJobFieldCard({ cardId, icon, title, columns, className, id, folded = [] }: FieldCardProps) {
  const { visibleKeys, isCustomised } = useCardFields();
  const fields = columns.flat();
  const visible = visibleKeys(cardId, fields.map((f) => f.key));
  const shown = shownColumns(columns, isCustomised(cardId) ? visible : visible.filter((key) => !folded.includes(key)));
  const rows = (col: MasterJobCardField[]) => col.map((f) => <Fragment key={f.key}>{f.row}</Fragment>);
  return (
    <MasterJobCard
      id={id}
      icon={icon}
      title={title}
      className={className}
      actions={<CardFieldTools cardId={cardId} icon={icon} title={title} fields={fields} renderRow={(f) => f.row} />}
    >
      {shown.length > 1 ? (
        <div className={COLS2}>
          {shown.map((col, i) => (
            <div key={i} className="min-w-0">
              {rows(col)}
            </div>
          ))}
        </div>
      ) : (
        rows(shown[0] ?? [])
      )}
    </MasterJobCard>
  );
}

/** Whether the cards show the rows the user chose: before that every row is there for a moment, a hidden one too. */
export const useCardsSettled = (): boolean => useCardFields().settled;

interface FieldRowProps {
  label: string;
  /** Shipment column key — decides text, dropdown or date, same as on a shipment. */
  fieldKey: string;
  value?: string | null;
  onCommit: MasterJobCommit;
  /** Copied onto every linked shipment — marked so the user knows a save reaches the houses. */
  synced?: boolean;
  /** Anchor for the summary tiles that jump to this row. */
  id?: string;
  styleFor?: StyleFor;
  /** Why this field is closed to the user. */
  lockedReason?: string;
  /** A dropdown that can be emptied on a master job. */
  clearable?: boolean;
  /** Typing in the dropdown finds its options. */
  searchable?: boolean;
}

export function Label({ label, synced }: { label: string; synced?: boolean }) {
  return (
    <span className={LABEL}>
      {label}
      {synced && (
        <Tooltip title="Copied to every linked shipment">
          <SyncOutlined className="ml-1.5 text-[10px] text-indigo-400" aria-label="Copied to linked shipments" />
        </Tooltip>
      )}
    </span>
  );
}

/** The longest text the server keeps in a master job's field (its lib/masterJobFields). */
const textMax = (fieldKey: string): number => (fieldKey === "masterBolNumber" ? 100 : 500);

export function FieldRow({ label, fieldKey, value, onCommit, synced, id, styleFor, lockedReason, clearable, searchable }: FieldRowProps) {
  // The server refuses a copied field that would change a shipment the user may not change; the departments' own
  // fields are open to everyone there too (lib/shipmentEditRule).
  const syncedLock = useContext(SyncedLockContext);
  const locked = lockedReason || (synced && !DEPARTMENT_FIELDS.has(fieldKey) ? syncedLock(fieldKey) : "") || undefined;
  return (
    <div id={id} data-jump={id ? "row" : undefined} className={`${ROW} scroll-mt-24`}>
      <Label label={label} synced={synced} />
      <EditableCell
        className="flex-1 min-w-0"
        label={label}
        lockedReason={locked}
        clearable={clearable}
        searchable={searchable}
        maxLength={textMax(fieldKey)}
        fieldKey={fieldKey}
        value={value}
        onCommit={onCommit}
        placeholder="—"
        // The shipment's value style: a code (booking, MBL, voyage, references) in its REF look.
        displayClassName={REF_KEYS.has(fieldKey) ? REF_VALUE : "text-slate-900"}
        emptyClassName={EMPTY}
        displayStyle={styleFor?.(fieldKey, value)}
      />
    </div>
  );
}

// A read-only row in the shipment's RoRow look: a black value that fades out when too long.
// A code (the MCZ number) takes the REF look of the editable codes.
export function ReadOnlyRow({ label, value, code, title }: { label: string; value?: React.ReactNode; code?: boolean; title?: string }) {
  return (
    <div className={ROW}>
      <span className={LABEL}>{label}</span>
      {value ? (
        <FadeText className={`flex-1 ${code ? REF_VALUE : "text-slate-900 tabular-nums"}`} title={title}>{value}</FadeText>
      ) : (
        <span className={`flex-1 min-w-0 ${EMPTY}`}>—</span>
      )}
    </div>
  );
}

/**
 * Incoterm stored as its code, shown and picked with its full name ("FOB – Free On Board"). An air, rail or
 * road master job offers no sea-only terms, as a shipment and a quote do (mock council S4-5).
 */
export function IncotermRow({ label, fieldKey, value, onCommit }: FieldRowProps) {
  const [editing, setEditing] = useState(false);
  const code = value ?? "";
  const freightMode = useContext(FreightModeContext);
  const options = incotermOptionsFor(freightMode, code).map((c) => ({ value: c, label: incotermLabel(c) }));
  const openedOn = useRef(code);
  const startEditing = () => {
    openedOn.current = code;
    setEditing(true);
  };
  const { cellProps, leaving, focusClass } = useCellKeys({ onOpen: startEditing, label: `${label}: ${incotermLabel(code) || "empty"}`, enabled: true });
  const stopEditing = () => {
    leaving();
    setEditing(false);
  };
  const pick = (next: string) => {
    const saw = openedOn.current;
    stopEditing();
    if (next !== saw) onCommit(fieldKey, next, undefined, saw);
  };
  return (
    <div className={ROW}>
      <span className={LABEL}>{label}</span>
      {editing ? (
        <ListKeys className="flex-1 min-w-0" onEsc={stopEditing} onClear={code ? () => pick("") : undefined}>
          <Select
            size="small"
            autoFocus
            defaultOpen
            allowClear
            aria-label={label}
            className="w-full min-w-[220px]"
            defaultValue={code || undefined}
            options={options}
            onChange={(v) => pick(v ?? "")}
            // Closed by its arrow with nothing picked, it keeps the focus: back to the value, as Esc.
            onOpenChange={(open) => {
              if (!open) stopEditing();
            }}
            onBlur={() => setEditing(false)}
          />
        </ListKeys>
      ) : (
        <span
          className={`flex-1 min-w-0 cursor-pointer rounded px-1 -mx-1 hover:bg-slate-100 transition-colors block text-slate-900 ${focusClass}`}
          title="Double-click to edit"
          onDoubleClick={startEditing}
          {...cellProps}
        >
          {incotermLabel(code) || <span className={EMPTY}>—</span>}
        </span>
      )}
    </div>
  );
}

// Cards are white, so they flash with a ring only; rows have no background of their own
// and also tint, which is easier to spot on a single line. Only the flash is rounded: a row
// is square, as on Shipment Details.
const FLASH_CARD = ["ring-4", "ring-indigo-400", "ring-offset-2"];
const FLASH_ROW = ["ring-2", "ring-indigo-400", "bg-indigo-100", "rounded"];
const FLASH_MS = 2200;
const flashTimers = new WeakMap<HTMLElement, number>();

/**
 * Scroll to a card or row of the detail and flash it, so the eye lands on it even
 * when it was already on screen. A card goes to the top of the view; a row to the
 * middle, so the fields around it stay visible. False when nothing shown on the page has that id
 * (a row the user's field choice hides, or only its copy in a closed "Show all" window).
 */
export function jumpTo(id: string): boolean {
  const el = document.getElementById(id);
  if (!el || el.getClientRects().length === 0) return false;
  const isRow = el.dataset.jump === "row";
  const flash = isRow ? FLASH_ROW : FLASH_CARD;
  el.scrollIntoView({ behavior: "smooth", block: isRow ? "center" : "start" });
  // A second click restarts the flash instead of cutting it short.
  window.clearTimeout(flashTimers.get(el));
  el.classList.add(...flash);
  flashTimers.set(el, window.setTimeout(() => el.classList.remove(...flash), FLASH_MS));
  return true;
}
