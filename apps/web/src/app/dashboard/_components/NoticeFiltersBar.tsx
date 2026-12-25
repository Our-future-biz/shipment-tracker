"use client";

import { Select, Button } from "antd";
import { useBellBeat } from "@/hooks/useBellBeat";
import { BRANCHES_KEY, COUNTRIES_KEY, DEPARTMENTS_KEY, useBranches, useCountries, useDepartments } from "@/hooks/useOrgUnits";
import { SEVERITIES } from "../_lib/boards";
import { branchesInCountries, branchOptions } from "../_lib/branches";
import { hasFilters } from "../_lib/noticeFilters";
import { OrgUnitsLoadFailed } from "./OrgUnitsLoadFailed";
import { UnitsSelect } from "./UnitsSelect";
import { HINT } from "@/styles/ui";
import type { NoticeFilters } from "../_lib/noticeFilters";

// The lists follow what colleagues change, as the notices themselves do.
const LISTS_EVERY_MS = 60_000;

interface NoticeFiltersBarProps {
  value: NoticeFilters;
  onChange: (value: NoticeFilters) => void;
  shown: number;
  total: number;
}

// Country, branch, department and priority, each "All" until something is picked; several countries, branches
// and departments may be picked (owner's answer 22 Nov). The lists are the organization's own, and the
// branches follow the chosen countries.
export function NoticeFiltersBar({ value, onChange, shown, total }: NoticeFiltersBarProps) {
  const { countries, isLoading: countriesLoading } = useCountries();
  const { branches, isLoading: branchesLoading } = useBranches();
  const { departments, isLoading: departmentsLoading } = useDepartments();
  useBellBeat(COUNTRIES_KEY, LISTS_EVERY_MS);
  useBellBeat(BRANCHES_KEY, LISTS_EVERY_MS);
  useBellBeat(DEPARTMENTS_KEY, LISTS_EVERY_MS);

  const handleCountryChange = (countryCodes: string[]) => {
    const branchIds = branchesInCountries(branches, value.branchIds ?? [], countryCodes);
    onChange({ ...value, countryCodes, branchIds });
  };

  return (
    <div className="flex flex-wrap items-center gap-2 px-2 pt-1 pb-2">
      <UnitsSelect
        allowClear
        className="!w-48"
        aria-label="Filter by country"
        placeholder="All countries"
        loading={countriesLoading}
        value={value.countryCodes ?? []}
        onChange={handleCountryChange}
        options={countries.map((c) => ({ value: c.code, label: c.name }))}
        nameOf={(code) => countries.find((c) => c.code === code)?.name ?? code}
      />
      <UnitsSelect
        allowClear
        className="!w-48"
        aria-label="Filter by branch"
        placeholder={value.countryCodes?.length ? "All branches in these countries" : "All branches"}
        loading={branchesLoading}
        value={value.branchIds ?? []}
        onChange={(branchIds) => onChange({ ...value, branchIds })}
        options={branchOptions(branches, value.countryCodes)}
        nameOf={(id) => branchOptions(branches).find((b) => b.value === id)?.label ?? "(removed)"}
      />
      <UnitsSelect
        allowClear
        className="!w-48"
        aria-label="Filter by department"
        placeholder="All departments"
        loading={departmentsLoading}
        value={value.departmentIds ?? []}
        onChange={(departmentIds) => onChange({ ...value, departmentIds })}
        options={departments.map((d) => ({ value: d.id, label: d.name }))}
        nameOf={(id) => departments.find((d) => d.id === id)?.name ?? "(removed)"}
      />
      <Select
        allowClear
        aria-label="Filter by priority"
        placeholder="All priorities"
        className="!w-40"
        value={value.severity}
        onChange={(severity?: string) => onChange({ ...value, severity })}
        options={SEVERITIES.map((s) => ({ value: s.value, label: s.label }))}
      />
      {hasFilters(value) && (
        <>
          <span className={HINT}>
            {shown} of {total}
          </span>
          <Button type="link" size="small" onClick={() => onChange({})}>
            Clear filters
          </Button>
        </>
      )}
      <OrgUnitsLoadFailed className="basis-full" />
    </div>
  );
}
