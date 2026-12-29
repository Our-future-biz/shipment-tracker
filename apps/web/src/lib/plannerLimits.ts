// The weight the Loading Planner loads a 40' flat rack to, below what the rack carries by the book. Two features go by
// it - the planner loads to it, and Co-Loading's Box utilization, which counts by the book's limit, warns above it
// (owner's decision, 29 Dec 2026: keep both limits) - so it is kept here, once.

/** Cargo per 40' flat rack, in kg. */
export const PLANNER_FLAT_RACK_KG = 33500;

const LIMITED = ["40' FR", "40' HFR"];

/** The planner's own limit for this container type, in kg per container; null where it loads by the book. */
export const plannerLimitKg = (containerType: string): number | null => (LIMITED.includes(containerType.trim()) ? PLANNER_FLAT_RACK_KG : null);
