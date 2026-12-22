// The browser's storage for a small convenience (how the menu was left): with the site's data blocked
// even reaching for localStorage throws, and a page must never stop working for that.

/** What is stored under a key; null for nothing, or when the browser keeps nothing. */
export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Stores a value; not kept when the storage is blocked or full. */
export function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered: it lasts while the page does.
  }
}
