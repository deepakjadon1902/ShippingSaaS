import "dotenv/config";
import { z } from "zod";
import { ConfigurationError, parseEnv } from "../config/env.js";
import { createDatabase } from "../database/client.js";
import { ApiError } from "../middleware/errors.js";
import { provisionPlatformRole } from "../modules/tenancy/platform.js";

try {
  const args = process.argv.slice(2);
  const identifier = z.union([z.uuid(), z.email()]);
  const command = z.union([
    z.tuple([z.literal("grant"), identifier, z.enum(["SUPER_ADMIN", "SUPPORT_ADMIN"])]),
    z.tuple([z.literal("revoke"), identifier]),
  ]).safeParse(args);
  if (!command.success) {
    throw new ConfigurationError("Use platform:role -- grant USER_UUID_OR_EMAIL SUPER_ADMIN|SUPPORT_ADMIN or platform:role -- revoke USER_UUID_OR_EMAIL.");
  }
  const config = parseEnv(process.env);
  if (!config.database) throw new ConfigurationError("A database configuration is required.");
  const db = createDatabase(config.database);
  try {
    const [operation, identifierValue, role] = command.data;
    const user = await db.user.findFirst({ where: { email: identifierValue.toLowerCase() }, select: { id: true, email: true } });
    const userId = user?.id ?? identifierValue.toLowerCase();
    await provisionPlatformRole(db, userId, operation === "grant" ? role : null);
    console.log(`Platform role change processed for ${user?.email ?? identifierValue}.`);
  } finally {
    await db.$disconnect();
  }
} catch (error) {
  console.error(error instanceof ConfigurationError || error instanceof ApiError ? error.message : "Platform role change failed.");
  process.exitCode = 1;
}
