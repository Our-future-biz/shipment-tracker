"use client";

import { useState, type ReactNode } from "react";
import { Button, ConfigProvider } from "antd";
import { KeyOutlined, LogoutOutlined } from "@ant-design/icons";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { isAgentAccount } from "@/lib/agentAccount";
import { useAuth } from "@/lib/auth/AuthContext";
import { PAGE_SUBTITLE, PAGE_TITLE } from "@/styles/ui";
import { ChangePasswordModal } from "./ChangePasswordModal";

/** On a phone everything is pressed with a thumb: the buttons and fields are 40 px high, in the dialogs too, and a tick box 24 px. */
const TOUCH = { components: { Checkbox: { controlInteractiveSize: 24 } } };

// The portal's pages: an agent has no menu and no top bar, so who is signed in and the way out stand here. `back`: the way up from the page.
export function AgentFrame({ back, children }: { back?: ReactNode; children: ReactNode }) {
  const { user, company, logout } = useAuth();
  const agent = isAgentAccount(user);
  const [changing, setChanging] = useState(false);
  const narrow = useNarrowWindow();
  return (
    <ConfigProvider componentSize={narrow ? "large" : undefined} theme={narrow ? TOUCH : undefined}>
    <div className="mx-auto max-w-[1400px] p-6 max-md:p-3 max-md:has-[[data-phone-bar]]:pb-60">
      {back}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className={`${PAGE_TITLE} mb-1`}>Agent portal</h1>
          <p className={PAGE_SUBTITLE}>{agent ? `${user?.displayName || user?.email}${company?.name ? ` · working with ${company.name}` : ""} · days are counted in Prague time` : "What a handling agent sees after signing in. Days are counted in Prague time."}</p>
        </div>
        {agent && (
          <div className="flex flex-wrap gap-2">
            <Button icon={<KeyOutlined />} onClick={() => setChanging(true)}>
              Change password
            </Button>
            <Button icon={<LogoutOutlined />} onClick={logout}>
              Sign out
            </Button>
          </div>
        )}
      </div>
      {children}
      {changing && user && <ChangePasswordModal email={user.email} onClose={() => setChanging(false)} />}
    </div>
    </ConfigProvider>
  );
}
