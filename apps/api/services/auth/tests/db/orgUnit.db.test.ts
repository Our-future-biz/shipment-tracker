import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

// The parts that only the database can show: a unit removed together with its people's assignment, and two
// changes at the same moment. Run with the Encore runtime:
//   AUTH_DB_TESTS=1 encore test services/auth/tests/db
describe.skipIf(!process.env.AUTH_DB_TESTS)("the org units in the database", () => {
  const setUp = async () => {
    const { db } = await import("../../db/db");
    const { companyTable } = await import("../../schemas/company.schema");
    const { userTable } = await import("../../schemas/user.schema");
    const { locationTable } = await import("../../schemas/location.schema");
    const { orgUnitService } = await import("../../services/orgUnit.service");
    const slug = `org-${randomUUID()}`;
    const [company] = await db.insert(companyTable).values({ name: slug, slug }).returning();
    const companyId = company!.id;
    const person = async (assigned: { departmentId?: string; branchId?: string }) => {
      const [user] = await db.insert(userTable).values({ companyId, email: `${randomUUID()}@test.local`, passwordHash: "x", ...assigned }).returning();
      const read = async () => (await db.select().from(userTable).where(eq(userTable.id, user!.id)))[0]!;
      return read;
    };
    const [city] = await db.select().from(locationTable).where(eq(locationTable.countryCode, "CZ")).limit(1);
    return { companyId, person, orgUnitService, cityId: city!.id };
  };

  it("removes a department or a branch and unassigns its people", async () => {
    const { companyId, person, orgUnitService, cityId } = await setUp();
    await orgUnitService.createCountry(companyId, { code: "CZ" });
    const department = await orgUnitService.createDepartment(companyId, { name: "Sea Import" });
    const branch = await orgUnitService.createBranch(companyId, { name: "Brno", countryCode: "CZ", locationId: cityId });
    const user = await person({ departmentId: department.id, branchId: branch.id });
    await orgUnitService.deleteDepartment(department.id, companyId);
    await orgUnitService.deleteBranch(branch.id, companyId);
    expect(await user()).toMatchObject({ departmentId: null, branchId: null });
  });

  it("keeps a department whose people could not be unassigned", async () => {
    const { companyId, person, orgUnitService } = await setUp();
    const { UserRepository } = await import("../../repositories/user.repository");
    const department = await orgUnitService.createDepartment(companyId, { name: "Sea Import" });
    const user = await person({ departmentId: department.id });
    const clear = vi.spyOn(UserRepository.prototype, "clearDepartment").mockRejectedValueOnce(new Error("lost the database"));
    await expect(orgUnitService.deleteDepartment(department.id, companyId)).rejects.toThrow("lost the database");
    expect(clear).toHaveBeenCalledTimes(1);
    clear.mockRestore();
    expect((await orgUnitService.listDepartments(companyId)).map((d) => d.id)).toEqual([department.id]);
    expect(await user()).toMatchObject({ departmentId: department.id });
  });

  it("never leaves a user in a department removed at the same moment", async () => {
    const { companyId, person, orgUnitService } = await setUp();
    const { authService } = await import("../../services/auth.service");
    const user = await person({});
    const { id } = await user();
    for (let i = 0; i < 10; i++) {
      const department = await orgUnitService.createDepartment(companyId, { name: `Department ${i}` });
      const [assigned, removed] = await Promise.allSettled([
        authService.updateUser(id, companyId, { userID: randomUUID(), role: "admin" }, { departmentId: department.id }),
        orgUnitService.deleteDepartment(department.id, companyId),
      ]);
      expect(removed.status).toBe("fulfilled");
      if (assigned.status === "rejected") expect(String(assigned.reason)).toContain("Unknown department");
      expect((await user()).departmentId).toBeNull();
    }
  });

  it("never leaves a branch in a country removed at the same moment", async () => {
    const { companyId, orgUnitService, cityId } = await setUp();
    for (let i = 0; i < 10; i++) {
      const country = await orgUnitService.createCountry(companyId, { code: "CZ" });
      await Promise.allSettled([
        orgUnitService.createBranch(companyId, { name: `Branch ${i}`, countryCode: "CZ", locationId: cityId }),
        orgUnitService.deleteCountry(country.id, companyId),
      ]);
      const [branches, countries] = await Promise.all([orgUnitService.listBranches(companyId), orgUnitService.listCountries(companyId)]);
      expect(branches.length).toBe(countries.length);
      for (const b of branches) await orgUnitService.deleteBranch(b.id, companyId);
      for (const c of countries) await orgUnitService.deleteCountry(c.id, companyId);
    }
  });
});
