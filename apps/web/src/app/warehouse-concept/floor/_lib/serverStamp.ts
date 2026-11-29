// Where floor mode lets a container's close or gate-out be stamped - the stamps that need a connection
// and are checked against every house. Pure (tested in serverStamp.test.ts).

export const containerPageHref = (containerId: string) => `/warehouse-concept/containers/${containerId}`;

/**
 * On the phone for a warehouse hand, whose account opens floor mode only (lib/concepts warehouseHandPath) -
 * the link to the container page took them back to the floor, and the box could not be closed or gated
 * out (review of system-26). Anyone else is led to the container page, as before.
 */
export const serverStampOffer = (containerId: string, hand: boolean): { here: true } | { here: false; href: string } =>
  hand ? { here: true } : { here: false, href: containerPageHref(containerId) };

/**
 * While this box's writes wait on the phone, the close or gate-out is not sent: straight away it would reach the
 * server before them, and be checked without the houses stuffed or ticked meanwhile.
 */
export const serverStampWaits = (waiting: number): string =>
  `${waiting} write${waiting === 1 ? "" : "s"} of this container still wait${waiting === 1 ? "s" : ""} on the phone — they are sent first.`;
