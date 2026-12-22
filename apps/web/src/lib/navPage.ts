/** The gates of a menu page the server answers for (useSalesPermissions); `roles` is the menu's own. */
export interface GatedPage {
  managersOnly?: boolean;
  jobProfitOnly?: boolean;
}

/** Whether the menu, the section's tiles and the main search list the page. */
export const navPageShown = (page: GatedPage, may: { canManageSales: boolean; seesJobProfit: boolean }): boolean =>
  (!page.managersOnly || may.canManageSales) && (!page.jobProfitOnly || may.seesJobProfit);
