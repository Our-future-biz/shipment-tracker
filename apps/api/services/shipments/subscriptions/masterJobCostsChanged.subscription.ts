import { Subscription } from "encore.dev/pubsub";
import { masterJobCostsChanged } from "../../invoicing/topics";
import { masterJobHistoryService } from "../services/masterJobHistory.service";

// A cost line added, changed or deleted on a master job, or its split processed (Invoicing): a line of its history each.
export const shipmentsMasterJobCostsChanged = new Subscription(masterJobCostsChanged, "shipments-master-job-costs-changed", {
  handler: async (event) => {
    await masterJobHistoryService.costsChanged(event);
  },
});
