// Addresses into Warehouse and into a job's Warehouse tab, for every feature that links there
// (Shipments, Trucking, Warehouse itself). Pure.

/** Address of a shipment's warehouse part: Warehouse → Remeasurement / Release, with it open. */
export const remeasurementHref = (shipmentId: string) => `/warehouse-concept?tab=remeasurement&shipment=${encodeURIComponent(shipmentId)}`;

/** Address of a warehouse position's Remeasurement / Release (linked to a shipment or stand-alone). */
export const positionRemeasurementHref = (taskId: string) => `/warehouse-concept?tab=remeasurement&position=${encodeURIComponent(taskId)}`;

/**
 * Where the job's cargo is released from the warehouse - its Remeasurement / Release, where the release
 * checks are shown - for "Ask a manager to release" beside Warehouse Released.
 */
export const warehouseReleaseHref = (shipmentId: string) => remeasurementHref(shipmentId);

/** The job page tab that holds the pick-up of a linked shipment, opened on its Pick-up (mock council S10-5). */
export const pickupHref = (shipmentId: string) => `/shipments/${shipmentId}?tab=warehouse&sub=pickup`;
