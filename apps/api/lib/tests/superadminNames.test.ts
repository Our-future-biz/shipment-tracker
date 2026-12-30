import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("~encore/clients", () => ({ auth: { userLookup: vi.fn() } }));

import { auth } from "~encore/clients";
import { APP_AUTHOR_NAME, withSuperadminNames } from "../superadminNames";

const COMPANY = new Map([["u-jan", "Jan Novák"]]);
const lookup = vi.mocked(auth.userLookup);

beforeEach(() => {
  lookup.mockReset();
});

describe("withSuperadminNames", () => {
  it("asks nothing while the company's list names everybody", async () => {
    await expect(withSuperadminNames(COMPANY, ["u-jan", null, undefined, ""])).resolves.toEqual(COMPANY);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("adds a superadmin who worked as this company, asked once", async () => {
    lookup.mockResolvedValue({ users: [{ id: "u-sup", name: "Lucie Správcová", email: "l@x.cz", role: "superadmin" }] } as never);
    const names = await withSuperadminNames(COMPANY, ["u-sup", "u-jan", "u-sup"]);
    expect(names.get("u-sup")).toBe("Lucie Správcová");
    expect(names.get("u-jan")).toBe("Jan Novák");
    expect(lookup).toHaveBeenCalledExactlyOnceWith({ ids: ["u-sup"], orSuperadmin: true, withDeactivated: true });
  });

  it("leaves the service identity to the words its lists have for it", async () => {
    lookup.mockResolvedValue({ users: [{ id: "u-sys", name: "Trucking (system)", email: "trucking-system+c1@system.invalid", role: "user" }] } as never);
    expect((await withSuperadminNames(COMPANY, ["u-sys"])).has("u-sys")).toBe(false);
  });

  it("adds a colleague whose account was deactivated since (MJ31-2764)", async () => {
    lookup.mockResolvedValue({ users: [{ id: "u-left", name: "Petr Odešel", email: "petr@x.cz", role: "user" }] } as never);
    expect((await withSuperadminNames(COMPANY, ["u-left"])).get("u-left")).toBe("Petr Odešel");
  });

  it("names only the service identity as the app where the caller says so (CO31-3222)", async () => {
    lookup.mockResolvedValue({
      users: [
        { id: "u-sys", name: "Trucking (system)", email: "trucking-system+c1@system.invalid", role: "user" },
        { id: "u-other", name: "Petr", email: "petr@x.cz", role: "user" },
      ],
    } as never);
    const names = await withSuperadminNames(COMPANY, ["u-sys", "u-other"], APP_AUTHOR_NAME);
    expect(names.get("u-sys")).toBe("Shipment Tracker");
    expect(names.get("u-other")).toBe("Petr");
  });

  it("asks for no more than one look-up takes at a time", async () => {
    lookup.mockResolvedValue({ users: [] } as never);
    await withSuperadminNames(COMPANY, Array.from({ length: 201 }, (_, i) => `u-${i}`));
    expect(lookup.mock.calls.map(([req]) => req.ids.length)).toEqual([200, 1]);
  });

  it("keeps the company's names when the look-up fails", async () => {
    lookup.mockRejectedValue(new Error("auth is unreachable"));
    await expect(withSuperadminNames(COMPANY, ["u-sup"])).resolves.toEqual(COMPANY);
  });
});
