import { Subscription } from "encore.dev/pubsub";
import { customerChanged } from "../../customers/topics";
import { coLoadingMatchNoticeService } from "../services/coLoadingMatchNotice.service";
import { partyLinksService } from "../services/partyLinks.service";
import { isRedelivery } from "../lib/delivery";

// A customer edited or deleted in the Customer Database: its shipments and master jobs show its
// name. Runs without a signed-in user; the name written is read from the Customer Database (the
// event's only once the customer is deleted).
export const shipmentsCustomerChanged = new Subscription(customerChanged, "shipments-customer-changed", {
  handler: async (event) => {
    await partyLinksService.customerChanged(event, { redelivered: isRedelivery() });
    // Saved by a screening that matched: its shipments in a Co-Loading box are told at once (Council Outlay 19, C6).
    await coLoadingMatchNoticeService.companyScreened(event.customerId, event.companyId);
  },
});
