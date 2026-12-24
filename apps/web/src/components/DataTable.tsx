"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Select, Pagination } from "antd";
import { Table } from "@/components/Table";
import type { TableProps } from "antd";
import type { SorterResult } from "antd/es/table/interface";
import { DraggableHeaderCell } from "@/components/DraggableHeaderCell";
import { useAuth } from "@/lib/auth/AuthContext";
import { CARD } from "@/styles/ui";
import { resizableColumns, useColumnWidths } from "@/hooks/useColumnWidths";
import { chosenSort, columnKeyOf, compareOf, leftView, orderedBy, rememberView, withSortOrder, type SortChoice } from "@/lib/tableSort";

// The page size a table starts with, and the ones it offers.
export const DEFAULT_PAGE_SIZE = 50;
export const PAGE_SIZE_OPTIONS = [DEFAULT_PAGE_SIZE, 100, 150, 200];

// A list the server pages: `dataSource` is the one page it returned, `total` the number of rows
// the list holds in all - undefined while the server has not said, and then no count is shown -
// and the page and its size are kept by whoever asks for the pages. `onChange` is told which page
// of which size to show next.
interface ServerPaging {
  total: number | undefined;
  page: number;
  pageSize: number;
  onChange: (page: number, pageSize: number) => void;
}

type DataTableProps<T> = TableProps<T> & {
  // Change this whenever the result set changes (e.g. the search string) to
  // reset back to the first page.
  resetKey?: unknown;
  // Without it the table pages the rows it is given by itself. No `dataSource` then means that
  // the rows are not known - still on their way, or their request failed - and no count is shown.
  server?: ServerPaging;
  // Set, the user can drag each titled column's width, kept per user in this browser under this
  // key. For a table as wide as its content (scroll x "max-content").
  resizeKey?: string;
  // Set, the page, the rows per page and the sort are kept under this key until the app is loaded
  // again, so a list left for one of its rows comes back as it was. With another `resetKey` than it
  // was left with, it starts from the first page.
  rememberKey?: string;
};

interface DataTableFooterProps {
  page: number;
  pageSize: number;
  // How many rows the list holds in all.
  total: number;
  // False when nobody counted the rows: no "1-50 of N entries" is shown then.
  counted?: boolean;
  // Told which page of which size to show next. Another size starts again from the first page.
  onChange: (page: number, pageSize: number) => void;
  // The bar's spacing and border, which differ with what it stands in.
  className: string;
}

