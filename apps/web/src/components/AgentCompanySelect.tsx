"use client";

import { useState } from "react";
import { Select } from "antd";
import { useCustomer, useCustomers } from "@/hooks/useCustomers";
import { useDebounced } from "@/hooks/useDebounced";
import { supplierOffered } from "@/lib/supplierStatus";

const MIN_SEARCH_LENGTH = 2;
const COMPANY_LIMIT = 20;

/** The name of an agent's company, read by its id. */
export function AgentCompanyName({ customerId }: { customerId: string }) {
  const { customer, isLoadError } = useCustomer(customerId);
  if (isLoadError) return <span className="text-slate-400">Company not found</span>;
  return <span title={customer?.companyName}>{customer?.companyName ?? "…"}</span>;
}

// The company of a handling agent - the one its account works for, or the one named on a Co-Loading service - searched in the Customer Database on the server as it is typed.
// A form field: antd's Form.Item gives it `value`, `onChange` and `id`.
// `clearable`: it may be taken off again. `handlingAgents`: only companies with the Handling agent role that are in use and
// approved, all of them listed before anything is typed.
export function AgentCompanySelect({ id, value, onChange, clearable = false, handlingAgents = false }: { id?: string; value?: string; onChange?: (customerId: string | undefined) => void; clearable?: boolean; handlingAgents?: boolean }) {
  const [typed, setTyped] = useState("");
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const wanted = typed.trim();
  const search = useDebounced(wanted, 300);
  const searching = handlingAgents || (wanted.length >= MIN_SEARCH_LENGTH && search.length >= MIN_SEARCH_LENGTH);
  const { customers, isFetching, isError } = useCustomers(handlingAgents ? { search, role: "handling_agent" } : { search }, { enabled: searching });
  // The one already stored is named by its own record.
  const { customer: current } = useCustomer(value && picked?.id !== value ? value : null);
  // Only the answer to what is typed is listed, never what the hook still holds from an earlier search.
  const answered = searching && search === wanted && !isFetching;
  let found = answered && !isError ? customers : [];
  found = handlingAgents ? found.filter((c) => supplierOffered(c, c.approvalStatus, false)) : found.slice(0, COMPANY_LIMIT);

  const options = found.map((c) => ({ value: c.id, name: c.companyName, label: [c.companyName, c.city, c.ico].filter(Boolean).join(" · ") }));
  if (value && !options.some((o) => o.value === value)) {
    const name = picked?.id === value ? picked.name : (current?.companyName ?? "…");
    options.unshift({ value, name, label: name });
  }

  let emptyText = `Type at least ${MIN_SEARCH_LENGTH} letters to search the Customer Database`;
  if (searching && !answered) emptyText = "Searching…";
  else if (answered && isError) emptyText = "The Customer Database could not be searched";
  else if (answered) emptyText = handlingAgents ? "No handling agent found. Give the company the Handling agent role in the Customer Database first." : "No company matches";

  return (
    <Select
      id={id}
      showSearch
      allowClear={clearable}
      placeholder="Type a company name or IČO…"
      value={value}
      // The server has already searched; filtering again here would hide what it found by DIČ or city.
      filterOption={false}
      searchValue={typed}
      onSearch={setTyped}
      loading={searching && isFetching}
      options={options}
      optionLabelProp="name"
      notFoundContent={<span className="text-[13px]">{emptyText}</span>}
      onChange={(next: string | undefined) => {
        const option = options.find((o) => o.value === next);
        setPicked(option ? { id: option.value, name: option.name } : null);
        setTyped("");
        onChange?.(next);
      }}
    />
  );
}
