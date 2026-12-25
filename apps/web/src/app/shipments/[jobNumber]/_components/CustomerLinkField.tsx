"use client";

import { useContext, useRef, useState } from "react";
import Link from "next/link";
import { AutoComplete } from "antd";
import { useCustomers } from "@/hooks/useCustomers";
import { FadeText } from "@/components/FadeText";
import { CustomerHoverCard } from "@/components/CustomerHoverCard";
import { EditableLink } from "@/components/EditableLink";
import { KeepTyped } from "@/components/KeepTyped";
import { ShipmentDetailsEditableContext } from "./EditableCell";
import { EMPTY, LABEL, ROW } from "./detailStyles";
import { LINK } from "@/styles/ui";
import { useToast } from "@/lib/toast";
import { partyCommit, refusedCustomerMessage } from "@/app/shipments/_components/partyCommit";

interface CustomerLinkFieldProps {
  label: string;
  name: string;
  customerId?: string | null;
  onChange: (name: string, customerId: string | null) => void;
  /** Offer only companies with the Customer role (the shipment's Customer; a typed name stays allowed). */
  customersOnly?: boolean;
}

// A shipment party field (Customer / Shipper / Consignee) linked to the customer
// database: type to search, pick a customer, and the name renders as a link to
// that customer. Free text (a party not in the CRM) is still allowed — it just
// won't be linked.
export function CustomerLinkField({ label, name, customerId, onChange, customersOnly = false }: CustomerLinkFieldProps) {
  const { customers } = useCustomers();
  const editable = useContext(ShipmentDetailsEditableContext);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const justSelected = useRef(false);
  // The name the edit was opened on; null while the field is closed (KeepTyped).
  const openedOn = useRef<string | null>(null);
  const toast = useToast();

  // The shipment's Customer is someone with the Customer role (K13); a shipper or consignee may be anyone.
  const linkable = customersOnly ? customers.filter((c) => c.roles.includes("customer")) : customers;
  const options = linkable
    .filter((c) => c.companyName.toLowerCase().includes(draft.trim().toLowerCase()))
    .slice(0, 8)
    .map((c) => ({ value: c.companyName, id: c.id, label: c.companyName }));

  const startEdit = () => {
    if (!editable) return;
    setDraft(name);
    justSelected.current = false;
    openedOn.current = name;
    setEditing(true);
  };
  const close = () => {
    openedOn.current = null;
    setEditing(false);
  };

  const commitFreeText = () => {
    if (justSelected.current) {
      justSelected.current = false;
      close();
      return;
    }
    // The name as it was keeps its link, also to a company since left without the Customer role (K13). A
    // typed name links only a company that could have been picked: never a supplier as the Customer, whose
    // exact name is refused rather than saved unlinked (SHP-0168).
    const result = partyCommit(draft, { name, customerId }, customers, customersOnly);
    close();
    if (result.kind === "refuse") {
      toast.warning(refusedCustomerMessage(result.companyName));
      return;
    }
    onChange(result.name, result.customerId);
  };

  return (
    <div className={ROW}>
      <span className={LABEL}>{label}</span>
      <div className="flex-1 min-w-0">
        {editing && <KeepTyped unsaved={() => openedOn.current !== null && draft.trim() !== openedOn.current.trim()} save={commitFreeText} />}
        {editing ? (
          <AutoComplete
            autoFocus
            size="small"
            className="w-full"
            value={draft}
            options={options}
            filterOption={false}
            placeholder="Type customer name…"
            onChange={(v) => setDraft(v)}
            onSelect={(v, option) => {
              justSelected.current = true;
              onChange(v, (option as { id?: string }).id ?? null);
              close();
            }}
            onBlur={commitFreeText}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitFreeText();
              if (e.key === "Escape") close();
            }}
          />
        ) : (
          // A linked customer: click opens it, double click changes it. Otherwise double click edits.
          // Read-only, it is a plain value (a linked customer still a link), with no hint to edit it.
          <div
            className={`flex items-center gap-1.5 rounded px-1 -mx-1 transition-colors ${editable ? "cursor-pointer hover:bg-slate-100" : ""}`}
            title={(name && customerId) || !editable ? undefined : "Double-click to edit"}
            onDoubleClick={editable ? startEdit : undefined}
          >
            {name ? (
              customerId ? (
                <CustomerHoverCard customerId={customerId}>
                  {editable ? (
                    <EditableLink href={`/customers/${customerId}`} onEdit={startEdit} className={`${LINK} block min-w-0`}>
                      <FadeText>{name}</FadeText>
                    </EditableLink>
                  ) : (
                    <Link href={`/customers/${customerId}`} className={`${LINK} block min-w-0`}>
                      <FadeText>{name}</FadeText>
                    </Link>
                  )}
                </CustomerHoverCard>
              ) : (
                <FadeText className="text-slate-900">{name}</FadeText>
              )
            ) : (
              <span className={EMPTY}>—</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
