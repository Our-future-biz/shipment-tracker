"use client";

import { useState } from "react";
import { Dropdown, type MenuProps } from "antd";
import { CalendarOutlined, LogoutOutlined, UserOutlined } from "@ant-design/icons";
import { AwayDialog } from "@/app/settings/_components/AwayDialog";
import { useBusinessToday } from "@/hooks/useBusinessToday";
import { useNoticeboard } from "@/hooks/useNoticeboard";
import { useAuth } from "@/lib/auth/AuthContext";
import { GlobalSearch } from "./globalSearch/GlobalSearch";
import { NotificationBell } from "./NotificationBell";
import { CompanySwitcher } from "./CompanySwitcher";

export function TopNav() {
  const { user, company, logout } = useAuth();
  // "Away…" (Council Outlay 11, D12): every user records their own absences and who covers them. A
  // superadmin working as another company is no user of it, so an absence of their own there could
  // not be saved: the item is offered only in their own company.
  const [awayOpen, setAwayOpen] = useState(false);
  const mayRecordAway = !company?.switched;
  // Where the user sits, set in Settings → Users: it decides which notices they get and who gets their
  // discount inquiries. Read with the noticeboard the bell already polls. As another company a superadmin
  // sits nowhere.
  const { viewer } = useNoticeboard();
  const placement =
    viewer && !company?.switched
      ? [
          { label: "Department", value: viewer.departmentName ?? "Not assigned" },
          { label: "Branch", value: viewer.branchName ?? "Not assigned" },
          // Not in the answer of a server older than this page.
          ...(viewer.reportsToName === undefined ? [] : [{ label: "Reports to", value: viewer.reportsToName ?? "Nobody" }]),
        ]
      : [];
  // The company's day (Prague), also once midnight passes on an open page; written from its noon, so no time zone moves it.
  const today = new Date(`${useBusinessToday()}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  const userMenuItems: MenuProps["items"] = [
    {
      key: "user",
      label: (
        <span className="block max-w-[280px] text-slate-500 text-xs [overflow-wrap:anywhere]">
          {user?.email}
          {placement.map((p) => (
            <span key={p.label} className="block mt-1">
              {p.label}: <span className="text-slate-700">{p.value}</span>
            </span>
          ))}
        </span>
      ),
      disabled: true,
    },
    { type: "divider" },
    ...(mayRecordAway
      ? [
          {
            key: "away",
            icon: <CalendarOutlined />,
            label: "Away…",
            onClick: () => setAwayOpen(true),
          },
        ]
      : []),
    {
      key: "logout",
      icon: <LogoutOutlined />,
      label: "Logout",
      onClick: logout,
    },
  ];

  // A name is not required of a user: an empty one shows the icon and "User".
  const name = user?.displayName.trim() || "User";
  const initials = user?.displayName
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  return (
    <header className="print:hidden bg-white border-b border-slate-200 flex items-center gap-2 md:gap-3 px-4 md:px-8 h-[70px] sticky top-0 z-[100]">
      {/* The main search: everything in the app (GlobalSearch). */}
      <div className="flex-1 min-w-0 max-w-lg">
        <GlobalSearch />
      </div>

      <div className="flex items-center gap-2 md:gap-3 ml-auto shrink-0">
        {/* Superadmins: the company they work as. */}
        <CompanySwitcher />

        {/* Date */}
        <span className="hidden md:inline text-[13px] text-slate-500">{today}</span>

        <NotificationBell />

        {/* User menu: opened, it lies over the messages that stay (antd: 2050), as the bell's panel does. */}
        <Dropdown menu={{ items: userMenuItems }} trigger={["click"]} placement="bottomRight" autoFocus overlayClassName="!z-[2060]">
          <button type="button" aria-label={`User menu: ${name}`} className="flex items-center gap-2 cursor-pointer px-2.5 py-1.5 rounded-md border-0 bg-transparent hover:bg-slate-50">
            <span className="w-8 h-8 bg-indigo-100 text-indigo-700 rounded-full flex items-center justify-center text-[12px] font-semibold">
              {initials || <UserOutlined />}
            </span>
            <span className="hidden md:inline text-[13px] text-slate-700 font-medium">
              {name}
            </span>
          </button>
        </Dropdown>
      </div>

      <AwayDialog open={awayOpen} person={user ? { id: user.id, name: user.displayName || user.email } : null} self onClose={() => setAwayOpen(false)} />
    </header>
  );
}
