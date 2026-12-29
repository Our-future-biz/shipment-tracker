"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useDebounced } from "@/hooks/useDebounced";
import { AutoComplete } from "antd";
import { EditableLink } from "@/components/EditableLink";
import { CustomerHoverCard } from "@/components/CustomerHoverCard";
import { KeepTyped } from "@/components/KeepTyped";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { EMPTY, LINK, LINK_FOCUS } from "@/styles/ui";
import { useToast } from "@/lib/toast";
import { companyOptions, lookUpParty, partyChanged, refusedCustomerMessage, tabOut, unlinkedNameMessage, type PartySeen } from "./partyCommit";

// Minimum characters before the customer database is queried — typing one or two
// letters would match most of the database and isn't worth a round trip.
const MIN_QUERY = 3;

const lookupOf = (search: string) => ({
  queryKey: ["customers", "lookup", search, "all"],
  queryFn: () => api.customers.customerList({ search }),
  staleTime: 60_000,
});

interface CustomerCellProps {
  name: string;
  customerId?: string | null;
  textStyle?: React.CSSProperties;
  /** `saw`: the party the cell was opened on, which the save is held to. */
  onChange: (name: string, customerId: string | null, saw: PartySeen) => void;
  /** The user may not change this shipment's details: the name is shown (with its link and card) and not edited. */
  locked?: boolean;
  /** Offer only companies with the Customer role (the shipment's Customer; a typed name stays allowed). */
  customersOnly?: boolean;
}

// A party column of the shipments list (Customer / Shipper / Consignee):
// double-click to search the customer database (server-side, from 3 characters
// up) and pick a customer, which links the shipment to it. Free text is still
// allowed for a party that isn't in the CRM — it just stays unlinked. Mirrors
// the detail page's CustomerLinkField.
export function CustomerCell({ name, customerId, textStyle, onChange, locked = false, customersOnly = false }: CustomerCellProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  // Debounced so holding down a key doesn't fire a request per character.
  const query = useDebounced(draft.trim(), 250);
  const justSelected = useRef(false);
  const openedOn = useRef<PartySeen>({ name, customerId });
  // Whether an arrow key went into the offered companies since the last typing: only then does Enter take one.
  const arrowed = useRef(false);

  // The typed name while its company is looked up, before it is saved.
  const [lookingUp, setLookingUp] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const toast = useToast();
  const enabled = editing && query.length >= MIN_QUERY;
  // Every company is looked up, suppliers too, so a supplier's name typed as the Customer is told apart from
  // a name not in the database (SHP-0168).
  const { data, isFetching } = useQuery({ ...lookupOf(query), enabled });
  const matches = enabled ? (data?.data ?? []) : [];
  // The shipment's Customer is someone with the Customer role (K13), as on the detail page; a shipper or
  // consignee may be anyone. The server refuses any other Customer too.
  const pickable = customersOnly ? matches.filter((c) => c.roles.includes("customer")) : matches;

  const options = companyOptions(pickable);
  // Another number of offers: the list marks none of them again.
  useEffect(() => {
    arrowed.current = false;
  }, [options.length]);

  const startEdit = () => {
    // The name typed before is still being looked up.
    if (lookingUp !== null) return;
    setDraft(name);
    openedOn.current = { name, customerId };
    justSelected.current = false;
    arrowed.current = false;
    setEditing(true);
  };

  // Leaving the field keeps whatever was typed: an unchanged value keeps the existing link, an exact name
  // match links that customer, anything else unlinks - but a supplier's name as the Customer is refused.
  // The field is often left before the search has answered: the name is looked up first, then saved.
  const commitFreeText = async () => {
    // Closed already: by a company picked, by Enter (the box then loses the focus too) or by Esc.
    if (justSelected.current) return;
    justSelected.current = true;
    const saw = openedOn.current;
    setEditing(false);
    setLookingUp(draft.trim());
    const { result, unread } = await lookUpParty(draft, saw, async (typed) => (await queryClient.fetchQuery(lookupOf(typed))).data, customersOnly);
    setLookingUp(null);
    if (result.kind === "refuse") {
      toast.warning(refusedCustomerMessage(result.companyName));
      return;
    }
    if (!partyChanged(result, saw)) return;
    onChange(result.name, result.customerId, saw);
    if (unread) toast.warning(unlinkedNameMessage(customersOnly ? "Customer" : "Company", result.name));
  };

  if (editing) {
    return (
      <div
        // Read before the list does: it would take its first company for a name typed in full (as CustomerLinkField).
        onKeyDownCapture={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") arrowed.current = options.length > 0;
          else if (e.key === "Enter" && !(arrowed.current && options.length > 0)) {
            e.preventDefault();
            e.stopPropagation();
            void commitFreeText();
          } else if (e.key === "Tab") tabOut(e, arrowed.current);
        }}
      >
        <AutoComplete
          autoFocus
          // No company is marked until an arrow key goes to it: Enter saves what is typed.
          defaultActiveFirstOption={false}
          size="small"
          className="w-full"
          value={draft}
          options={options}
          filterOption={false}
          placeholder="Type customer name…"
          notFoundContent={
            query.length < MIN_QUERY
              ? `Type ${MIN_QUERY}+ characters…`
              : isFetching
                ? "Searching…"
                : "No customer found"
          }
          onChange={(v) => setDraft(v)}
          onSearch={() => {
            arrowed.current = false;
          }}
          onSelect={(_, company) => {
            justSelected.current = true;
            setEditing(false);
            if (partyChanged({ name: company.label, customerId: company.id }, openedOn.current)) onChange(company.label, company.id, openedOn.current);
          }}
          onBlur={() => void commitFreeText()}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            justSelected.current = true;
            setEditing(false);
          }}
        />
      </div>
    );
  }

  if (lookingUp !== null) {
    return (
      <span className="block truncate text-slate-500" title={lookingUp || undefined}>
        {/* Closing the page now would lose the name; another page of the app does not stop the save. */}
        <KeepTyped unsaved={() => true} save={() => undefined} />
        {lookingUp || "—"}
      </span>
    );
  }

  // A conditional-format colour (textStyle) shows instead of the link's own, which "!" would beat.
  const linkClass = `${textStyle?.color ? `hover:!underline ${LINK_FOCUS}` : LINK} font-medium`;
  return (
    <span
      className={`rounded px-1 -mx-1 transition-colors block truncate ${locked ? "" : "cursor-pointer hover:bg-slate-100"}`}
      // A linked customer shows its card on hover instead of this tooltip. A name not linked shows whole here,
      // as the narrower column (mock test S21-058) cuts a long one.
      title={name && customerId ? undefined : [name, locked ? "" : "Double-click to edit"].filter(Boolean).join(" · ") || undefined}
      onDoubleClick={locked ? undefined : startEdit}
    >
      {name ? (
        customerId ? (
          // Click opens the customer, double click changes it (like every other cell).
          <CustomerHoverCard customerId={customerId}>
            {locked ? (
              <Link href={`/customers/${customerId}`} className={linkClass} style={textStyle} onClick={(e) => e.stopPropagation()}>
                {name}
              </Link>
            ) : (
              <EditableLink href={`/customers/${customerId}`} onEdit={startEdit} className={linkClass} style={textStyle}>
                {name}
              </EditableLink>
            )}
          </CustomerHoverCard>
        ) : (
          <span className="text-slate-700" style={textStyle}>{name}</span>
        )
      ) : (
        <span className={EMPTY}>—</span>
      )}
    </span>
  );
}
