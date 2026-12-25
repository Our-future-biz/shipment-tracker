"use client";

import { createElement, useMemo, type ReactNode } from "react";
import { App } from "antd";
import type { ArgsProps, JointContent, MessageInstance, TypeOpen } from "antd/es/message/interface";
import { createStayingMessages } from "@/lib/stayingMessages";

/** Shows an error or a warning. Nothing is handed back: see untilClicked. */
export type ShowMessage = (content: JointContent) => void;

/** antd's message API with errors and warnings that stay until clicked (useMessages). */
export type Messages = Omit<MessageInstance, "error" | "warning"> & { error: ShowMessage; warning: ShowMessage };

// This many errors and warnings are on screen at once; the older ones wait (lib/stayingMessages).
const STAYING_ON_SCREEN = 5;
const WAITING_KEY = "staying-messages-waiting";

/** A message as a screen reader reads it out by itself: an error or a warning at once, any other when it has a pause. */
const announced = (content: ReactNode, urgent: boolean): ReactNode =>
  createElement("span", urgent ? { role: "alert" } : { role: "status", "aria-live": "polite" }, content);

const isArgs = (content: JointContent): content is ArgsProps => content !== null && typeof content === "object" && "content" in content;

/** One of antd's message calls, its message announced. */
const announcing =
  (open: TypeOpen): TypeOpen =>
  (content, ...rest) =>
    open(isArgs(content) ? { ...content, content: announced(content.content, false) } : announced(content, false), ...rest);

// Says that an error goes away with a click, and takes it away from the keyboard too: the click goes on to the
// message, which closes. -my-1: it makes the message no higher.
const closeMark = createElement(
  "button",
  { type: "button", "aria-label": "Close message", title: "Close", className: "ml-2 -my-1 cursor-pointer border-0 bg-transparent px-1 text-[16px] leading-6 text-slate-500 hover:text-slate-900" },
  "×",
);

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
        content: createElement("span", null, announced(args.content, true), closeMark),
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
      void message.open({ key: WAITING_KEY, type: "info", content: announced(content, false), duration: 0 });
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
    const args: ArgsProps = isArgs(content) ? content : { content };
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
    () => ({
      ...message,
      open: (args) => message.open({ ...args, content: announced(args.content, args.type === "error" || args.type === "warning") }),
      success: announcing(message.success),
      info: announcing(message.info),
      loading: announcing(message.loading),
      error: untilClicked(message, "error"),
      warning: untilClicked(message, "warning"),
      destroy: destroyMessage(message),
    }),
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
