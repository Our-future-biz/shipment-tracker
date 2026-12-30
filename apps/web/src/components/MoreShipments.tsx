import { Button } from "antd";
import { apiErrorMessage } from "@/lib/api";
import type { useShipmentPicker } from "@/hooks/useShipmentPicker";
import { HINT } from "@/styles/ui";

/** Under the shipments a linking window lists: that there are older ones, and the way to them. */
export function MoreShipments({ picker, listed = "The newest are listed." }: { picker: ReturnType<typeof useShipmentPicker>; listed?: string }) {
  if (!picker.hasMore && !picker.isError) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 px-3 py-2">
      <span className={HINT}>
        {picker.isError ? `Could not read the shipments again - ${apiErrorMessage(picker.error)}.` : `${listed} Search, or:`}
      </span>
      <Button size="small" loading={picker.isLoadingMore} onClick={picker.isError ? picker.retry : picker.loadMore}>
        {picker.isError ? "Retry" : "Show more"}
      </Button>
    </div>
  );
}
