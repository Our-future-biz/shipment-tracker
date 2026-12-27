"use client";

import { Select } from "antd";
import type { SelectProps } from "antd";
import { useUsers } from "@/hooks/useUsers";
import { isUnlinkedPerson, sortedUsers, userByEmail, userMatches } from "@/lib/people";

// The one way to pick a person: one of the company's users, found by typing their name or e-mail,
// stored and shown by e-mail. Nothing outside the list can be entered. A stored value that is no
// user's e-mail (an old name, free text) is shown as it is, marked, until a user is picked.
export interface UserPickerProps
  extends Pick<
    SelectProps,
    "size" | "variant" | "className" | "disabled" | "autoFocus" | "defaultOpen" | "onBlur" | "onOpenChange" | "placeholder" | "style" | "popupMatchSelectWidth"
  > {
  /** The stored e-mail ("" for nobody). */
  value?: string | null;
  /** The picked user's e-mail, "" when cleared. */
  onChange?: (email: string) => void;
  /** A word on a user where picking them needs one, under their name in the list; `disabled`: they can't be picked. */
  mark?: (user: { id: string; email: string }) => { text: string; disabled: boolean } | null;
  /** Names the field for screen readers. */
  "aria-label"?: string;
  /** Set by Form.Item. */
  id?: string;
}

export function UserPicker({ value, onChange, placeholder = "Pick a user", "aria-label": ariaLabel, mark, onOpenChange, ...rest }: UserPickerProps) {
  const { users, isLoading, loaded, isError, refetch } = useUsers();
  // A list that could not be read is asked for again each time the picker opens; nobody is said to be missing from it.
  const failed = isError && !loaded;
  const current = (value ?? "").trim();
  const picked = userByEmail(current, users);
  // Marked only against a list that was read: a failed read is no proof nobody is a user.
  const unlinked = loaded && isUnlinkedPerson(current, users);

  const options = sortedUsers(users).map((u) => {
    const marked = mark?.(u);
    return { value: u.email, label: u.email, name: u.displayName, mark: marked?.text, disabled: marked?.disabled };
  });
  // A stored value no user has: kept as the shown value (so nothing is lost) but not offered.
  const shownValue = picked ? picked.email : current || undefined;

  return (
    <Select
      {...rest}
      aria-label={ariaLabel}
      showSearch
      allowClear
      loading={isLoading}
      placeholder={placeholder}
      value={shownValue}
      status={unlinked ? "warning" : undefined}
      title={unlinked ? `"${current}" is not a user — pick one from the list` : undefined}
      options={options}
      filterOption={(input, option) => {
        const u = users.find((x) => x.email === option?.value);
        return !!u && userMatches(u, input);
      }}
      optionRender={(option) => (
        <span className="flex flex-col leading-tight py-0.5">
          <span className={option.data.disabled ? "text-slate-400" : "text-slate-900"}>{option.data.name || option.data.value}</span>
          {option.data.name && <span className="text-[11px] text-slate-500">{option.data.value}</span>}
          {option.data.mark && <span className={`text-[11px] ${option.data.disabled ? "text-slate-400" : "text-amber-700"}`}>{option.data.mark}</span>}
        </span>
      )}
      onOpenChange={(open) => {
        if (open && failed) void refetch();
        onOpenChange?.(open);
      }}
      notFoundContent={isLoading ? "Loading users…" : failed ? "The users could not be loaded. Open the list again to retry." : "No user matches"}
      onChange={(email?: string) => onChange?.(email ?? "")}
    />
  );
}
