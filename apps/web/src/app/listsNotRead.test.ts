import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// A list that could not be read says so, with Retry, instead of "nothing here".
const LISTS: Record<string, string[]> = {
  "warehouse/_components/tabs/ContainersTab.tsx": ["the containers"],
  "warehouse/_components/tabs/DockYardTab.tsx": ["the dock slots", "the containers", "the roster", "the equipment"],
  "warehouse/_components/tabs/StockTab.tsx": ["the stock", "the zones", "the movements", "the bonded entries"],
  "warehouse/_components/tabs/ReportsTab.tsx": ["the claims", "the saved reports"],
  "warehouse/_components/ShipmentImportPicker.tsx": ["the shipments", "the master jobs"],
  "warehouse/floor/_components/FloorHome.tsx": ["the positions"],
  "trucking/_components/TruckingHauliersTab.tsx": ["the hauliers"],
  "trucking/_components/TruckingTariffsTab.tsx": ["the tariffs"],
  "trucking/consignments/_components/ConsignmentDocumentsTab.tsx": ["the documents"],
  "settings/_components/DepartmentsManager.tsx": ["the departments"],
  "settings/_components/BranchesManager.tsx": ["the branches", "the countries", "the cities"],
  "settings/_components/CountriesManager.tsx": ["the countries"],
  "dashboard/_components/DashboardView.tsx": ["the notices"],
};

describe("lists that could not be read", () => {
  it.each(Object.entries(LISTS))("%s", (file, whats) => {
    const source = readFileSync(join(__dirname, file), "utf8");
    for (const what of whats) expect(source).toContain(`<LoadFailed what="${what}"`);
  });
});
