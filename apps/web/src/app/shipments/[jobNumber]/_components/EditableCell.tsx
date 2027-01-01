"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useState, useRef } from "react";
import Link from "next/link";
import { EditableLink } from "@/components/EditableLink";
import { ConfigProvider, Input, Select, DatePicker, Tooltip } from "antd";
import { CalendarOutlined, ClockCircleOutlined, LockOutlined } from "@ant-design/icons";
import { LockedBox } from "@/components/LockedBox";
import type { InputRef } from "antd";
import dayjs from "dayjs";
import { DEPARTMENT_FIELDS } from "@/lib/shipmentEditRule";
import { CLEARABLE_DROPDOWNS, COLUMN_MAP, INCOTERM_FIELDS, SERVICE_NAME_HINTS, geoKindOf, getFilteredStatusOptions, incotermOptionsFor, splitDateTime } from "@/lib/columnConfig";
import { CountryFlag, GeoFlag, GeoSelect } from "@/components/GeoSelect";
import { FadeText } from "@/components/FadeText";
import { KeepTyped } from "@/components/KeepTyped";
import { UserPicker } from "@/components/UserPicker";
import { CustomerContactPicker } from "@/components/CustomerContactPicker";
import { ContactHoverCard } from "@/components/ContactHoverCard";
import { UnlinkedPersonMark } from "@/app/shipments/_components/UnlinkedPersonMark";
import { addDays, businessToday, formatDate } from "@/lib/date";
import { offeredStatuses } from "@/app/shipments/_components/cancelReason";
import { statusLabel } from "@/lib/shipmentStatus";
import { statusHint } from "../../_components/billingRelease";
import { loadTypeLabel } from "@/lib/enums";
import { cleanMrn, mrnProblem } from "@/lib/mrn";
import { personChange, splitPersonStamp } from "@/lib/personFields";
import { personShown } from "@/lib/personNames";
import { usePeopleNames } from "@/hooks/usePeopleNames";
import { contactLinks, type ContactLinks } from "@/app/shipments/_lib/parties";
import { DateTimeEditor } from "./DateTimeEditor";
import { AFTER_TOMORROW_ERROR, DATE_INPUT_FORMATS, FUTURE_DAY_ERROR, leaveTypedDay, readTypedDay, typedDateNotSaved, yearOutOfReach } from "./typedDate";

