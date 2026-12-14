// Table conventions shared by every list of the customer section.

// What an empty cell or an unknown KPI shows: the app's, shared with Sales.
export { EMPTY_CELL } from "@/components/EmptyCell";

// The page size is fixed, so the size changer antd adds above 50 rows would be a dead control.
export const TABLE_PAGINATION = { pageSize: 15, hideOnSinglePage: true, size: "small", showSizeChanger: false } as const;

/**
 * The page to show for a list of `rowCount` rows: the one asked for, or the last page when the list
 * got shorter under it (a row deleted, say). antd shows the last page by itself then, but a page kept
 * in state past the end gave the screen no rows to ask figures for (CDB#11).
 */
export const pageInRange = (page: number, rowCount: number, pageSize: number = TABLE_PAGINATION.pageSize): number =>
  Math.max(1, Math.min(page, Math.ceil(rowCount / pageSize)));
