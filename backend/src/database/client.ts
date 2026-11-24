import { readFileSync } from "node:fs";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import type { DatabaseConfig } from "../config/env.js";
import { ConfigurationError } from "../config/env.js";
import { PrismaClient } from "../generated/prisma/client.js";

export function createDatabase(config: DatabaseConfig) {
  let ssl: { ca: Buffer; rejectUnauthorized: true } | undefined;
  if (config.caPath) {
    try {
      ssl = { ca: readFileSync(config.caPath), rejectUnauthorized: true };
    } catch {
      throw new ConfigurationError("The DATABASE_URL CA certificate could not be read.");
    }
  }
  const adapter = new PrismaMariaDb({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    connectionLimit: config.connectionLimit,
    connectTimeout: 1500,
    acquireTimeout: 2500,
    socketTimeout: 2500,
    timezone: "+00:00",
    ssl,
  });
  return new PrismaClient({ adapter });
}

export function checkSchemaBaseline(database: PrismaClient | undefined) {
  return async () => {
    if (!database) return false;
    const baseline = await database.schemaBaseline.findUnique({ where: { id: 9 } });
    return baseline !== null;
  };
}
