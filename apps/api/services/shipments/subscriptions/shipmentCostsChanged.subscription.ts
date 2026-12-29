import { Subscription } from "encore.dev/pubsub";
import { shipmentCostsChanged } from "../../invoicing/topics";
import { costHistoryService } from "../services/costHistory.service";

// A cost line added, changed or deleted on Costs Breakdown (Invoicing): a line of the shipment's History each.
export const shipmentsShipmentCostsChanged = new Subscription(shipmentCostsChanged, "shipments-shipment-costs-changed", {
  handler: async (event) => {
    await costHistoryService.costsChanged(event);
  },
});
