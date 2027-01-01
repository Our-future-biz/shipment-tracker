// The bell about Co-Loading's boxes (Council Outlay 19, K5), in words. Pure, so it is tested without React.

/** The bell's line of the sailings with a red mark (K5): where it leads - the one sailing, or the board with only those, of the services it counted: a manager's all, whatever "My services" was left at. */
export const toLookAtHref = (look: { count: number; sailings: readonly { sailingId: string; serviceId: string }[] }, manager: boolean): string => {
  const only = look.count === 1 ? look.sailings[0] : undefined;
  return only ? `/co-loading/${only.serviceId}/sailings/${only.sailingId}` : `/co-loading?view=sailings&show=red&mine=${manager ? "0" : "1"}`;
};
/** "2 sailings need a look". */
export const toLookAtWords = (count: number): string => (count === 1 ? "1 sailing needs a look" : `${count} sailings need a look`);
