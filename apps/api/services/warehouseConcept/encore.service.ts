import { APIError, middleware } from "encore.dev/api";
import { Service } from "encore.dev/service";
import { getAuthData } from "~encore/auth";
import { conceptCallRefusal } from "../../lib/rbac";

// Warehouse Concept is a prototype shown to superadmins only (lib/rbac seesConcepts). The menu hid
// it from everybody else, but most of its endpoints asked only for a login: any signed-in user of
// the company could stamp a gate record - which writes Warehouse Received / Released onto the live
// shipment - tick a release line, or send a supplier e-mail (Owl Council 2, C2 / T1).
//
// One guard for every endpoint the web can call (expose: true), asked before the endpoint's own
// role check, so an endpoint added later is covered too. The endpoints other services call for
// their own users (expose: false: Shipments' follow and facts, Trucking's expected arrivals, the
// crons) are not held to it: they are not reachable from outside, and a manager's Shipments →
// Managers page reads through them.
//
// When the module opens to a company, the rule to change is seesConcepts; each endpoint keeps the
// roles it names.
export default new Service("warehouseConcept", {
  middlewares: [
    middleware({ target: { expose: true } }, async (req, next) => {
      const refusal = conceptCallRefusal(getAuthData()?.role);
      if (refusal) throw APIError.permissionDenied(refusal);
      return next(req);
    }),
  ],
});
