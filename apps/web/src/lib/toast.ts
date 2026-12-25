"use client";

import { useMemo, type ReactNode } from "react";
import { App } from "antd";
import type { ArgsProps, JointContent, MessageInstance } from "antd/es/message/interface";
import { createStayingMessages } from "@/lib/stayingMessages";

/** Shows an error or a warning. Nothing is handed back: see untilClicked. */
export type ShowMessage = (content: JointContent) => void;

/** antd's message API with errors and warnings that stay until clicked (useMessages). */
export type Messages = Omit<MessageInstance, "error" | "warning"> & { error: ShowMessage; warning: ShowMessage };

// This many errors and warnings are on screen at once; the older ones wait (lib/stayingMessages).
const STAYING_ON_SCREEN = 5;
const WAITING_KEY = "staying-messages-waiting";

type Staying = ReturnType<typeof createStayingMessages<ArgsProps & { type: "error" | "warning" }>>;

// One for each antd message API (the app has one), shared by every component that shows messages.
const stayingOf = new WeakMap<MessageInstance, Staying>();

function stayingMessages(message: MessageInstance): Staying {
  const known = stayingOf.get(message);
  if (known) return known;
  const staying: Staying = createStayingMessages({
    limit: STAYING_ON_SCREEN,
    show: (key, args) => {
      void message.open({
        ...args,
        key,
        duration: 0,
        style: { cursor: "pointer", ...args.style },
        onClick: (event) => {
          args.onClick?.(event);
          staying.remove(key);
        },
      });
    },
    hide: (key) => message.destroy(key),
    onWaiting: (count) => {
      if (!count) return message.destroy(WAITING_KEY);
      const content = `${count} earlier message${count === 1 ? " is" : "s are"} waiting. Click one away to see the next.`;
      void message.open({ key: WAITING_KEY, type: "info", content, duration: 0 });
    },
  });
  stayingOf.set(message, staying);
  return staying;
}

// An error or a warning stays on screen until the user clicks it, so nobody misses one. The same
// text shown again is the same box, so a failure that repeats doesn't pile up. Nothing is returned:
// antd's result is a promise of the box closing, and one that waits for a click would hold whatever
// awaits it - a confirm dialog whose onOk ends in `.catch(() => toast.error(…))` would spin until then.
function untilClicked(message: MessageInstance, type: "error" | "warning"): ShowMessage {
  return (content: JointContent) => {
    const args: ArgsProps =
      content !== null && typeof content === "object" && "content" in content ? (content as ArgsProps) : { content };
    const key = String(args.key ?? `${type}:${String(args.content)}`);
    stayingMessages(message).add(key, { ...args, type });
  };
}

// Takes a message away, also one that waits off the screen: it must not come back later.
const destroyMessage =
  (message: MessageInstance): MessageInstance["destroy"] =>
  (key) => {
    if (key === undefined) stayingMessages(message).clear();
    else stayingMessages(message).remove(String(key));
    message.destroy(key);
  };

/** antd's message API from the App context, its errors and warnings staying until clicked. */
export function useMessages(): Messages {
  const { message } = App.useApp();
  return useMemo(
    () => ({ ...message, error: untilClicked(message, "error"), warning: untilClicked(message, "warning"), destroy: destroyMessage(message) }),
    [message],
  );
}

// Hook-based toast that works with antd's App context (no static function warnings)
export function useToast() {
  const { notification } = App.useApp();
  const message = useMessages();

  // Each returns nothing, so a promise chain ending in a toast settles at once (see untilClicked).
  // The same object from render to render (while antd's APIs are the same), so an effect or a
  // callback that names the toast among its dependencies does not run again on every render.
  return useMemo(() => ({
    success: (content: string): void => {
      void message.success(content);
    },
    error: (content: string): void => message.error(content),
    warning: (content: string): void => message.warning(content),
    info: (content: string): void => {
      void message.info(content);
    },

    notify: ({
      title,
      description,
      type = "info",
      key = `${type}:${title}:${String(description)}`,
      placement = "topRight",
      onOpen,
    }: {
      title: string;
      /** Plain text, or anything else together with a `key`. */
      description: ReactNode;
      type?: "success" | "info" | "warning" | "error";
      /** Which pop-up it is: the same key again is the same one. Its text, unless given. */
      key?: string;
      placement?: "topRight" | "bottomRight";
      /** What a click opens; the pop-up then closes, unless this answers false (the user stayed where they are). */
      onOpen?: () => boolean;
    }) => {
      const stays = type === "warning" || type === "error";
      const handleClick = () => {
        if (onOpen?.() !== false) notification.destroy(key);
      };
      notification[type]({
        key,
        message: title,
        description,
        placement,
        duration: stays ? 0 : 8,
        ...(stays || onOpen ? { style: { cursor: "pointer" }, onClick: handleClick } : {}),
      });
    },

    /** Takes a pop-up away; one that is not shown is no matter. */
    dismiss: (key: string): void => notification.destroy(key),
  }), [message, notification]);
}
