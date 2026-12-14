"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useDebounced } from "@/hooks/useDebounced";
import { AutoComplete } from "antd";
import { EditableLink } from "@/components/EditableLink";
import { CustomerHoverCard } from "@/components/CustomerHoverCard";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { EMPTY, LINK } from "@/styles/ui";
import { useToast } from "@/lib/toast";
import { partyCommit, refusedCustomerMessage } from "./partyCommit";

// Minimum characters before the customer database is queried — typing one or two
// letters would match most of the database and isn't worth a round trip.
const MIN_QUERY = 3;

interface CustomerCellProps {
  name: string;
  customerId?: string | null;
  textStyle?: React.CSSProperties;
  onChange: (name: string, customerId: string | null) => void;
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

  const toast = useToast();
  const enabled = editing && query.length >= MIN_QUERY;
  // Every company is looked up, suppliers too, so a supplier's name typed as the Customer is told apart from
  // a name not in the database (SHP-0168).
  const { data, isFetching } = useQuery({
    queryKey: ["customers", "lookup", query, "all"],
    queryFn: () => api.customers.customerList({ search: query }),
    enabled,
    staleTime: 60_000,
  });
  const matches = enabled ? (data?.data ?? []) : [];
  // The shipment's Customer is someone with the Customer role (K13), as on the detail page; a shipper or
  // consignee may be anyone. The server refuses any other Customer too.
  const pickable = customersOnly ? matches.filter((c) => c.roles.includes("customer")) : matches;

  const options = pickable.slice(0, 8).map((c) => ({ key: c.id, value: c.companyName, id: c.id }));

  const startEdit = () => {
    setDraft(name);
    justSelected.current = false;
    setEditing(true);
  };

  // Leaving the field keeps whatever was typed: an unchanged value keeps the existing link, an exact name
  // match links that customer, anything else unlinks - but a supplier's name as the Customer is refused.
  const commitFreeText = () => {
    if (justSelected.current) {
      justSelected.current = false;
      setEditing(false);
      return;
    }
    const result = partyCommit(draft, { name, customerId }, matches, customersOnly);
    setEditing(false);
    if (result.kind === "refuse") {
      toast.warning(refusedCustomerMessage(result.companyName));
      return;
    }
    if (result.name !== name || result.customerId !== (customerId ?? null)) onChange(result.name, result.customerId);
  };

  if (editing) {
    return (
      <AutoComplete
        autoFocus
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
        onSelect={(v, option) => {
          justSelected.current = true;
          setEditing(false);
          onChange(v, (option as { id?: string }).id ?? null);
        }}
        onBlur={commitFreeText}
        onKeyDown={(e) => {
          if (e.key === "Enter") commitFreeText();
          if (e.key === "Escape") setEditing(false);
        }}
      />
    );
  }

  // A conditional-format colour (textStyle) shows instead of the link's own, which "!" would beat.
  const linkClass = `${textStyle?.color ? "hover:!underline" : LINK} font-medium`;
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
