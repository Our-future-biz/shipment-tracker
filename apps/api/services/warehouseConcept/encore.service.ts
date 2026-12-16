import { APIError, middleware } from "encore.dev/api";
import { Service } from "encore.dev/service";
import { getAuthData } from "~encore/auth";
import { warehouseFloorRefusal } from "../../lib/warehouseFloor";
import { answerFor } from "./services/readerView";

// Most of Warehouse Concept's endpoints ask only for a login: any signed-in user of the company could
// stamp a gate record - which writes Warehouse Received / Released onto the live shipment - tick a
// release line, or send a supplier e-mail (Owl Council 2, C2 / T1).
//
// One guard for every endpoint the web can call (expose: true), asked before the endpoint's own
// role check, so an endpoint added later is covered too. The endpoints other services call for
// their own users (expose: false: Shipments' follow and facts, Trucking's expected arrivals, the
// crons) are not held to it: they are not reachable from outside, and a manager's Shipments →
// Managers page reads through them.
//
// Who goes through: every signed-in company role (and a superadmin). Each endpoint keeps the roles
// it names. A warehouse account goes only to the floor endpoints (lib/warehouseFloor).
export default new Service("warehouseConcept", {
  middlewares: [
    middleware({ target: { expose: true } }, async (req, next) => {
      const auth = getAuthData();
      if (!auth) throw APIError.permissionDenied("Sign in to use Warehouse");
      // A warehouse account (the hand's phone) reaches only what floor mode calls, never the money
      // lines, the registers or the supplier e-mails (Test Council S4-Q1; lib/warehouseFloor). Asked
      // only for that role: every other role goes on exactly as before.
      const meta = req.requestMeta;
      const floorRefusal = warehouseFloorRefusal(auth?.role, meta?.type === "api-call" ? meta.api.endpoint : undefined);
      if (floorRefusal) throw APIError.permissionDenied(floorRefusal);
      const resp = await next(req);
      // Every gate record in the answer as its reader reads it (services/readerView): who asked a two-person
      // override, and - for a warehouse account - no money.
      if (auth) resp.payload = answerFor(resp.payload, { userId: auth.userID, role: auth.role });
      return resp;
    }),
  ],
});
