// Every address the app shows, told by the app shell's CameFromTracker (lib/cameFrom). On its own, so that whoever
// listens does not load the app's menu with it.
const listeners = new Set<(href: string) => void>();
/** Tells `listener` every address shown from now on. */
export const onPageShown = (listener: (href: string) => void): void => {
  listeners.add(listener);
};
export const pageShown = (href: string): void => listeners.forEach((listener) => listener(href));
