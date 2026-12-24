import { Alert, Button } from "antd";

/** Over a searched list whose jobs could not be looked for by their customs invoice's number: a number not found may still exist. */
export function CustomsInvoicesNotSearched({ show, onRetry }: { show: boolean; onRetry: () => void }) {
  if (!show) return null;
  return (
    <Alert
      type="warning"
      showIcon
      className="!mb-3"
      message="Customs invoice numbers could not be searched just now, so a shipment found only by one is missing here."
      action={
        <Button size="small" onClick={onRetry}>
          Search again
        </Button>
      }
    />
  );
}
