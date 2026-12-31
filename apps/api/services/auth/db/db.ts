import { SQLDatabase } from "encore.dev/storage/sqldb";
import { drizzle } from "drizzle-orm/node-postgres";
import { servicePool } from "../../../lib/db/pool";
import * as companySchema from "../schemas/company.schema";
import * as userSchema from "../schemas/user.schema";
import * as columnTemplateSchema from "../schemas/columnTemplate.schema";
import * as orgUnitSchema from "../schemas/orgUnit.schema";
import * as announcementSchema from "../schemas/announcement.schema";
import * as locationSchema from "../schemas/location.schema";
import * as loginThrottleSchema from "../schemas/loginThrottle.schema";
import * as locationPickSchema from "../schemas/locationPick.schema";
import * as agentAccessSchema from "../schemas/agentAccess.schema";
import * as userAbsenceSchema from "../schemas/userAbsence.schema";

export const DB = new SQLDatabase("auth", {
  migrations: { path: "migrations", source: "drizzle" },
});

const pool = servicePool(DB.connectionString);

export const db = drizzle(pool, { schema: { ...companySchema, ...userSchema, ...columnTemplateSchema, ...orgUnitSchema, ...announcementSchema, ...locationSchema, ...loginThrottleSchema, ...locationPickSchema, ...userAbsenceSchema, ...agentAccessSchema } });
