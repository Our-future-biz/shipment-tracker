// antd keeps a table's column titles in a box of their own, which follows the rows as they scroll sideways but not the
// other way round: Tab to a title out of view scrolled the titles alone, and they stood over other columns' values.

/** While on, the rows of an antd table scroll sideways to the title the focus is on. Answers what turns it off. */
export function rowsFollowFocusedTitle(): () => void {
  const onFocus = (e: FocusEvent) => {
    const titles = e.target instanceof Element ? e.target.closest(".ant-table-header") : null;
    const rows = titles?.parentElement?.querySelector(":scope > .ant-table-body");
    // The browser scrolls to what it focused around this event: read once it has.
    if (titles && rows) requestAnimationFrame(() => (rows.scrollLeft = titles.scrollLeft));
  };
  document.addEventListener("focusin", onFocus);
  return () => document.removeEventListener("focusin", onFocus);
}
