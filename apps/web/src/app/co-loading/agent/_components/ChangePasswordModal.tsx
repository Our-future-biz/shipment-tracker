"use client";

import { useState } from "react";
import { Alert, Button, Input } from "antd";
import { AppModal } from "@/components/AppModal";
import { NewPasswordFields } from "@/components/NewPasswordFields";
import { useOwnPassword } from "@/hooks/useAgentAccounts";
import { apiErrorMessage } from "@/lib/api";
import { newPasswordProblem } from "@/lib/password";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";

// The agent changes its own password with the one it has. Mounted while it is open, so nothing typed is kept.
export function ChangePasswordModal({ email, onClose }: { email: string; onClose: () => void }) {
  const save = useOwnPassword();
  const message = useMessages();
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const problem = newPasswordProblem(password, again, email);

  const handleSave = async () => {
    try {
      await save.mutateAsync({ current, next: password });
      message.success("Your password is changed");
      onClose();
    } catch {
      // Said in the dialog.
    }
  };

  return (
    <AppModal
      open
      onClose={save.isPending ? () => undefined : onClose}
      title="Change password"
      subtitle={email}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="primary" htmlType="submit" form="change-password" loading={save.isPending} disabled={!current || !!problem}>
            Save password
          </Button>
        </div>
      }
    >
      <form
        id="change-password"
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (current && !problem && !save.isPending) void handleSave();
        }}
      >
        <div>
          <label htmlFor="current-password" className={LABEL_TEXT}>
            Current password
          </label>
          <Input.Password id="current-password" className="mt-1" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </div>
        <NewPasswordFields email={email} password={password} again={again} onPassword={setPassword} onAgain={setAgain} problem={problem} />
        {save.isError && <Alert type="error" showIcon message={apiErrorMessage(save.error)} />}
        <p className={`${HINT} m-0`}>You stay signed in here and are signed out everywhere else. Forgot the current one? Ask your contact for a new link.</p>
      </form>
    </AppModal>
  );
}
