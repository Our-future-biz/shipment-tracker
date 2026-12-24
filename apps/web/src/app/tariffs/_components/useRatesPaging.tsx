"use client";

import { useEffect, useRef, useState } from "react";
import type { TablePaginationConfig } from "antd";
import { LoadingOutlined } from "@ant-design/icons";
import { pageWithin, rangeText } from "../_lib/ratesPage";

interface RatesPagingOptions<R> {
  /** The version as the page has it */
  version: { rowCount: number };
  /** The page of rows as read; null while it loads or when it could not be read */
  result: R | null;
  isFetching: boolean;
  /** Whether a search or a filter is on */
  filtered: boolean;
  /** Whether the rows read are of this version's layout: their price columns and tables are ones it has */
  fits: (result: R) => boolean;
  /** Reads the version and its rows again */
  onReread: () => void;
  page: number;
  onPage: (page: number) => void;
  pageSize: number;
}

/**
 * The paging of a version's table of prices. A page past the last one goes back to the last (the file read
 * again may have fewer rows); a page that could not be read keeps the paging, so the others can be reached;
 * and rows of another reading of the file than the version shown (a manager read it again meanwhile) have
 * both read again.
 */
export function useRatesPaging<R extends { total: number }>({ version, result, isFetching, filtered, fits, onReread, page, onPage, pageSize }: RatesPagingOptions<R>): TablePaginationConfig {
  const [lastTotal, setLastTotal] = useState(0);
  if (result && result.total !== lastTotal) setLastTotal(result.total);

  const settled = result !== null && !isFetching;
  const within = settled ? pageWithin(page, result.total, pageSize) : page;
  if (within !== page) onPage(within);

  // Asked once per version as it is here: rows that still do not fit it do not ask for ever.
  const rereadFor = useRef<unknown>(null);
  const mismatch = settled && (!fits(result) || (!filtered && result.total !== version.rowCount));
  useEffect(() => {
    if (!mismatch || rereadFor.current === version) return;
    rereadFor.current = version;
    onReread();
  }, [mismatch, version, onReread]);

  return {
    current: page,
    pageSize,
    total: result?.total ?? lastTotal,
    showSizeChanger: false,
    // The table's own spinner is in its middle, out of sight from the paging of a long page.
    showTotal: (total, range) => (
      <>
        {isFetching && (
          <span role="status" className="mr-2 text-slate-500">
            <LoadingOutlined /> Loading…
          </span>
        )}
        {rangeText(total, range)}
      </>
    ),
    onChange: onPage,
  };
}
