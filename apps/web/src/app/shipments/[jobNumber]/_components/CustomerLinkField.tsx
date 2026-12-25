"use client";

import { useContext, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AutoComplete } from "antd";
import { useCustomers } from "@/hooks/useCustomers";
import { FadeText } from "@/components/FadeText";
import { CustomerHoverCard } from "@/components/CustomerHoverCard";
import { EditableLink } from "@/components/EditableLink";
import { KeepTyped } from "@/components/KeepTyped";
import { ShipmentDetailsEditableContext, useCellKeys } from "./EditableCell";
import { EMPTY, LABEL, ROW } from "./detailStyles";
import { LINK } from "@/styles/ui";
import { foldIncludes } from "@/lib/fold";
import { useToast } from "@/lib/toast";
import { companyOptions, partyChanged, partyCommit, refusedCustomerMessage, tabOut, unlinkedNameMessage, type PartySeen } from "@/app/shipments/_components/partyCommit";

interface CustomerLinkFieldProps {
  label: string;
  name: string;
  customerId?: string | null;
  /** `saw`: the party the edit was opened on, which a save may be held to. Called for a change only. */
  onChange: (name: string, customerId: string | null, saw: PartySeen) => void;
  /** Offer only companies with the Customer role (the shipment's Customer; a typed name stays allowed). */
  customersOnly?: boolean;
}

// A shipment party field (Customer / Shipper / Consignee) linked to the customer
// database: type to search, pick a customer, and the name renders as a link to
// that customer. Free text (a party not in the CRM) is still allowed — it just
// won't be linked.
export function CustomerLinkField({ label, name, customerId, onChange, customersOnly = false }: CustomerLinkFieldProps) {
  const { customers, isFetching, isError } = useCustomers();
  // With no company list a typed name can't be matched to its company: it is saved as text, and that is said.
  const noList = customers.length === 0 && (isFetching || isError);
  const editable = useContext(ShipmentDetailsEditableContext);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  // The party the edit was opened on; null while the field is closed (KeepTyped).
  const openedOn = useRef<PartySeen | null>(null);
  // Whether an arrow key went into the offered companies since the last typing: only then does Enter take one.
  const arrowed = useRef(false);
  const toast = useToast();

  // The shipment's Customer is someone with the Customer role (K13); a shipper or consignee may be anyone.
  const linkable = customersOnly ? customers.filter((c) => c.roles.includes("customer")) : customers;
  const options = companyOptions(linkable.filter((c) => foldIncludes(c.companyName, draft)));
  // Another number of offers: the list marks none of them again.
  useEffect(() => {
    arrowed.current = false;
  }, [options.length]);

  const startEdit = () => {
    if (!editable) return;
    setDraft(name);
    arrowed.current = false;
    openedOn.current = { name, customerId };
    setEditing(true);
  };
  const { cellProps, leaving, focusClass } = useCellKeys({
    onOpen: startEdit,
    label: `${label}: ${name || "empty"}`,
    // A linked company is a link, which F2 edits (EditableLink).
    enabled: editable && !(name && customerId),
  });
  const close = () => {
    leaving();
    openedOn.current = null;
    setEditing(false);
  };
  // Only a change is sent: a party left as it was could be refused for a company deleted since (MJ30-0617).
  const send = (party: { name: string; customerId: string | null }, saw: PartySeen) => {
    if (partyChanged(party, saw)) onChange(party.name, party.customerId, saw);
  };

  const commitFreeText = () => {
    const saw = openedOn.current;
    // Closed already, by a company picked or by Esc.
    if (!saw) return;
    // The name as it was keeps its link, also to a company since left without the Customer role (K13). A
    // typed name links only a company that could have been picked: never a supplier as the Customer, whose
    // exact name is refused rather than saved unlinked (SHP-0168).
    const result = partyCommit(draft, saw, customers, customersOnly);
    close();
    if (result.kind === "refuse") {
      toast.warning(refusedCustomerMessage(result.companyName));
      return;
    }
    send(result, saw);
    if (noList && result.name && partyChanged(result, saw)) {
      toast.warning(unlinkedNameMessage(label, result.name));
    }
  };

  return (
    <div className={ROW}>
      <span className={LABEL}>{label}</span>
      <div
        className="flex-1 min-w-0"
        // Read before the list does: it would take its first company for a name typed in full (MJ30-0603).
        onKeyDownCapture={(e) => {
          if (!editing || e.nativeEvent.isComposing) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") arrowed.current = options.length > 0;
          else if (e.key === "Escape") {
            e.stopPropagation();
            close();
          } else if (e.key === "Enter" && !(arrowed.current && options.length > 0)) {
            e.preventDefault();
            e.stopPropagation();
            commitFreeText();
          } else if (e.key === "Tab") tabOut(e, arrowed.current);
        }}
      >
        {editing && <KeepTyped unsaved={() => openedOn.current !== null && draft.trim() !== openedOn.current.name.trim()} save={commitFreeText} />}
        {editing ? (
          <AutoComplete
            autoFocus
            aria-label={label}
            // No company is marked until an arrow key goes to it: Enter saves what is typed.
            defaultActiveFirstOption={false}
            notFoundContent={noList ? (isFetching ? "Loading companies…" : "The companies could not be loaded: a name is saved as text, with no link.") : null}
            size="small"
            className="w-full"
            value={draft}
            options={options}
            filterOption={false}
            placeholder="Type customer name…"
            onChange={(v) => setDraft(v)}
            onSearch={() => {
              arrowed.current = false;
            }}
            onSelect={(_, company) => {
              const saw = openedOn.current;
              if (!saw) return;
              close();
              send({ name: company.label, customerId: company.id }, saw);
            }}
            onBlur={commitFreeText}
          />
        ) : (
          // A linked customer: click opens it, double click changes it. Otherwise double click edits.
          // Read-only, it is a plain value (a linked customer still a link), with no hint to edit it.
          <div
            className={`flex items-center gap-1.5 rounded px-1 -mx-1 transition-colors ${editable ? "cursor-pointer hover:bg-slate-100" : ""} ${focusClass}`}
            title={(name && customerId) || !editable ? undefined : "Double-click to edit"}
            onDoubleClick={editable ? startEdit : undefined}
            {...cellProps}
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