// The bar under a table: the rows-per-page selector on the left and the pages on the right.
// DataTable ends with it; a table that stands inside a card of its own puts it under itself.
export function DataTableFooter({ page, pageSize, total, counted = true, onChange, className }: DataTableFooterProps) {
  return (
    <div className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-2 ${className}`}>
      <div className="flex items-center gap-2 text-[13px] text-slate-500">
        <span>Rows per page</span>
        <Select
          value={pageSize}
          onChange={(size) => onChange(1, size)}
          options={PAGE_SIZE_OPTIONS.map((n) => ({ value: n, label: String(n) }))}
          className="w-20"
          size="small"
        />
      </div>
      <Pagination
        size="small"
        // On a phone the count and the page numbers take a line each instead of lying over each other.
        className="flex-wrap gap-y-1 max-w-full"
        current={page}
        pageSize={pageSize}
        total={total}
        showSizeChanger={false}
        onChange={(nextPage) => onChange(nextPage, pageSize)}
        // A count nobody counted is not shown: "0 of 0" under a list that failed to load would state one.
        showTotal={(t, range) => (counted ? `${range[0]}-${range[1]} of ${t} entries` : "")}
      />
    </div>
  );
}

// Shared table style used across the app: rounded card, compact rows, and a
// bottom bar with the rows-per-page selector on the left and pagination on the
// right — matching the shipments table.
export function DataTable<T extends object>({ dataSource, resetKey, server, onChange, resizeKey, rememberKey, columns, components, ...tableProps }: DataTableProps<T>) {
  const { user } = useAuth();
  const { widthOf, resizeProps } = useColumnWidths(user?.id, resizeKey);
  const sizedColumns = useMemo(
    () => (resizeKey && columns ? resizableColumns(columns, { widthOf, resizeProps }) : columns),
    [resizeKey, columns, widthOf, resizeProps],
  );
  // The resize handle lives in DraggableHeaderCell; a page that has its own header cell keeps it.
  const sizedComponents = resizeKey && !components?.header?.cell ? { ...components, header: { ...components?.header, cell: DraggableHeaderCell } } : components;
  // As the list was left, read once.
  const [left] = useState(() => leftView(rememberKey, resetKey));
  const [ownPageSize, setOwnPageSize] = useState(left?.pageSize ?? DEFAULT_PAGE_SIZE);
  const [ownPage, setOwnPage] = useState(left?.page ?? 1);
  // The column sort the user chose, applied here to ALL the rows before they are cut into pages:
  // antd alone would sort only the page it is shown.
  const [sort, setSort] = useState<SortChoice<T> | null>(left?.sort ? { ...left.sort, compare: null } : null);

  const serverPaged = server !== undefined;
  const pageSize = server?.pageSize ?? ownPageSize;
  const total = server?.total ?? dataSource?.length ?? 0;
  // Whether anybody counted the rows: the server said how many there are, or the rows are all here.
  const counted = server ? server.total !== undefined : dataSource !== undefined;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(server?.page ?? ownPage, pageCount);
  // By a column no longer shown nothing is sorted: the order would have no arrow to say so.
  const shownSort = useMemo(() => (serverPaged ? null : chosenSort(sort, columns)), [serverPaged, sort, columns]);
  const paged = useMemo(() => {
    const rows = (dataSource ?? []) as readonly T[];
    // The server's page is shown as it came.
    if (serverPaged) return rows as T[];
    return orderedBy(rows, shownSort).slice((safePage - 1) * pageSize, safePage * pageSize) as T[];
  }, [dataSource, serverPaged, safePage, pageSize, shownSort]);

  const handleChange: TableProps<T>["onChange"] = (pagination, filters, sorter, extra) => {
    if (!serverPaged) {
      const chosen = (Array.isArray(sorter) ? sorter[0] : sorter) as SorterResult<T> | undefined;
      const compare = chosen?.order ? compareOf<T>(chosen.column?.sorter) : null;
      setSort(compare ? { key: columnKeyOf(chosen?.column), compare, descending: chosen?.order === "descend" } : null);
      // A new order starts again from the first page.
      setOwnPage(1);
    }
    onChange?.(pagination, filters, sorter, extra);
  };

  // Another result set starts from its first page - not the one a list came back with.
  const listed = useRef(resetKey);
  useEffect(() => {
    if (Object.is(listed.current, resetKey)) return;
    listed.current = resetKey;
    setOwnPage(1);
  }, [resetKey]);

  useEffect(() => {
    if (!rememberKey) return;
    rememberView(rememberKey, resetKey, { page: ownPage, pageSize: ownPageSize, sort: sort?.key ? { key: sort.key, descending: sort.descending } : null });
  }, [rememberKey, resetKey, ownPage, ownPageSize, sort]);

  const shownColumns = useMemo(
    () => (serverPaged || !sizedColumns ? sizedColumns : withSortOrder(sizedColumns, shownSort)),
    [serverPaged, sizedColumns, shownSort],
  );

  return (
    <div className={`data-table ${CARD} overflow-clip`}>
      <Table<T>
        {...tableProps}
        columns={shownColumns}
        components={sizedComponents}
        onChange={handleChange}
        size="small"
        dataSource={paged}
        pagination={false}
      />
      <DataTableFooter
        className="px-4 py-3 border-t border-slate-100"
        page={safePage}
        pageSize={pageSize}
        total={total}
        counted={counted}
        onChange={
          server
            ? server.onChange
            : (nextPage, nextPageSize) => {
                setOwnPage(nextPage);
                setOwnPageSize(nextPageSize);
              }
        }
      />
    </div>
  );
}
