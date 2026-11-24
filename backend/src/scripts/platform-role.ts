import "dotenv/config";
import { z } from "zod";
import { ConfigurationError, parseEnv } from "../config/env.js";
import { createDatabase } from "../database/client.js";
import { ApiError } from "../middleware/errors.js";
import { provisionPlatformRole } from "../modules/tenancy/platform.js";

try {
  const args = process.argv.slice(2);
  const command = z.union([
    z.tuple([z.literal("grant"), z.uuid(), z.enum(["SUPER_ADMIN", "SUPPORT_ADMIN"])]),
    z.tuple([z.literal("revoke"), z.uuid()]),
  ]).safeParse(args);
  if (!command.success) {
    throw new ConfigurationError("Use platform:role -- grant USER_UUID SUPER_ADMIN|SUPPORT_ADMIN or platform:role -- revoke USER_UUID.");
  }
  const config = parseEnv(process.env);
  if (!config.database) throw new ConfigurationError("A database configuration is required.");
  const db = createDatabase(config.database);
  try {
    const [operation, userId, role] = command.data;
    await provisionPlatformRole(db, userId.toLowerCase(), operation === "grant" ? role : null);
    console.log("Platform role change processed.");
  } finally {
    await db.$disconnect();
  }
} catch (error) {
  console.error(error instanceof ConfigurationError || error instanceof ApiError ? error.message : "Platform role change failed.");
  process.exitCode = 1;
}
