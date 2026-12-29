/** Whether this edit leaves a job that has a Handled By without one: asked about before it is saved. */
export const emptiesHandledBy = (fieldKey: string, value: string, before: string | null | undefined): boolean =>
  fieldKey === "personInCharge" && !value.trim() && !!before?.trim();

/**
 * What emptying Handled By does to who may change the job (lib/shipmentEditRule). `cover`: its Holiday Cover by name, "" for none.
 * `what` its people alone may change: a shipment's details; of a master job, only its two people.
 */
export const emptiedHandledByText = (cover: string, what = "its details"): string =>
  cover
    ? `Nobody will be named as handling it. Only its Holiday Cover (${cover}) and managers can then change ${what}.`
    : `Nobody will be named as handling it, and it has no Holiday Cover: any user can then change ${what}.`;
