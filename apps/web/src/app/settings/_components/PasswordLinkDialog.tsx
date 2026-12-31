"use client";

import { Alert, Button, Input } from "antd";
import { CopyOutlined } from "@ant-design/icons";
import { AppModal } from "@/components/AppModal";
import type { services } from "@/lib/api/client";
import { formatDateTime } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";

// The link a handling agent sets its password through, just made: whoever made it copies it now, as only its hash is kept.
export function PasswordLinkDialog({ made, onClose }: { made: { email: string; link: services.PasswordLinkMade } | null; onClose: () => void }) {
  const toast = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(made!.link.url);
      toast.success("Link copied");
    } catch {
      // Refused, or no clipboard on a page not served over https.
      toast.error("Could not copy the link: select it and copy it by hand");
    }
  };

  return (
    <AppModal
      open={!!made}
      onClose={onClose}
      title="Password link for the agent"
      subtitle={made?.email}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Done</Button>
          <Button type="primary" icon={<CopyOutlined />} onClick={copy}>
            Copy link
          </Button>
        </div>
      }
    >
      {made && (
        <div className="flex flex-col gap-3">
          <Alert
            type={made.link.emailed ? "success" : "info"}
            showIcon
            message={made.link.emailed ? "The link was e-mailed to the agent. You can also copy it and send it yourself." : "Copy the link and send it to the agent from your own mailbox. It is shown only now."}
          />
          <label htmlFor="agent-password-link" className={LABEL_TEXT}>
            Link
          </label>
          <Input id="agent-password-link" readOnly value={made.link.url} onFocus={(e) => e.target.select()} />
          <p className={`${HINT} m-0`}>
            It works once, until {formatDateTime(made.link.expiresAt)}. The agent sets its own password there, which none of us sees. Send it to {made.email} only: whoever opens it first gets the account.
          </p>
        </div>
      )}
    </AppModal>
  );
}
