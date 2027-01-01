"use client";

import { App, Button } from "antd";
import { LockSimpleIcon, LockSimpleOpenIcon } from "@phosphor-icons/react";
import { useCoLoadingSailings, useCoLoadingServiceClosing, type CoLoadingService } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { HEADING, HINT } from "@/styles/ui";
import { closingWarning } from "../_lib/attention";

// Closing a service, or opening it again: the last section of its Settings. Managers and higher.
export function CloseServiceSection({ service }: { service: CoLoadingService }) {
  const { sailings, isLoading: sailingsLoading, isError: sailingsFailed } = useCoLoadingSailings(service.id);
  const { close, reopen } = useCoLoadingServiceClosing();
  const { modal } = App.useApp();
  const message = useMessages();

  const onClose = () => {
    // The work under way that closing hides: said, not refused - only what the agent sent and waits is, by the server.
    const warning =
      sailingsLoading || sailingsFailed
        ? 'Its sailings are not read, so check them first: while the service is closed, those still to come or on the water disappear from "Sailings to come" for everyone, managers too.'
        : closingWarning(sailings, service.direction, service.agentWaiting);
    modal.confirm({
      title: `Close "${service.name}"?`,
      content: (
        <div className="flex flex-col gap-2">
          <p className="m-0">Users will no longer see its tile, and nothing new can be put in it until it is reopened. It stays in the app, and managers can reopen it here at any time.</p>
          {warning && <p className="m-0 text-amber-700">{warning}</p>}
        </div>
      ),
      okText: "Close service",
      okButtonProps: { danger: true },
      cancelText: "Keep it open",
      onOk: async () => {
        try {
          await close.mutateAsync(service.id);
          message.success(`Service "${service.name}" closed`);
        } catch (err) {
          message.error(apiErrorMessage(err));
        }
      },
    });
  };

  const onReopen = async () => {
    try {
      await reopen.mutateAsync(service.id);
      message.success(`Service "${service.name}" reopened`);
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };

  return (
    <section aria-label={service.closedAt ? "Reopen service" : "Close service"} className="flex min-w-0 flex-col items-start gap-4">
      <h3 className={`${HEADING} m-0`}>{service.closedAt ? "Reopen service" : "Close service"}</h3>
      <p className={`${HINT} m-0`}>
        {service.closedAt
          ? "Users see its tile again, and sailings and shipments can be put in it."
          : "For a lane you no longer run. Users no longer see its tile and nothing new can be put in it. Nothing is deleted, and you can reopen it here at any time."}
      </p>
      {service.closedAt ? (
        <Button onClick={() => void onReopen()} loading={reopen.isPending} icon={<LockSimpleOpenIcon size={16} aria-hidden />}>
          Reopen service
        </Button>
      ) : (
        <Button danger onClick={onClose} loading={close.isPending} icon={<LockSimpleIcon size={16} aria-hidden />}>
          Close service
        </Button>
      )}
    </section>
  );
}