// Dates are stored as ISO "YYYY-MM-DD" (matches the native date input).
// Still tolerate legacy "MM/DD/YY" values for display prefill.
function toInputISO(s: string): string {
  if (!s) return "";
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const parts = s.split("/");
  if (parts.length !== 3) return "";
  const mm = parts[0]!, dd = parts[1]!, yy = parts[2]!;
  if (!/^\d{1,2}$/.test(mm) || !/^\d{1,2}$/.test(dd) || !/^\d{1,4}$/.test(yy)) return "";
  const year = yy.length <= 2 ? `20${yy.padStart(2, "0")}` : yy;
  return `${year}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
}

/** A date with an optional time as two locked boxes, the date and the time apart; a double-click opens them. */
function DateTimeBoxes({ value, style, title }: { value: string; style?: React.CSSProperties; title?: string }) {
  const { date, time } = splitDateTime(value);
  return (
    // The boxes keep the width "24.11.2026" and "16:00" need: in a card too narrow for both (Key Dates
    // at 1440 px) the time goes under the date rather than both being cut (user council O5).
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 min-w-0" title={title}>
      <LockedBox className="w-[118px] shrink-0" value={date ? formatDate(date) : ""} placeholder="Date" icon={<CalendarOutlined />} style={style} />
      <LockedBox className="w-[78px] shrink-0" value={time} placeholder="Time" icon={<ClockCircleOutlined />} style={style} />
    </span>
  );
}

/**
 * What a blank value takes of its conditional format: the fill alone, red where the column's rule asks for a value
 * (HS code, cargo description…), as the list fills the cell. Never the text's colour, which would redden the "—" of
 * every blank field on a row whose text is red.
 */
export const fillOnly = (style: React.CSSProperties | undefined): React.CSSProperties | undefined =>
  style?.backgroundColor ? { backgroundColor: style.backgroundColor } : undefined;

/**
 * A date alone (ETD, ETA, ATD…): a day picked in the panel is saved at once; a day typed is saved by
 * Enter, Tab or a click elsewhere, as DD.MM.YYYY as the screens show it, D.M.YYYY, DD.MM.YY or
 * YYYY-MM-DD (user council O4 / E8 / M2), as the date + time editor saves it. Typing that isn't a
 * day keeps the editor open and says how to type it, where the picker alone did nothing and the old
 * date silently stayed. Escape, or leaving without typing, leaves it as it was.
 */
function DayEditor({ fieldKey, label, value, className, onCommit, onClose }: { fieldKey: string; label: string; value: string; className?: string; onCommit: (next: string) => void; onClose: () => void }) {
  const iso = toInputISO(value);
  const initial = iso ? dayjs(iso) : null;
  const [error, setError] = useState<string | null>(null);
  // The panel's open state is held here: the picker closing on a typed day that can't be read must
  // not close the editor, or the typing would go with it.
  const [open, setOpen] = useState(true);
  // What was typed into the box since it opened, or null. Only real typing fires input events; a
  // panel's hover preview, which writes into the box too, doesn't.
  const typed = useRef<string | null>(null);
  const escaped = useRef(false);
  // Tab confirms in the picker and then closes it: one save, not two.
  const finished = useRef(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const blocked = (day: string) => dayBlocked(fieldKey, day, businessToday(), iso) && (ACTUAL_DAY_FIELDS.has(fieldKey) ? AFTER_TOMORROW_ERROR : FUTURE_DAY_ERROR);
  const save = (day: string) => {
    if (finished.current) return;
    finished.current = true;
    onCommit(day);
  };
  const typedDay = () => leaveTypedDay(typed.current, escaped.current, blocked);
  const leave = () => {
    if (finished.current) return;
    const left = typedDay();
    if ("close" in left) {
      finished.current = true;
      setOpen(false);
      onClose();
    } else if ("error" in left) {
      setError(left.error);
      // Back into the box: the click that left it took the focus, and Escape - which keeps the old date, as the
      // message says - is read only here.
      boxRef.current?.querySelector("input")?.focus();
    } else save(left.day);
  };
  return (
    <Tooltip open={!!error} title={error ? <span role="alert">{error}</span> : null} placement="topLeft">
      <div
        ref={boxRef}
        className={className}
        onInput={(e) => {
          typed.current = (e.target as HTMLInputElement).value;
          escaped.current = false;
          setError(null);
        }}
        // Enter and Tab on typed text are read here, before the picker, which reads only its own
        // formats (and would take "26.11.26" for the year 26).
        onKeyDownCapture={(e) => {
          if (e.key === "Escape") {
            escaped.current = true;
            // On an arrow of the calendar the picker does not read it: the box closes here, not the window it is in.
            if (!boxRef.current?.contains(e.target as Node)) {
              e.stopPropagation();
              leave();
            }
            return;
          }
          if ((e.key !== "Enter" && e.key !== "Tab") || typed.current === null) return;
          e.stopPropagation();
          const read = readTypedDay(typed.current, blocked);
          // Tab moves on once the day is saved; Enter, or a day that can't be read, stays.
          if ("error" in read || e.key === "Enter") e.preventDefault();
          if ("error" in read) setError(read.error);
          else save(read.day);
        }}
        // Once the picker has read it: Esc closes the box, not also the window it is in (Show all).
        onKeyDown={(e) => {
          if (e.key === "Escape") e.stopPropagation();
        }}
      >
        <KeepTyped
          unsaved={() => {
            if (finished.current) return false;
            const left = typedDay();
            return "error" in left || ("day" in left && left.day !== iso);
          }}
          save={() => {
            const left = typedDay();
            if ("error" in left) return typedDateNotSaved(label, typed.current ?? "", left.error);
            if ("day" in left) save(left.day);
          }}
        />
        <DatePicker
          size="small"
          autoFocus
          aria-label={label}
          open={open}
          // Shown as on every screen (DD.MM.YYYY).
          format={DATE_INPUT_FORMATS}
          // A typed day that can't be read stays in the box beside its message, not the old date.
          preserveInvalidOnBlur
          status={error ? "error" : undefined}
          className="w-full min-w-[150px]"
          defaultValue={initial && initial.isValid() ? initial : undefined}
          // Greyed as typing refuses them: a day the field doesn't allow, and one too many years from today (S1-05).
          disabledDate={(d) => yearOutOfReach(d.format("YYYY-MM-DD")) || !!blocked(d.format("YYYY-MM-DD"))}
          // Commit only when a day is picked — browsing months/years keeps the panel open.
          onChange={(d) => save(d ? d.format("YYYY-MM-DD") : "")}
          // A click away or Escape closes the panel: what was typed is saved first (leaveTypedDay).
          onOpenChange={(next) => {
            if (next) setOpen(true);
            else leave();
          }}
        />
      </div>
    </Tooltip>
  );
}

/** "2026-11-20 12:00" → "20.11.2026 12:00"; a date alone → "20.11.2026". */
function shownDate(value: string): string {
  const { date, time } = splitDateTime(value);
  return time ? `${formatDate(date)} ${time}` : formatDate(value);
}

/**
 * Whether the user may change the details of the shipment around these cells (lib/shipmentEditRule).
 * Provided by the shipment page and per row by a grid. The departments' own fields stay editable
 * either way; a locked cell shows its value just as an open one does, with nothing to edit.
 */
export const ShipmentDetailsEditableContext = createContext(true);

/**
 * Whether Approved By of the shipment around these cells is closed to this user (lib/shipmentEditRule):
 * the credit check is approved. Provided by the shipment page and per row by a grid.
 */
export const ApprovedByLockedContext = createContext(false);

/** Why Credit Check and Approved By are closed to a user once the credit check is approved (the server refuses the same). */
const CREDIT_CHECK_LOCKED_HINT = "The credit check is approved: only a manager can change it";
export const APPROVED_BY_LOCKED_HINT = "The credit check is approved: only a manager can change or delete this";
/** Why Customer's Contact can't be picked on a job with no linked customer. */
const NO_CUSTOMER_HINT = "Link the customer first";

/** Said under a text box once it is full: the browser takes no more letters, and cuts a pasted text, without a word. */
export const limitHint = (typed: string, maxLength: number | undefined): string =>
  maxLength !== undefined && typed.length >= maxLength ? `At most ${maxLength} characters` : "";

/** Whether the credit check around these cells is closed to this user: once approved, only a manager takes it back. */
export const CreditCheckLockedContext = createContext(false);

/**
 * The Trade Direction of the shipment a page shows. A Shipment Status cell inside it offers
 * only that direction's statuses (see getFilteredStatusOptions); without it, all of them.
 */
export const TradeDirectionContext = createContext<string | undefined>(undefined);

/**
 * The Freight Mode of the shipment a cell belongs to. By air, its POL and POD also offer IATA
 * airports beside the UN/LOCODE places; by sea, its Origin and Destination ocean terminals (CYs).
 */
export const FreightModeContext = createContext<string | undefined>(undefined);

/**
 * Whether Cancelled Shipment is offered in a Shipment Status cell inside it (mock test council n34,
 * cancelReason cancelOffered): not to a user on a job that reads Invoiced. Provided by the shipment
 * page and per row by a grid.
 */
export const CancelOfferedContext = createContext(true);

/**
 * The B/L dates that say when something happened (council finding m24): their picker offers no day
 * after today on the company's calendar, as the server refuses one (mock test council n34).
 */
// On a phone a picker is as wide as its field: 200 px would stretch the shipment page sideways.
const PICKER_CLASS = "w-full min-w-[200px] max-md:min-w-0";
// Fits the longest status ("Pre-Alert Received - Further Transport To Be Booked") on one line.
const STATUS_POPUP_WIDTH = 360;
const PAST_DAY_FIELDS = new Set(["originalsReceivedDate", "telexReleaseReceivedDate", "deliveryOrderDate"]);

/** The actual days: tomorrow at the latest, as the server takes them (owner's decision, 24 Dec 2026). */
const ACTUAL_DAY_FIELDS = new Set(["actualDeparture", "actualArrival"]);

/**
 * Whether a day (YYYY-MM-DD) can't be picked in this field: one after `today` (Prague) in a B/L date, one after
 * tomorrow in an actual departure or arrival. `stored`: the day it already holds, which may be saved back.
 */
export const dayBlocked = (fieldKey: string, day: string, today: string, stored = ""): boolean =>
  (PAST_DAY_FIELDS.has(fieldKey) && day > today) || (ACTUAL_DAY_FIELDS.has(fieldKey) && day > addDays(today, 1) && day !== stored);

/** A cell opened from the keyboard: what it needs to be reached and read, and to get the focus back after the edit. */
interface CellKeys {
  onOpen: () => void;
  /** Read out: the field and its value. */
  label: string;
  /** Off where the value has a link of its own (EditableLink: F2), or can't be edited. */
  enabled: boolean;
}

const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500";
/** A field (or the link in it) reached by Shift+Tab stops below the page's sticky header, not under it. */
const BELOW_HEADER = "scroll-mt-24 [&_a]:scroll-mt-24";

/** The field itself, or the link it holds, which F2 edits. */
const focusCell = (el: HTMLElement) => (el.tabIndex >= 0 ? el : el.querySelector<HTMLElement>("a[href]"))?.focus({ preventScroll: true });

/**
 * Tab reaches a field that opens with a double click, and Enter, Space or F2 opens it. `leaving` is called as its
 * editor closes: with the focus still in it (Enter, Esc, a value picked) the field takes it back, and Tab goes on from there.
 */
export function useCellKeys({ onOpen, label, enabled }: CellKeys) {
  const row = useRef<HTMLElement | null>(null);
  const cell = useRef<HTMLElement | null>(null);
  const takeFocus = useRef(false);
  // The field has the focus it took back, until the user moves on.
  const holdsFocus = useRef(false);
  const ref = useCallback((el: HTMLElement | null) => {
    cell.current = el;
    if (!el) return;
    row.current = el.parentElement;
    if (!takeFocus.current) return;
    takeFocus.current = false;
    focusCell(el);
    holdsFocus.current = true;
  }, []);
  // The value just saved shows a moment later, and may put a link in the place of the text (or the text in the place
  // of a link): what had the focus is gone then.
  useLayoutEffect(() => {
    if (holdsFocus.current && cell.current && [document.body, cell.current].includes(document.activeElement as HTMLElement)) focusCell(cell.current);
  }, [enabled, label]);
  const leaving = () => {
    takeFocus.current = !!row.current?.contains(document.activeElement);
  };
  const onBlur = () => {
    holdsFocus.current = false;
  };
  const cellProps = enabled
    ? {
        ref,
        onBlur,
        tabIndex: 0,
        role: "button",
        "aria-label": label,
        onKeyDown: (e: React.KeyboardEvent) => {
          if (e.target !== e.currentTarget || e.repeat || !["Enter", " ", "F2"].includes(e.key)) return;
          e.preventDefault();
          onOpen();
        },
      }
    : { ref, onBlur };
  return { cellProps, leaving, focusClass: `${BELOW_HEADER} ${enabled ? FOCUS_RING : ""}` };
}

/**
 * What a key does in an open list besides moving in it. Tab leaves it as it was while nothing was looked for or moved to
 * (`chose`): the library takes it for a choice of the item it marked by itself, the first one (MJ31-0929). Backspace and
 * Delete empty a field that may be empty, as its cross does for the mouse, while there is no text in the box (MJ31-3816) -
 * Backspace only when none was typed there (`wrote`): one press too many on a search taken back is no wish to empty the field.
 */
export function listKey(key: string, { chose, search, wrote, clearable }: { chose: boolean; search: string; wrote: boolean; clearable: boolean }): "leave" | "clear" | null {
  if (key === "Tab") return chose ? null : "leave";
  if (!clearable || search) return null;
  return key === "Delete" || (key === "Backspace" && !wrote) ? "clear" : null;
}

/** Around an open list: its Esc (`onEsc`), Tab, Backspace and Delete (listKey). `off`: a dialog opened from it has the keys. */
export function ListKeys({ className, onEsc, onClear, off = false, children }: { className?: string; onEsc: () => void; onClear?: () => void; off?: boolean; children: React.ReactNode }) {
  const moved = useRef(false);
  const typed = useRef("");
  const wrote = useRef(false);
  return (
    <div
      className={className}
      onInputCapture={(e) => {
        wrote.current = true;
        typed.current = (e.target as HTMLInputElement).value ?? "";
      }}
      // Caught before the open list swallows it. Esc is kept from the window the field is in too (Show all, the field
      // picker), which it closed with everything typed (MJ30-0737).
      onKeyDownCapture={(e) => {
        if (off) return;
        if (e.key === "Escape") {
          e.stopPropagation();
          onEsc();
          return;
        }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") moved.current = true;
        const does = listKey(e.key, { chose: moved.current || !!typed.current.trim(), search: (e.target as HTMLInputElement).value ?? "", wrote: wrote.current, clearable: !!onClear });
        if (does) e.stopPropagation();
        // Held down, it only empties the box.
        if (does === "clear" && !e.repeat) onClear?.();
      }}
    >
      {children}
    </div>
  );
}

const AIRPORT_FIELDS = new Set(["pol", "pod"]);
const TERMINAL_FIELDS = new Set(["origin", "destination"]);

/**
 * What a place cell offers by the shipment's Freight Mode: by air, its POL and POD also IATA airports;
 * by sea, its Origin and Destination also terminals, and its POL and POD the seaports first (user
 * council O1 / S10, owner's answer Q3). Its Origin and Destination list the places before any
 * terminal, as a quote's do (mock council S4-Q3 / R18).
 */
export function placeListsOf(fieldKey: string, freightMode: string | undefined) {
  const air = /^air/i.test(freightMode ?? "");
  const sea = /^sea/i.test(freightMode ?? "");
  return {
    airports: AIRPORT_FIELDS.has(fieldKey) && air,
    terminals: TERMINAL_FIELDS.has(fieldKey) && sea,
    seaports: AIRPORT_FIELDS.has(fieldKey) && sea,
    placesFirst: TERMINAL_FIELDS.has(fieldKey),
  };
}

/**
 * The customer's Contacts tab with this contact picked out: by its id (?contactId=), or by its
 * name (?contact=) for a value stored before ids were kept.
 */
export const customerContactHref = (customerId: string, name: string, contactId?: string | null) =>
  contactId
    ? `/customers/${customerId}?tab=contacts&contactId=${encodeURIComponent(contactId)}`
    : `/customers/${customerId}?tab=contacts&contact=${encodeURIComponent(name.trim())}`;

/**
 * The Customer Database id of the customer of the shipment a page shows: a contact cell
 * (Customer's PIC) inside it offers that customer's contacts. A grid passes it per row instead.
 */
export const ShipmentCustomerContext = createContext<string | null | undefined>(undefined);

/** The id of the contact the Customer's PIC of the shipment a page shows is; a grid passes it per row. */
export const ShipmentCustomerPicContext = createContext<string | null | undefined>(undefined);

/** The subject of an email to the Customer's PIC of the shipment a page shows; a grid passes it per row. */
export const ShipmentEmailSubjectContext = createContext<string | undefined>(undefined);

interface EditableCellProps {
  /** columnConfig key (e.g. "shippingLine") — decides text vs dropdown. */
  fieldKey: string;
  value?: string | null;
  /**
   * `links` come with a picked contact: its id, under the field that keeps it (customerPicContactId).
   * `saw`: the value the edit was opened on, which a save may be held to (useShipments heldTo).
   */
  onCommit: (fieldKey: string, value: string, links?: ContactLinks, saw?: string) => void;
  /** Render a multi-line textarea (used by address blocks). */
  multiline?: boolean;
  /** Text shown when the value is empty. */
  placeholder?: string;
  /** A date with a time shows as two locked boxes (the detail cards); a grid row keeps it as one text. */
  dateTimeBoxes?: boolean;
  /** Class for the value text in display mode. */
  displayClassName?: string;
  /** Class for the placeholder text in display mode (falls back to displayClassName). */
  emptyClassName?: string;
  /** Class for the outer wrapper. */
  className?: string;
  /** Inline style for the value text in display mode (e.g. conditional-format colors). */
  displayStyle?: React.CSSProperties;
  /** The choices of a dropdown, when only some of the column's options are allowed here. */
  options?: string[];
  /** The shipment's customer, for a contact column; defaults to ShipmentCustomerContext. */
  customerId?: string | null;
  /** The stored contact's id, for a contact column; defaults to ShipmentCustomerPicContext. */
  contactId?: string | null;
  /** The subject of an email to the stored contact; defaults to ShipmentEmailSubjectContext. */
  emailSubject?: string;
  /** The field's name beside the cell, for a screen reader; the column's title otherwise. */
  label?: string;
  /** Why this field is closed to the user: it can't be opened, and says so. */
  lockedReason?: string;
  /** A dropdown that can be emptied here, besides those that can everywhere (CLEARABLE_DROPDOWNS). */
  clearable?: boolean;
  /** Typing in a dropdown finds its options, and Enter takes the one found. */
  searchable?: boolean;
  /** The longest text the server takes here; the column's own otherwise. */
  maxLength?: number;
}

// A person cell (Handled By, Holiday Cover, Approved By…) shows the user's name, the stored e-mail on hover
// (user council x4); it is still picked and kept by e-mail. Its own component, so only person cells read the users.
function PersonText({ value, className, style, hint }: { value: string; className?: string; style?: React.CSSProperties; hint: string }) {
  const { text, email } = personShown(value, usePeopleNames());
  return (
    <FadeText className={className} style={style} title={[email, hint].filter(Boolean).join(" · ") || undefined}>
      {text}
    </FadeText>
  );
}

export function EditableCell(props: EditableCellProps) {
  const editable = useContext(ShipmentDetailsEditableContext);
  const approvedByLocked = useContext(ApprovedByLockedContext);
  const creditCheckLocked = useContext(CreditCheckLockedContext);
  if (props.lockedReason) return <EditableCellBody {...props} locked />;
  if (props.fieldKey === "approvedBy" && approvedByLocked) return <EditableCellBody {...props} locked lockedReason={APPROVED_BY_LOCKED_HINT} />;
  if (props.fieldKey === "creditCheck" && creditCheckLocked) return <EditableCellBody {...props} locked lockedReason={CREDIT_CHECK_LOCKED_HINT} />;
  if (editable) return <EditableCellBody {...props} />;
  if (!DEPARTMENT_FIELDS.has(props.fieldKey)) return <EditableCellBody {...props} locked />;
  // A department's own field inside a read-only card: its picker isn't disabled with the card's.
  return (
    <ConfigProvider componentDisabled={false}>
      <EditableCellBody {...props} />
    </ConfigProvider>
  );
}

function EditableCellBody({
  fieldKey,
  value,
  onCommit,
  multiline = false,
  placeholder = "—",
  dateTimeBoxes = true,
  displayClassName = "text-slate-700 font-medium",
  emptyClassName,
  className,
  displayStyle,
  options: allowedOptions,
  customerId: customerIdProp,
  contactId: contactIdProp,
  emailSubject: emailSubjectProp,
  label: labelProp,
  lockedReason: lockedReasonProp,
  clearable = false,
  searchable = false,
  maxLength: maxLengthProp,
  locked: lockedProp = false,
}: EditableCellProps & { locked?: boolean }) {
  const [editing, setEditing] = useState(false);
  // A contact cell stays open while its Add contact dialog is (the dialog takes the focus).
  const [addingContact, setAddingContact] = useState(false);
  const [draft, setDraft] = useState("");
  const cancelledRef = useRef(false);
  // Whether the text box is open: once saved or left by Esc, its text waits for nothing (KeepTyped).
  const textOpen = useRef(false);
  const inputRef = useRef<InputRef>(null);

  const col = COLUMN_MAP.get(fieldKey);
  const maxLength = maxLengthProp ?? col?.maxLength;
  const isDropdown = col?.type === "dropdown";
  // Tariff numbers hold digits only.
  const digitsOnly = fieldKey === "hsCode";
  const clean = (v: string) => (digitsOnly ? v.replace(/\D/g, "") : v);
  const isDate = col?.type === "date";
  // People are picked from the company's users and kept by e-mail.
  const isUser = col?.type === "user";
  // A customer's person is picked from that customer's saved contacts.
  const isContact = col?.type === "contact";
  const contextCustomerId = useContext(ShipmentCustomerContext);
  const customerId = customerIdProp !== undefined ? customerIdProp : contextCustomerId;
  const contextContactId = useContext(ShipmentCustomerPicContext);
  const contactId = (contactIdProp !== undefined ? contactIdProp : contextContactId) ?? null;
  const contextEmailSubject = useContext(ShipmentEmailSubjectContext);
  const emailSubject = emailSubjectProp ?? contextEmailSubject;
  // Places and countries are picked from the location database.
  const geoKind = geoKindOf(col);
  const tradeDirection = useContext(TradeDirectionContext);
  const freightMode = useContext(FreightModeContext);
  const { airports, terminals, seaports, placesFirst } = placeListsOf(fieldKey, freightMode);
  const cancelOk = useContext(CancelOfferedContext);
  // An air, rail or road job offers no sea-only Incoterms, as its quote does (mock council S4-5).
  const columnOptions =
    allowedOptions ??
    (fieldKey === "status" ? getFilteredStatusOptions(tradeDirection) : INCOTERM_FIELDS.has(fieldKey) ? incotermOptionsFor(freightMode, value) : col?.options) ??
    [];
  const options = fieldKey === "status" ? offeredStatuses(columnOptions, cancelOk, value) : columnOptions;
  const original = value ?? "";
  // With no linked customer and nobody stored there is nothing to pick or clear: the picker would open greyed, where
  // it takes no focus and so never closes. A stored name can still be cleared.
  const noCustomer = !lockedProp && isContact && !customerId && !original.trim();
  const locked = lockedProp || noCustomer;
  const lockedReason = lockedReasonProp ?? (noCustomer ? NO_CUSTOMER_HINT : undefined);
  // The value the edit was opened on. The shipment can be read again while the field is open: what the user
  // changed is judged by what they saw, so leaving the field untouched never puts the old value back.
  const openedOn = useRef(original);
  // Statuses read without [IMP]/[EXP]/[DOM] once the list holds one direction only; with several
  // (no Trade Direction yet) the suffix is what tells the "Billing"s apart.
  const statusLabels =
    fieldKey === "status" && ["[IMP]", "[EXP]", "[DOM]"].filter((t) => options.some((o) => o.endsWith(t))).length <= 1;
  // By air a Full Load reads (and is picked as) Single Shipment; "Full Load" is what is saved.
  const optionLabel = (o: string) =>
    statusLabels ? statusLabel(o) : fieldKey === "loadType" ? loadTypeLabel(o, freightMode) : o;

  // Why what was typed is not saved ("" when nothing is wrong).
  const [problem, setProblem] = useState("");

  const startEditing = () => {
    if (locked) return;
    cancelledRef.current = false;
    textOpen.current = true;
    openedOn.current = original;
    setProblem("");
    setDraft(original);
    setEditing(true);
  };

  const hasValue = original.length > 0;
  // Dates are stored as ISO but shown in the unified DD.MM.YYYY display format (a kept time after it).
  const shown = hasValue
    ? isDate
      ? col?.timeField ? shownDate(original) : formatDate(original)
      : fieldKey === "status" ? statusLabel(original) : fieldKey === "loadType" ? loadTypeLabel(original, freightMode) : original
    : placeholder;
  const label = labelProp ?? col?.title ?? fieldKey;
  // In the detail cards (dateTimeBoxes) Tab goes through the fields; a grid keeps its thousands of cells out of it.
  const { cellProps, leaving, focusClass } = useCellKeys({
    onOpen: startEditing,
    label: `${label}: ${hasValue ? shown : "empty"}`,
    enabled: dateTimeBoxes && !locked && !(isContact && hasValue && !!customerId),
  });
  const stopEditing = () => {
    leaving();
    setEditing(false);
  };

  // A list closed by its arrow, with nothing picked, keeps the focus: no blur closes the editor, so this does, as Esc.
  const closeWithList = (open: boolean) => {
    if (!open && !addingContact) stopEditing();
  };

  const commit = (typed: string) => {
    // An MRN in another form is not sent: the field stays open and says what is wrong (Esc leaves it as it was).
    const saw = openedOn.current;
    if (fieldKey === "mrn" && typed !== saw && mrnProblem(typed)) {
      setProblem(mrnProblem(typed));
      return;
    }
    const next = fieldKey === "mrn" && typed !== saw ? cleanMrn(typed) : typed;
    textOpen.current = false;
    stopEditing();
    if (next !== saw) onCommit(fieldKey, next, undefined, saw);
  };

  // A contact is the person picked: the same name of another contact is a change too.
  const commitContact = (name: string, pickedId: string | null) => {
    stopEditing();
    if (name !== original || pickedId !== contactId) onCommit(fieldKey, name, contactLinks(fieldKey, pickedId), openedOn.current);
  };

  const cancel = () => {
    cancelledRef.current = true;
    textOpen.current = false;
    stopEditing();
  };
  // Esc leaves the open text box as it was, and not the window it is in (as ListKeys).
  const cancelOnEsc = (e: React.KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    cancel();
  };

  const keepText = (
    <KeepTyped
      unsaved={() => textOpen.current && draft !== openedOn.current}
      save={() => {
        const why = fieldKey === "mrn" ? mrnProblem(draft) : "";
        if (why) return `${col?.title ?? "MRN"}: "${draft}" was not saved. ${why}`;
        commit(draft);
      }}
    />
  );

  if (!editing) {
    const textClass = hasValue ? displayClassName : (emptyClassName ?? displayClassName);
    const textStyle = hasValue ? displayStyle : fillOnly(displayStyle);
    // A blank value's fill takes the whole field: behind the "—" alone it was a sliver nobody saw.
    const lineClass = !hasValue && textStyle ? `${textClass ?? ""} flex-1` : textClass;
    return (
      <span
        // Locked, it reads as a plain value: no pointer, no hover and no hint to edit it.
        className={`${className ?? ""} ${locked ? "" : "cursor-pointer hover:bg-slate-100"} ${focusClass} rounded px-1 -mx-1 transition-colors ${multiline ? "block" : "flex items-center"}`}
        title={lockedReason ?? (hasValue || locked ? undefined : "Double-click to edit")}
        onDoubleClick={locked ? undefined : startEditing}
        {...cellProps}
      >
        {/* In the cards only: the list's columns have no room for it. */}
        {geoKind && dateTimeBoxes && <CountryFlag kind={geoKind} value={original} className="mr-1.5 shrink-0" />}
        {multiline ? (
          // Address blocks keep their lines.
          <span className={textClass} style={textStyle}>
            {shown}
          </span>
        ) : (
          // One line that stops at the field's edge; the whole value shows after a 1 s hover.
          // A customer's contact shows its card on hover instead (no tooltip over it).
          // It is also a link to the contact in the Customer Database: a click opens it, a
          // double click changes the contact (as on every other cell).
          isContact && hasValue && customerId ? (
            <ContactHoverCard name={original} contactId={contactId} customerId={customerId} emailSubject={emailSubject}>
              {locked ? (
                // Nothing to edit: the link opens at once, with no wait for a second click.
                <Link href={customerContactHref(customerId, original, contactId)} className="block min-w-0 text-indigo-600 hover:!underline" style={textStyle}>
                  <FadeText>{shown}</FadeText>
                </Link>
              ) : (
                <EditableLink
                  href={customerContactHref(customerId, original, contactId)}
                  onEdit={startEditing}
                  // The app's link (LINK in styles/ui.ts) without its "!" colour, so a conditional
                  // format's colour (textStyle) still wins.
                  className="block min-w-0 text-indigo-600 hover:!underline"
                  style={textStyle}
                >
                  <FadeText>{shown}</FadeText>
                </EditableLink>
              )}
            </ContactHoverCard>
          ) : isDate && col?.timeField && dateTimeBoxes ? (
            // A date with a time keeps its two boxes, locked, when it isn't being edited (the detail
            // cards; a grid row keeps one text).
            <DateTimeBoxes value={original} style={textStyle} title={locked ? lockedReason : "Double-click to edit"} />
          ) : isUser && hasValue ? (
            <PersonText value={original} className={textClass} style={textStyle} hint={locked ? (lockedReason ?? "") : "Double-click to edit"} />
          ) : (
            <FadeText className={lineClass} style={textStyle} title={locked ? lockedReason : "Double-click to edit"}>
              {shown}
            </FadeText>
          )
        )}
        {geoKind && <GeoFlag kind={geoKind} value={original} />}
        {isUser && hasValue && <UnlinkedPersonMark value={original} hint={locked ? "only the user in Handled By or Holiday Cover, or a manager, can pick one" : "double-click to pick one"} />}
        {/* A grid row says why on hover alone: a lock on every approved job would crowd its column. */}
        {lockedReason && dateTimeBoxes && (
          <Tooltip title={lockedReason}>
            <LockOutlined className="ml-1.5 shrink-0 text-[11px] text-slate-400" aria-label={`Locked: ${lockedReason}`} />
          </Tooltip>
        )}
      </span>
    );
  }

  if (isUser) {
    // The picker gets who (an approval stamp's date is not theirs to edit); the same user picked
    // again changes nothing.
    const { person } = splitPersonStamp(original);
    const pick = (email: string) => {
      stopEditing();
      const next = personChange(original, email);
      if (next !== null) onCommit(fieldKey, next, undefined, openedOn.current);
    };
    return (
      <ListKeys className={className} onEsc={cancel} onClear={person ? () => pick("") : undefined}>
        <UserPicker
          size="small"
          autoFocus
          defaultOpen
          className={PICKER_CLASS}
          popupMatchSelectWidth={false}
          aria-label={label}
          value={person}
          onChange={pick}
          onOpenChange={closeWithList}
          onBlur={() => setEditing(false)}
        />
      </ListKeys>
    );
  }

  if (isContact) {
    return (
      // The Add contact dialog closes by its own Esc.
      <ListKeys className={className} onEsc={cancel} onClear={original ? () => commitContact("", null) : undefined} off={addingContact}>
        <CustomerContactPicker
          size="small"
          autoFocus
          defaultOpen
          className={PICKER_CLASS}
          popupMatchSelectWidth={false}
          aria-label={label}
          customerId={customerId}
          value={original}
          contactId={contactId}
          onChange={commitContact}
          onAddingChange={(adding) => {
            setAddingContact(adding);
            if (!adding) setEditing(false);
          }}
          onOpenChange={closeWithList}
          onBlur={() => {
            if (!addingContact) setEditing(false);
          }}
        />
      </ListKeys>
    );
  }

  if (geoKind) {
    return (
      <ListKeys className={className} onEsc={cancel} onClear={original ? () => commit("") : undefined}>
        <GeoSelect
          aria-label={label}
          kind={geoKind}
          airports={airports}
          terminals={terminals}
          seaports={seaports}
          placesFirst={placesFirst}
          size="small"
          autoFocus
          defaultOpen
          className={PICKER_CLASS}
          value={original}
          onChange={(v) => commit(v)}
          onOpenChange={closeWithList}
          onBlur={() => setEditing(false)}
        />
      </ListKeys>
    );
  }

  if (isDate && col?.timeField) {
    return <DateTimeEditor className={className} label={label} value={original} onCommit={commit} onCancel={cancel} />;
  }

  if (isDate) {
    return <DayEditor fieldKey={fieldKey} label={label} value={original} className={className} onCommit={commit} onClose={stopEditing} />;
  }

  if (isDropdown) {
    const canClear = clearable || CLEARABLE_DROPDOWNS.has(fieldKey);
    return (
      <ListKeys className={className} onEsc={cancel} onClear={canClear && original ? () => commit("") : undefined}>
        <Select
          size="small"
          autoFocus
          defaultOpen
          aria-label={label}
          showSearch={searchable}
          optionFilterProp="label"
          className="w-full min-w-[140px]"
          // A status list wider than its 250 px column, so the longest statuses read in full (mock council S9-1).
          popupMatchSelectWidth={fieldKey === "status" ? STATUS_POPUP_WIDTH : true}
          defaultValue={original || undefined}
          options={options.map((o) => ({ value: o, label: optionLabel(o) }))}
          // The "Billing" and "Billed" statuses and each Service Name say what they are: one line under the name in the list.
          optionRender={
            fieldKey === "status" || fieldKey === "serviceName"
              ? (o) => {
                  const hint =
                    fieldKey === "serviceName" ? SERVICE_NAME_HINTS[String(o.value)] : statusHint(String(o.value));
                  return hint ? (
                    <span className="flex flex-col leading-tight py-0.5">
                      <span>{o.label}</span>
                      <span className="text-[11px] text-slate-500 whitespace-normal">{hint}</span>
                    </span>
                  ) : (
                    o.label
                  );
                }
              : undefined
          }
          // A Service Name, typed before it was a list, can still be emptied: cleared, it saves "" (review of system-23).
          allowClear={canClear}
          onChange={(v?: string) => commit(v ?? "")}
          onOpenChange={closeWithList}
          onBlur={() => setEditing(false)}
        />
      </ListKeys>
    );
  }

  const full = limitHint(draft, maxLength);
  const fullNote = full && <div role="status" className="mt-1 text-[11px] leading-snug text-amber-700 whitespace-normal">{full}</div>;

  if (multiline) {
    return (
      <div className={className}>
        {keepText}
        <Input.TextArea
          autoFocus
          aria-label={label}
          autoSize={{ minRows: 2, maxRows: 6 }}
          maxLength={maxLength}
          defaultValue={original}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            if (cancelledRef.current) return;
            commit(draft);
          }}
          onKeyDown={cancelOnEsc}
        />
        {fullNote}
      </div>
    );
  }

  return (
    <div className={className}>
      {keepText}
      <Input
        ref={inputRef}
        size="small"
        autoFocus
        aria-label={label}
        inputMode={digitsOnly ? "numeric" : undefined}
        maxLength={maxLength}
        value={digitsOnly ? draft : undefined}
        defaultValue={digitsOnly ? undefined : original}
        status={problem ? "error" : undefined}
        aria-invalid={problem ? true : undefined}
        onChange={(e) => {
          setProblem("");
          setDraft(clean(e.target.value));
        }}
        onPressEnter={() => commit(draft)}
        onBlur={() => {
          if (cancelledRef.current) return;
          commit(draft);
        }}
        onKeyDown={cancelOnEsc}
      />
      {problem && <div role="alert" className="mt-1 text-[11px] leading-snug text-red-600 whitespace-normal">{problem}</div>}
      {!problem && fullNote}
    </div>
  );
}
