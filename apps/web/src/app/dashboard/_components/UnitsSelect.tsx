"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { Select } from "antd";
import type { SelectProps } from "antd";
import { useReadAudienceAgain } from "@/hooks/useUserOrgUnits";
import { foldIncludes } from "@/lib/fold";

export interface UnitOption {
  value: string;
  label: string;
}

// `id`, `value` and `onChange` come from the Form.Item the field may stand in.
type UnitsSelectProps = Pick<
  SelectProps<string[], UnitOption>,
  "id" | "value" | "onChange" | "options" | "placeholder" | "className" | "loading" | "allowClear" | "disabled" | "popupMatchSelectWidth" | "aria-label"
> & {
  /** The name of a picked entry, also of one no longer offered. */
  nameOf: (value: string) => string;
};

/**
 * Several of the organization's countries, branches or departments, on one line: the first picked and "+ N". The
 * search ignores accents and case. Enter picks what the search found; Tab only leaves the field, and nothing is
 * marked until something is searched for or the arrows are used - antd has both keys take the marked entry, which
 * after a pick was the first one, "All" (DA30, fault 4).
 */
export function UnitsSelect({ value, onChange, options, nameOf, loading, ...rest }: UnitsSelectProps) {
  const [search, setSearch] = useState("");
  const readAgain = useReadAudienceAgain();
  const picked = value ?? [];
  // Shown when not even the first one fits: its name cut short, never a bare "+ 2".
  const others = (omitted: unknown[]): ReactNode => {
    if (omitted.length < picked.length) return `+ ${omitted.length}`;
    return (
      <span className="flex max-w-24 items-center gap-1" title={picked.map(nameOf).join(", ")}>
        <span className="truncate">{nameOf(picked[0] ?? "")}</span>
        {picked.length > 1 && <span className="shrink-0">+ {picked.length - 1}</span>}
      </span>
    );
  };
  return (
    <div
      className="contents"
      onKeyDownCapture={(e) => {
        if (e.key === "Tab") e.stopPropagation();
      }}
    >
      <Select<string[], UnitOption>
        {...rest}
        mode="multiple"
        value={picked}
        options={options}
        loading={loading}
        notFoundContent={loading ? "Loading..." : undefined}
        showSearch
        searchValue={search}
        onSearch={setSearch}
        filterOption={(input, option) => foldIncludes(option?.label ?? "", input)}
        defaultActiveFirstOption={search.trim() !== ""}
        onChange={(next, option) => {
          setSearch("");
          onChange?.(next, option);
        }}
        // A unit a colleague added, renamed or removed meanwhile is offered as it is now.
        onOpenChange={(open) => {
          if (open) readAgain();
          else setSearch("");
        }}
        maxTagCount="responsive"
        maxTagPlaceholder={others}
        labelRender={({ value: key }) => nameOf(String(key))}
      />
    </div>
  );
}
