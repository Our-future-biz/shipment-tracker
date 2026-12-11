"use client";

import { useCallback, type MouseEvent, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";

// Floor mode moves between its screens without the server (WC-0732 / WC-0794): a Next navigation fetches
// the next route from the server, so on a phone with no signal it showed the browser's offline page.
// Inside floor mode the address is changed with the browser's own history (Next keeps usePathname and
// useSearchParams in step with it, and Back / Forward restore it without a request), and the floor layout
// shows the screen the address names (floorRoute). Data already loaded stays in the query cache, and
// writes wait in the queue as before. Leaving floor mode (the desk's pages) is a normal navigation.

export const FLOOR_BASE = "/warehouse-concept/floor";

export type FloorRoute = { screen: "home" } | { screen: "count" } | { screen: "position"; id: string } | { screen: "container"; id: string };

/** The floor screen an address names; null outside floor mode. */
export function floorRoute(pathname: string): FloorRoute | null {
  const path = pathname.replace(/\/+$/, "");
  if (path === FLOOR_BASE) return { screen: "home" };
  if (!path.startsWith(`${FLOOR_BASE}/`)) return null;
  const parts = path.slice(FLOOR_BASE.length + 1).split("/").map(decodeURIComponent);
  if (parts.length === 1 && parts[0] === "count") return { screen: "count" };
  if (parts.length === 1 && parts[0] && parts[0] !== "container") return { screen: "position", id: parts[0] };
  if (parts.length === 2 && parts[0] === "container" && parts[1]) return { screen: "container", id: parts[1] };
  return null;
}

/** Goes to another floor screen in the browser (no server request); any other address is left to the caller. */
export function floorGo(href: string, { replace = false }: { replace?: boolean } = {}) {
  const url = new URL(href, window.location.href);
  if (replace) window.history.replaceState(null, "", url.pathname + url.search);
  else window.history.pushState(null, "", url.pathname + url.search);
  window.scrollTo(0, 0);
}

/** A link between floor screens: a real link (new tab, long press), a plain tap stays in the browser. */
export function FloorLink({ href, className, children, ...rest }: { href: string; className?: string; children: ReactNode; "aria-label"?: string; title?: string }) {
  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    floorGo(href);
  };
  return (
    <a href={href} className={className} onClick={handleClick} {...rest}>
      {children}
    </a>
  );
}

/** useUrlParam for floor screens: the value kept in the address (?key=value), changed without the server. */
export function useFloorParam<K extends string>(key: string, allowed: readonly K[], fallback: K): [K, (value: K) => void] {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const raw = searchParams.get(key);
  const value = raw && (allowed as readonly string[]).includes(raw) ? (raw as K) : fallback;
  const set = useCallback(
    (next: K) => {
      const params = new URLSearchParams(searchParams.toString());
      if (next === fallback) params.delete(key);
      else params.set(key, next);
      const qs = params.toString();
      window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
    },
    [pathname, searchParams, key, fallback],
  );
  return [value, set];
}
