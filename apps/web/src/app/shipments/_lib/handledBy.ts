/** Whether this edit leaves a shipment that has a Handled By without one: asked about before it is saved. */
export const emptiesHandledBy = (fieldKey: string, value: string, before: string | null | undefined): boolean =>
  fieldKey === "personInCharge" && !value.trim() && !!before?.trim();

/** What emptying Handled By does to who may change the shipment (lib/shipmentEditRule). `cover`: its Holiday Cover by name, "" for none. */
export const emptiedHandledByText = (cover: string): string =>
  cover
    ? `Nobody will be named as handling it. Only its Holiday Cover (${cover}) and managers can then change its details.`
    : "Nobody will be named as handling it, and it has no Holiday Cover: any user can then change its details.";
