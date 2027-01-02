import { compareJobNumbers } from "../../../lib/jobNumber";
import type { MasterJobCarrierPapers } from "../interfaces/interfaces";
import { boxUtilization } from "../lib/boxUtilization";
import { normalizeContainerNumber, projectCargo } from "../lib/cargoProjection";
import { isCancelledStatus } from "../lib/fieldDefaults";
import { cargoItemRepository } from "../repositories/cargoItem.repository";
import { coLoadingSailingRepository } from "../repositories/coLoadingSailing.repository";
import { masterJobPlannedContainerRepository } from "../repositories/masterJobPlannedContainer.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import { warehouseVgmOf } from "./coLoadingWarehouseFacts";
import { containerPartsOf } from "./containerParts";
import { masterJobService } from "./masterJob.service";

// What the shipping instruction, the VGM list and the cargo manifest of a master job are made from (Council Outlay 17,
// E2). The web makes the papers; nothing is sent from the app.
class MasterJobCarrierPapersService {
  async get(id: string, companyId: string): Promise<MasterJobCarrierPapers> {
    const { masterJob: mj, containers, shipments } = await masterJobService.get(id, companyId);
    const houses = (await shipmentRepository.findByMasterJobId(id, companyId)).sort((a, b) => compareJobNumbers(a.jobNumber, b.jobNumber));
    const ids = houses.map((h) => h.id);
    const [cargo, items, parts, vgm, behind, plan] = await Promise.all([
      coLoadingSailingRepository.cargoOfShipments(ids, companyId),
      cargoItemRepository.listByShipmentIds(ids, companyId),
      containerPartsOf(containers, companyId),
      warehouseVgmOf(id),
      coLoadingSailingRepository.leftBehindOf(id, companyId),
      masterJobPlannedContainerRepository.list(id, companyId),
    ]);
    // The figures a sailing's box counts a shipment by: the same manifest from either page.
    const { rows } = boxUtilization(
      "",
      null,
      houses.flatMap((h) => {
        const own = cargo.get(h.id);
        if (!own) return [];
        const { jobNumber, customer, status, outOfGauge, temperatureControlled } = h;
        // By what is declared, never what a handling agent measured: papers follow the shipment.
        return [{ ...own, accepted: null, id: h.id, jobNumber, customer, status, outOfGauge, temperatureControlled, cancelled: isCancelledStatus(status), odd: null, loadState: behind.has(h.id) ? "short_shipped" : null }];
      }),
      { planningPct: 100, inlandWeightKg: null, containers: 1 },
    );
    const packagesOf = new Map(shipments.map((s) => [s.id, s.packages]));
    return {
      masterJob: {
        mczNumber: mj.mczNumber,
        masterBolNumber: mj.masterBolNumber,
        masterBolType: mj.masterBolType,
        bookingNumber: mj.bookingNumber,
        shippingLine: mj.shippingLine,
        serviceName: mj.serviceName,
        tradeDirection: mj.tradeDirection,
        freightMode: mj.freightMode,
        incotermOrigin: mj.incotermOrigin,
        incotermDestination: mj.incotermDestination,
        shipper: mj.shipper,
        consignee: mj.consignee,
        vessel: mj.vessel,
        voyage: mj.voyage,
        pol: mj.pol,
        pod: mj.pod,
        hub: mj.hub,
        destination: mj.destination,
        estimatedDeparture: mj.estimatedDeparture,
        closingDate: mj.closingDate,
        vgmClosing: mj.vgmClosing,
        vgmClosingTime: mj.vgmClosingTime,
        siClosing: mj.siClosing,
        siClosingTime: mj.siClosingTime,
      },
      containers: containers.map((c, i) => {
        const number = normalizeContainerNumber(c.containerNumber);
        // A number used twice: the container still here, else the last.
        const same = number ? vgm.boxes.filter((b) => normalizeContainerNumber(b.number) === number) : [];
        const box = same.find((b) => !b.gateOutAt) ?? same.at(-1);
        return {
          containerNumber: c.containerNumber,
          sealNumber: c.sealNumber,
          type: c.type,
          shipmentIds: [...c.shipmentIds],
          parts: parts[i] ?? [],
          vgm: box?.vgmSent ? { ...box.vgmSent, differs: box.sentDiffers, nowKg: box.nowKg } : null,
          plannedVgmKg: (number && plan.find((p) => p.containerNumber === number)?.vgmKg) || null,
        };
      }),
      shipments: houses.map((h) => {
        // As the shipment's own page shows them: from its Cargo Details, else as typed.
        const goods = projectCargo([], items.filter((i) => i.shipmentId === h.id), []);
        return {
          id: h.id,
          jobNumber: h.jobNumber,
          houseBolNumber: h.houseBolNumber,
          shipper: h.shipper,
          consignee: h.consignee,
          tradeDirection: h.tradeDirection,
          incotermOrigin: h.incotermOrigin,
          incotermDestination: h.incotermDestination,
          typeOfPackages: packagesOf.get(h.id) || h.typeOfPackages,
          cargoDescription: goods.cargoDescription || h.cargoDescription,
          hsCode: goods.hsCode || h.hsCode,
          deliveryAddress: h.deliveryAddress,
        };
      }),
      rows,
      warehouseRead: vgm.shown,
    };
  }
}

export const masterJobCarrierPapersService = new MasterJobCarrierPapersService();
