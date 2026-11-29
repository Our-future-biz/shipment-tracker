import { APIError, middleware } from "encore.dev/api";
import { Service } from "encore.dev/service";
import { getAuthData } from "~encore/auth";
import { warehouseFloorRefusal } from "../../lib/warehouseFloor";
import { answerFor } from "./services/readerView";
import { warehouseConceptCallRefusal } from "./services/switchOver";
import { warehouseSwitchService } from "./services/warehouseSwitch.service";

// Warehouse Concept was a prototype shown to superadmins only. The menu hid it from everybody
// else, but most of its endpoints asked only for a login: any signed-in user of the company could
// stamp a gate record - which writes Warehouse Received / Released onto the live shipment - tick a
// release line, or send a supplier e-mail (Owl Council 2, C2 / T1).
//
// One guard for every endpoint the web can call (expose: true), asked before the endpoint's own
// role check, so an endpoint added later is covered too. The endpoints other services call for
// their own users (expose: false: Shipments' follow and facts, Trucking's expected arrivals, the
// crons) are not held to it: they are not reachable from outside, and a manager's Shipments →
// Managers page reads through them.
//
// Who goes through (services/switchOver, Owl Council 2, M6): a superadmin always; a company's own
// admins, managers and users once the company is switched to Warehouse Concept and its cut-over
// day has come (the company's switch, set by a superadmin). Each endpoint keeps the roles it names.
export default new Service("warehouseConcept", {
  middlewares: [
    middleware({ target: { expose: true } }, async (req, next) => {
      const auth = getAuthData();
      // A superadmin is not asked the switch (no read); anybody else only once their company is switched.
      const switched = !!auth && auth.role !== "superadmin" ? await warehouseSwitchService.switched(auth.companyID) : false;
      const refusal = warehouseConceptCallRefusal(auth?.role, switched);
      if (refusal) throw APIError.permissionDenied(refusal);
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
