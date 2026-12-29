"use client";

import { useContext, useRef, useState } from "react";
import { AutoComplete } from "antd";
import { PartyContactLink } from "./PartyContactLink";
import { contactNamed, useCustomerContacts } from "@/hooks/useCustomerContacts";
import { FadeText } from "@/components/FadeText";
import { KeepTyped } from "@/components/KeepTyped";
import { ShipmentDetailsEditableContext } from "./EditableCell";
import type { LinkSeen } from "@/lib/partyLinks";
import { EMPTY, LABEL, ROW } from "./detailStyles";

interface PartyContactFieldProps {
  label: string;
  value: string;
  /** The stored contact's id; null for a contact typed by hand (or stored before ids were kept). */
  contactId?: string | null;
  // CRM customer this party is linked to; without it there are no saved
  // contacts to offer and the field stays free text.
  customerId?: string | null;
  /** The contact picked, with its id; or typed, with the id of the saved contact of that name, else null. `saw`: the contact the edit was opened on. */
  onChange: (name: string, contactId: string | null, saw: LinkSeen) => void;
}

// The Contact row under Shipper / Consignee. Clicking it opens the contacts
// saved on that party's customer record, so the person can be picked instead of
// typed. Anything typed by hand is still kept — a contact that isn't in the CRM
// is perfectly valid. A picked contact is kept by its id too, so it follows a rename.
export function PartyContactField({ label, value, contactId, customerId, onChange }: PartyContactFieldProps) {
  // Read-only (lib/shipmentEditRule): the contact is shown, and opened, but not changed.
  const editable = useContext(ShipmentDetailsEditableContext);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const justSelected = useRef(false);
  // The contact the edit was opened on; null while the field is closed (KeepTyped).
  const openedOn = useRef<LinkSeen | null>(null);

  // Loaded only once the field is being edited ("" keeps the query off).
  const { contacts, loadError } = useCustomerContacts(editing && customerId ? customerId : "");

  // Main contact first, then the rest in the order the CRM returns them.
  const options = [...contacts]
    .sort((a, b) => Number(b.isMain) - Number(a.isMain))
    .map((c) => ({
      key: c.id,
      value: c.name,
      contactId: c.id,
      label: (
        <div className="flex items-baseline gap-2">
          <span className="font-medium text-slate-900">{c.name || "(unnamed)"}</span>
          {c.role && <span className="text-[11px] text-slate-500">{c.role}</span>}
          <span className="ml-auto text-[11px] text-slate-500 truncate">{c.email || c.phone}</span>
        </div>
      ),
    }));

  const startEdit = () => {
    setDraft(value);
    justSelected.current = false;
    openedOn.current = { name: value, id: contactId };
    setEditing(true);
  };
  const close = () => {
    openedOn.current = null;
    setEditing(false);
  };

  const commit = (next: string, nextId: string | null) => {
    const saw = openedOn.current ?? { name: value, id: contactId };
    close();
    if (next !== saw.name || nextId !== (saw.id ?? null)) onChange(next, nextId, saw);
  };

  // Text left as it was changes nothing (not even its link); new text is the saved contact of
  // that name, if there is one.
  const commitDraft = () => {
    const typed = draft.trim();
    if (justSelected.current || typed === (openedOn.current?.name ?? value)) {
      justSelected.current = false;
      close();
      return;
    }
    commit(typed, contactNamed(contacts, typed)?.id ?? null);
  };

  return (
    <div className={ROW}>
      <span className={LABEL}>{label}</span>
      <div className="flex-1 min-w-0">
        {editing && <KeepTyped unsaved={() => openedOn.current !== null && draft.trim() !== openedOn.current.name.trim()} save={commitDraft} />}
        {editing ? (
          <AutoComplete
            autoFocus
            defaultOpen
            size="small"
            className="w-full"
            value={draft}
            options={options}
            filterOption={(input, option) =>
              String(option?.value ?? "").toLowerCase().includes(input.toLowerCase())
            }
            placeholder={customerId ? "Pick a saved contact or type one…" : "Type a contact…"}
            notFoundContent={
              loadError ? `Could not load the contacts - ${loadError}.` : customerId ? "No contacts saved for this customer" : "Link this party to a customer to see its contacts"
            }
            onChange={(v) => setDraft(v ?? "")}
            onSelect={(v, option) => {
              justSelected.current = true;
              commit(v, option.contactId ?? null);
            }}
            onBlur={commitDraft}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitDraft();
              if (e.key === "Escape") close();
            }}
          />
        ) : value && customerId ? (
          // A contact of a linked party: a click opens the whole contact (role, e-mail, phone),
          // a double click anywhere on the row changes it, like on the party's own row.
          <div
            className={`flex items-center gap-1.5 rounded px-1 -mx-1 transition-colors ${editable ? "cursor-pointer hover:bg-slate-100" : ""}`}
            onDoubleClick={editable ? startEdit : undefined}
          >
            <PartyContactLink name={value} contactId={contactId} customerId={customerId} onEdit={editable ? startEdit : undefined} />
          </div>
        ) : (
          <span
            className={`rounded px-1 -mx-1 transition-colors block ${editable ? "cursor-pointer hover:bg-slate-100" : ""}`}
            title={value || !editable ? undefined : "Double-click to pick a saved contact"}
            onDoubleClick={editable ? startEdit : undefined}
          >
            {value ? (
              <FadeText className="text-slate-900" title={editable ? "Double-click to pick a saved contact" : undefined}>
                {value}
              </FadeText>
            ) : (
              <span className={EMPTY}>—</span>
            )}
          </span>
        )}
      </div>
    </div>
  );
}
